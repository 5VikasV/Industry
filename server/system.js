import express from 'express';
import { createServer as httpServer } from 'node:http';
import { createServer as tcpServer } from 'node:net';
import { timingSafeEqual, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { Aedes } from 'aedes';
import mqtt from 'mqtt';
import { WebSocketServer, WebSocket } from 'ws';
import { Store, RANGES, validThresholds } from './store.js';
import { Simulator } from './simulator.js';
import { createCloudView, handleCloudRequest } from './cloud-view.js';

const STALE_MS = 5000;
const SCENARIOS = new Set(['normal', 'vibration', 'overcurrent', 'disconnect', 'reconnect', 'sensor']);
const ACTIONS = new Set(['start', 'stop', 'reset', 'thresholds']);

function sameSecret(actual, expected) {
  const a = Buffer.from(actual ?? ''); const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function parseTelemetry(value) {
  if (!value || typeof value !== 'object') return null;
  if (typeof value.current !== 'number' || !Number.isFinite(value.current) || value.current < 0 || value.current > 20) return null;
  if (typeof value.vibration !== 'number' || !Number.isFinite(value.vibration) || value.vibration < 0 || value.vibration > 32) return null;
  if (!['running', 'stopped'].includes(value.motor)) return null;
  if (![null, 'overcurrent', 'vibration', 'sensor'].includes(value.fault)) return null;
  if (!Number.isFinite(value.uptime) || value.uptime < 0 || !Number.isInteger(value.sequence) || value.sequence < 0) return null;
  return {
    current: value.current, vibration: value.vibration, motor: value.motor,
    fault: value.fault, uptime: value.uptime, sequence: value.sequence,
  };
}

function isLocalOrigin(origin) {
  if (!origin) return true;
  try { const url = new URL(origin); return ['http:', 'https:'].includes(url.protocol)
    && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname); } catch { return false; }
}

function listening(server, port, host) {
  return new Promise((resolvePromise, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => { server.removeListener('error', reject); resolvePromise(server.address()); });
  });
}

export async function createSystem(options = {}) {
  const mode = options.mode ?? process.env.DEVICE_MODE ?? 'simulator';
  if (!['simulator', 'hardware'].includes(mode)) throw new Error('DEVICE_MODE must be simulator or hardware');
  // A simulator must never share the physical machine's control/readings namespace.
  const TOPIC = mode === 'simulator' ? 'machine/sim-01/' : 'machine/01/';
  const username = options.username ?? process.env.MQTT_USERNAME ?? 'machine';
  const password = options.password ?? process.env.MQTT_PASSWORD ?? 'local-demo-change-me';
  if (!username || !password) throw new Error('MQTT username and password must be nonempty');
  const store = new Store(options.dbPath ?? process.env.DB_PATH ?? 'data/industry.sqlite', mode);
  const pending = new Map();
  let thresholds = store.thresholds();
  let telemetry = null;
  let lastSeen = null;
  let online = false;
  let brokerConnected = false;
  let closing = false;
  let simulator;
  let broker;
  let brokerServer;
  let mqttUrl = options.mqttUrl ?? process.env.MQTT_URL;
  const cloudKey = options.cloudKey ?? process.env.THINGSPEAK_WRITE_KEY ?? '';
  const configuredChannel = String(options.channelId ?? process.env.THINGSPEAK_CHANNEL_ID ?? '').trim();
  if (configuredChannel && !/^[1-9]\d{0,15}$/.test(configuredChannel)) throw new Error('THINGSPEAK_CHANNEL_ID must be a positive numeric channel ID');
  const savedCloud = store.setting('cloud', {});
  const sameChannel = !configuredChannel || String(savedCloud.channelId) === configuredChannel;
  const cloud = { configured: !!cloudKey && mode === 'hardware', lastUpload: sameChannel ? savedCloud.lastUpload ?? null : null,
    error: sameChannel ? savedCloud.error ?? null : null, lastEntryId: sameChannel ? savedCloud.lastEntryId ?? null : null,
    channelId: configuredChannel || savedCloud.channelId || null, verified: sameChannel && savedCloud.verified === true };
  let uploadInFlight = false;
  let lastAttempt = Number(savedCloud.lastAttempt) || 0;
  let lastStoredReading = 0;
  const cloudFetch = options.fetch ?? globalThis.fetch;
  const app = express();
  const server = httpServer(app);
  const wss = new WebSocketServer({ noServer: true });
  const intervals = [];

  function connected() {
    return brokerConnected && online && !!lastSeen && Date.now() - Date.parse(lastSeen) <= (options.staleMs ?? STALE_MS);
  }

  function snapshot() {
    return {
      mode, connected: connected(), brokerConnected, lastSeen, telemetry,
      thresholds: { ...thresholds }, cloud: { ...cloud },
      pendingCommands: Array.from(pending.values()).map(({ command }) => ({ id: command.id, action: command.action })),
    };
  }

  function broadcast(type, data) {
    const message = JSON.stringify({ type, data });
    for (const ws of wss.clients) {
      if (ws.readyState === WebSocket.OPEN) {
        if (ws.bufferedAmount > 1024 * 1024) ws.terminate();
        else ws.send(message);
      }
    }
  }

  function state() { broadcast('state', snapshot()); }
  function event(type, message, details = {}, externalId = null) {
    const row = store.event(type, message, details, externalId);
    if (row) broadcast('event', row);
    return row;
  }

  function finishCommand(id, status, error) {
    const entry = pending.get(id);
    if (!entry) return;
    clearTimeout(entry.timer);
    pending.delete(id);
    broadcast('command', { id, status, ...(error ? { error } : {}) });
    if (status !== 'acknowledged') event('command', error ?? `Command ${entry.command.action} ${status}.`, { id, action: entry.command.action, status });
    state();
  }

  if (!mqttUrl) {
    broker = await Aedes.createBroker({ maxClientsIdLength: 100, connectTimeout: 5000 });
    broker.authenticate = (_client, user, pass, callback) => {
      callback(null, sameSecret(user, username) && sameSecret(pass, password));
    };
    broker.authorizePublish = (_client, packet, callback) => {
      const allowed = ['telemetry', 'state', 'events', 'control', 'ack', 'time/request', 'time/response']
        .some((topic) => packet.topic === TOPIC + topic);
      if (!allowed || packet.payload.length > 16384 || (packet.topic === TOPIC + 'control' && packet.retain)) {
        callback(new Error('Topic, payload or retained command is not permitted.'));
      } else callback(null);
    };
    broker.authorizeSubscribe = (_client, subscription, callback) => {
      callback(null, subscription.topic.startsWith(TOPIC) ? subscription : null);
    };
    broker.on('error', () => {});
    broker.on('clientError', () => {});
    broker.on('connectionError', () => {});
    brokerServer = tcpServer(broker.handle);
    try {
      const address = await listening(brokerServer, options.mqttPort ?? Number(process.env.MQTT_PORT ?? 1883), options.mqttHost ?? process.env.MQTT_HOST ?? '0.0.0.0');
      mqttUrl = `mqtt://127.0.0.1:${address.port}`;
    } catch (error) { await new Promise((r) => broker.close(r)); store.close(); throw error; }
  }

  const client = mqtt.connect(mqttUrl, {
    username, password, clientId: `industry-backend-${randomUUID().slice(0, 8)}`,
    clean: true, queueQoSZero: false, reconnectPeriod: 1000, connectTimeout: 5000,
  });
  client.on('connect', () => {
    if (closing) return;
    brokerConnected = true;
    client.subscribe(['telemetry', 'state', 'events', 'ack', 'time/request'].map((t) => TOPIC + t), { qos: 1 });
    state();
  });
  client.on('close', () => {
    if (closing) return;
    if (connected()) event('connection', 'MQTT broker connection lost. Local protection remains on the device.');
    brokerConnected = false; online = false;
    for (const id of Array.from(pending.keys())) finishCommand(id, 'rejected', 'Broker disconnected before acknowledgement.');
    state();
  });
  client.on('error', () => {});

  client.on('message', (topic, raw, packet) => {
    if (closing || raw.length > 16384) return;
    let value;
    try { value = JSON.parse(raw.toString()); } catch { return; }
    if (!value || typeof value !== 'object' || Array.isArray(value)) return;
    if (topic === TOPIC + 'time/request') {
      if (!packet.retain && typeof value.nonce === 'string' && value.nonce.length > 0 && value.nonce.length <= 80) {
        client.publish(TOPIC + 'time/response', JSON.stringify({ nonce: value.nonce, epochMs: Date.now() }), { qos: 0, retain: false });
      }
      return;
    }
    if (topic === TOPIC + 'ack') {
      if (!packet.retain && typeof value.id === 'string' && typeof value.ok === 'boolean') {
        finishCommand(value.id, value.ok ? 'acknowledged' : 'rejected', typeof value.error === 'string' ? value.error.slice(0, 300) : undefined);
      }
      return;
    }
    if (topic === TOPIC + 'events') {
      if (packet.retain) return;
      if (typeof value.type === 'string' && value.type.length <= 40 && typeof value.message === 'string' && value.message.length <= 500) {
        event(value.type, value.message, value.details && typeof value.details === 'object' ? value.details : {},
          typeof value.id === 'string' ? value.id.slice(0, 150) : null);
      }
      return;
    }
    if (topic === TOPIC + 'state') {
      // Retained online state describes the last session; it cannot establish freshness.
      if (value.online === false) {
        if (online) event('connection', 'Machine connection lost. Local protection remains on the device.');
        online = false;
        for (const id of Array.from(pending.keys())) finishCommand(id, 'rejected', 'Machine disconnected before acknowledgement.');
      }
      if (validThresholds(value.thresholds)) { thresholds = { ...value.thresholds }; store.setThresholds(thresholds); }
      if (!packet.retain || !lastSeen) {
        const parsed = parseTelemetry(value.telemetry ?? value);
        if (parsed) telemetry = parsed;
      }
      state();
      return;
    }
    if (topic === TOPIC + 'telemetry' && !packet.retain) {
      const parsed = parseTelemetry(value);
      if (!parsed) return;
      const wasConnected = connected();
      online = true; lastSeen = new Date().toISOString(); telemetry = parsed;
      if (validThresholds(value.thresholds)) { thresholds = { ...value.thresholds }; store.setThresholds(thresholds); }
      if (!wasConnected) event('connection', 'Machine connected. Live telemetry received.');
      // Persist at 1 Hz. State transitions are also retained immediately for fault review.
      const now = Date.now();
      if (now - lastStoredReading >= (options.storeIntervalMs ?? 900) || parsed.fault) {
        const point = store.reading(parsed, lastSeen); lastStoredReading = now;
        broadcast('telemetry', point);
      }
      state();
    }
  });

  if (mode === 'simulator') {
    simulator = new Simulator({ url: mqttUrl, username, password, thresholds, topicPrefix: TOPIC,
      tickMs: options.simTickMs ?? 100, publishMs: options.simPublishMs ?? 1000 });
    event('system', 'Simulator ready. Motor starts stopped; all readings are simulated.');
  } else event('system', 'Hardware mode ready. Waiting for NodeMCU telemetry.');

  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    if (!isLocalOrigin(req.headers.origin)) return res.status(403).json({ error: 'This service accepts local browser requests only.' });
    next();
  });
  app.use(express.json({ limit: '8kb' }));
  const readCloud = createCloudView({ env: options.cloudEnv ?? process.env, fetch: cloudFetch });
  app.all('/api/cloud', (req, res) => handleCloudRequest(req, res, readCloud));
  app.get('/api/state', (_req, res) => res.json(snapshot()));
  app.get('/api/history', (req, res) => {
    const range = req.query.range ?? '15m';
    if (!Object.hasOwn(RANGES, range)) return res.status(400).json({ error: 'Range must be 15m, 1h or 24h.' });
    res.json(store.history(range));
  });
  app.get('/api/events', (req, res) => {
    const limit = Number(req.query.limit ?? 100);
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000) return res.status(400).json({ error: 'Limit must be an integer from 1 to 1000.' });
    res.json(store.events(limit));
  });
  app.get('/api/export', (req, res) => {
    const range = req.query.range ?? '15m';
    if (!Object.hasOwn(RANGES, range)) return res.status(400).json({ error: 'Range must be 15m, 1h or 24h.' });
    const csv = ['timestamp,current_a,vibration_g,motor,fault', ...store.history(range)
      .map((r) => [r.timestamp, r.current, r.vibration, r.motor, r.fault ?? ''].join(','))].join('\r\n');
    res.type('text/csv').set('Content-Disposition', `attachment; filename="machine-01-${range}.csv"`).send(csv + '\r\n');
  });
  app.post('/api/commands', (req, res) => {
    const { action, values } = req.body ?? {};
    if (!ACTIONS.has(action)) return res.status(400).json({ error: 'Unknown machine command.' });
    if (action === 'thresholds' && !validThresholds(values)) return res.status(400).json({ error: 'Current must be 0.05–5 A and vibration 0.01–4 g.' });
    if (!connected()) return res.status(409).json({ error: 'Machine is offline. Wait for fresh telemetry.' });
    if (action === 'thresholds' && telemetry?.motor === 'running') return res.status(409).json({ error: 'Stop the motor before saving protection thresholds.' });
    if (pending.size > 0) return res.status(409).json({ error: 'Wait for the current command to be acknowledged.' });
    const id = randomUUID();
    const command = { id, action, ...(action === 'thresholds' ? { values: { current: values.current, vibration: values.vibration } } : {}), expiresAt: Date.now() + 5000 };
    const timer = setTimeout(() => finishCommand(id, 'timeout', 'No device acknowledgement. Verify machine state before retrying.'), options.commandTimeoutMs ?? 6000);
    pending.set(id, { command, timer });
    // QoS 0 + clean sessions + no retained messages prevent offline command replay.
    client.publish(TOPIC + 'control', JSON.stringify(command), { qos: 0, retain: false }, (error) => {
      if (error) finishCommand(id, 'rejected', 'Unable to send command to the broker.');
    });
    event('command', `${action === 'thresholds' ? 'Threshold update' : action[0].toUpperCase() + action.slice(1)} requested.`, { id, action });
    state();
    res.status(202).json({ id, status: 'pending' });
  });
  app.post('/api/simulator', async (req, res, next) => {
    if (!simulator) return res.status(409).json({ error: 'Simulator controls are unavailable in hardware mode.' });
    const { scenario } = req.body ?? {};
    if (!SCENARIOS.has(scenario)) return res.status(400).json({ error: 'Unknown simulation scenario.' });
    try { await simulator.setScenario(scenario); res.json({ ok: true }); } catch (error) { next(error); }
  });
  app.use('/api', (_req, res) => res.status(404).json({ error: 'API route not found.' }));
  const dist = resolve(options.distPath ?? 'dist');
  if (existsSync(resolve(dist, 'index.html'))) {
    app.use(express.static(dist));
    app.get('/{*path}', (_req, res) => res.sendFile(resolve(dist, 'index.html')));
  } else app.get('/', (_req, res) => res.json({ message: 'Industry backend ready. Use npm run dev, or npm run build then npm start.' }));
  app.use((error, _req, res, _next) => {
    if (error instanceof SyntaxError || error.type === 'entity.too.large') return res.status(400).json({ error: 'Invalid JSON request or request too large.' });
    console.error('Request failed:', error.message);
    res.status(500).json({ error: 'The request could not be completed.' });
  });

  server.on('upgrade', (req, socket, head) => {
    if (req.url !== '/ws' || !isLocalOrigin(req.headers.origin)) return socket.destroy();
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });
  wss.on('connection', (ws) => {
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });
    ws.on('error', () => {});
    ws.send(JSON.stringify({ type: 'state', data: snapshot() }));
  });

  intervals.push(setInterval(() => {
    const nowConnected = connected();
    if (!nowConnected && online && lastSeen) {
      online = false;
      event('connection', 'Telemetry is stale. Remote controls disabled; local protection is independent.');
      for (const id of Array.from(pending.keys())) finishCommand(id, 'timeout', 'Telemetry stopped before command acknowledgement.');
      state();
    }
  }, 500));
  intervals.push(setInterval(() => store.prune(), 3_600_000));
  intervals.push(setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) { ws.terminate(); continue; }
      ws.isAlive = false; ws.ping();
    }
  }, 30_000));

  async function uploadCloud() {
    if (closing || !cloud.configured || !connected() || !telemetry || uploadInFlight || Date.now() - lastAttempt < 20_000) return;
    uploadInFlight = true; lastAttempt = Date.now();
    store.setSetting('cloud', { ...cloud, lastAttempt });
    const fields = new URLSearchParams({ api_key: cloudKey, field1: String(telemetry.current), field2: String(telemetry.vibration),
      field3: telemetry.fault ? '1' : '0', field4: telemetry.motor === 'running' ? '1' : '0', field5: String(telemetry.uptime),
      field6: String(thresholds.current), field7: String(thresholds.vibration), field8: String(telemetry.sequence),
      status: JSON.stringify({ schema: 'fieldwork-v1', source: 'hardware-mqtt', fault: telemetry.fault, observedAt: lastSeen }) });
    try {
      const response = await cloudFetch('https://api.thingspeak.com/update.json', {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: fields.toString(), signal: AbortSignal.timeout(8000),
      });
      const body = await response.json();
      if (closing) return;
      const acceptedAt = typeof body?.created_at === 'string' ? Date.parse(body.created_at) : NaN;
      if (!response.ok || !Number.isSafeInteger(body?.entry_id) || body.entry_id < 1
        || !Number.isSafeInteger(body?.channel_id) || body.channel_id < 1
        || !Number.isFinite(acceptedAt) || acceptedAt < Date.UTC(2020, 0, 1) || acceptedAt > Date.now() + 60_000
        || (configuredChannel && configuredChannel !== String(body.channel_id))) throw new Error('ThingSpeak did not return a valid receipt.');
      cloud.lastUpload = new Date(acceptedAt).toISOString(); cloud.error = null;
      cloud.lastEntryId = body.entry_id; cloud.channelId = String(body.channel_id); cloud.verified = true;
      event('cloud_upload', `ThingSpeak accepted entry ${body.entry_id}.`, { channelId: cloud.channelId, entryId: body.entry_id, acceptedAt: cloud.lastUpload });
    } catch (error) {
      if (closing) return;
      // Do not expose keys, request URLs or raw upstream responses to the browser.
      const message = error.name === 'TimeoutError' ? 'Cloud upload timed out.' : 'Cloud upload failed. Check connectivity and ThingSpeak settings.';
      if (cloud.error !== message) event('cloud_error', message);
      cloud.error = message;
    } finally {
      uploadInFlight = false;
      if (!closing) { store.setSetting('cloud', { ...cloud, lastAttempt }); state(); }
    }
  }
  intervals.push(setInterval(uploadCloud, options.cloudIntervalMs ?? 1000));

  return {
    app, server, mqttUrl, topicPrefix: TOPIC, simulator, store, snapshot, uploadCloud,
    listen: (port = Number(process.env.PORT ?? 3001), host = process.env.API_HOST ?? '127.0.0.1') => listening(server, port, host),
    async close() {
      closing = true;
      intervals.forEach(clearInterval);
      for (const { timer } of pending.values()) clearTimeout(timer);
      pending.clear();
      if (simulator) await simulator.close();
      await new Promise((r) => client.end(true, {}, r));
      for (const ws of wss.clients) ws.terminate();
      await new Promise((r) => wss.close(r));
      if (server.listening) { server.closeAllConnections(); await new Promise((r) => server.close(r)); }
      if (broker) await new Promise((r) => broker.close(r));
      if (brokerServer?.listening) await new Promise((r) => brokerServer.close(r));
      store.close();
    },
  };
}
