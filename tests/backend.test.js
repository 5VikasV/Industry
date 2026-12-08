import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import mqtt from 'mqtt';
import { WebSocket } from 'ws';
import { createSystem } from '../server/system.js';
import { Store } from '../server/store.js';

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(predicate, message = 'condition', timeout = 4000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const value = await predicate(); if (value) return value;
    await delay(15);
  }
  throw new Error(`Timed out waiting for ${message}`);
}

async function fixture(t, extra = {}) {
  const system = await createSystem({ dbPath: ':memory:', mqttPort: 0, mqttHost: '127.0.0.1',
    simPublishMs: 100, simTickMs: 20, storeIntervalMs: 50, cloudKey: '', ...extra });
  t.after(() => system.close());
  const address = await system.listen(0);
  const base = `http://127.0.0.1:${address.port}`;
  async function get(path) { return (await fetch(base + path)).json(); }
  async function post(path, body) {
    const response = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  }
  if (system.simulator) await until(() => system.snapshot().connected, 'simulator connection');
  return { system, base, get, post };
}

test('SQLite retains settings and history, deduplicates events and separates real/simulated data', () => {
  const dir = mkdtempSync(join(tmpdir(), 'industry-db-'));
  const path = join(dir, 'test.sqlite');
  try {
    let store = new Store(path, 'simulator');
    store.setThresholds({ current: 0.8, vibration: 0.22 });
    store.reading({ current: 0.2, vibration: 0.1, motor: 'running', fault: null });
    const occurredAt = Date.now() - 90_000;
    const recorded = store.event('fault', 'Fault', { occurredAt }, 'device-1');
    assert.equal(recorded.timestamp, new Date(occurredAt).toISOString());
    assert.ok(Date.parse(recorded.details.receivedAt) > occurredAt);
    assert.equal(store.event('fault', 'Fault', {}, 'device-1'), null);
    store.close();
    store = new Store(path, 'simulator');
    assert.deepEqual(store.thresholds(), { current: 0.8, vibration: 0.22 });
    assert.equal(store.history().length, 1); assert.equal(store.events().length, 1); store.close();
    store = new Store(path, 'hardware');
    assert.equal(store.history().length, 0); assert.equal(store.events().length, 0);
    assert.deepEqual(store.thresholds(), { current: 1.2, vibration: 0.35 }); store.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('simulator uses MQTT acknowledgements, latches faults and never restarts on reset', async (t) => {
  const { system, get, post, base } = await fixture(t);
  assert.equal((await get('/api/state')).telemetry.motor, 'stopped');
  const messages = [];
  const ws = new WebSocket(base.replace('http:', 'ws:') + '/ws');
  ws.on('message', (raw) => messages.push(JSON.parse(raw)));
  t.after(() => ws.terminate());
  await until(() => ws.readyState === WebSocket.OPEN, 'websocket');
  let result = await post('/api/commands', { action: 'start' });
  assert.equal(result.status, 202);
  await until(() => messages.some((m) => m.type === 'command' && m.data.id === result.body.id && m.data.status === 'acknowledged'), 'start acknowledgement');
  await until(() => system.snapshot().telemetry.motor === 'running', 'running motor');
  assert.equal((await post('/api/commands', { action: 'thresholds', values: { current: 0.8, vibration: 0.2 } })).status, 409);
  assert.deepEqual(system.snapshot().thresholds, { current: 1.2, vibration: 0.35 });
  await post('/api/simulator', { scenario: 'overcurrent' });
  await until(() => system.snapshot().telemetry.fault === 'overcurrent', 'overcurrent fault');
  assert.equal(system.snapshot().telemetry.motor, 'stopped');
  result = await post('/api/commands', { action: 'start' });
  await until(() => messages.some((m) => m.type === 'command' && m.data.id === result.body.id && m.data.status === 'rejected'), 'latched start rejection');
  await post('/api/simulator', { scenario: 'normal' });
  await post('/api/commands', { action: 'reset' });
  await until(() => !system.snapshot().telemetry.fault, 'fault reset');
  assert.equal(system.snapshot().telemetry.motor, 'stopped');
  assert.ok((await get('/api/events')).some((e) => e.type === 'fault'));
  const csv = await (await fetch(base + '/api/export?range=15m')).text();
  assert.match(csv, /^timestamp,current_a,vibration_g,motor,fault\r\n/);
  assert.match(csv, /overcurrent/);
});

test('offline simulator continues local protection and buffers its fault for reconnection', async (t) => {
  const { system, post, get } = await fixture(t);
  await post('/api/commands', { action: 'start' });
  await until(() => system.snapshot().telemetry.motor === 'running', 'start');
  await post('/api/simulator', { scenario: 'disconnect' });
  await until(() => !system.snapshot().connected, 'offline state');
  assert.equal((await post('/api/commands', { action: 'start' })).status, 409);
  await post('/api/simulator', { scenario: 'vibration' });
  assert.equal(system.simulator.fault, 'vibration');
  assert.equal(system.simulator.motor, 'stopped');
  const faultAt = system.simulator.eventBuffer.find((e) => e.type === 'fault').details.occurredAt;
  await delay(80);
  await post('/api/simulator', { scenario: 'reconnect' });
  await until(() => system.snapshot().connected && system.snapshot().telemetry.fault === 'vibration', 'fault telemetry after reconnect');
  const offlineFault = await until(async () => (await get('/api/events')).find((e) => e.type === 'fault' && e.details.offline), 'buffered offline fault');
  assert.equal(offlineFault.timestamp, new Date(faultAt).toISOString(), 'offline fault retains its occurrence time');
  assert.ok(Date.parse(offlineFault.details.receivedAt) > faultAt, 'receipt time remains available separately');
  assert.equal(system.snapshot().telemetry.motor, 'stopped');
});

test('sensor failures fail closed; malformed inputs and remote browser origins are rejected', async (t) => {
  const { system, base, post } = await fixture(t);
  assert.equal((await post('/api/commands', { action: 'thresholds', values: { current: 0, vibration: 0.3 } })).status, 400);
  assert.equal((await post('/api/commands', { action: 'thresholds', values: { current: 1, vibration: '0.3' } })).status, 400);
  assert.equal((await post('/api/commands', { action: 'delete' })).status, 400);
  assert.equal((await post('/api/simulator', { scenario: 'unrecognised' })).status, 400);
  assert.equal((await fetch(base + '/api/history?range=forever')).status, 400);
  assert.equal((await fetch(base + '/api/events?limit=-1')).status, 400);
  assert.equal((await fetch(base + '/api/state', { headers: { Origin: 'https://untrusted.example' } })).status, 403);
  const malformed = await fetch(base + '/api/commands', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{oops' });
  assert.equal(malformed.status, 400);
  await post('/api/simulator', { scenario: 'sensor' });
  await until(() => system.snapshot().telemetry.fault === 'sensor', 'sensor fault');
  assert.equal(system.snapshot().telemetry.motor, 'stopped');
  await post('/api/commands', { action: 'reset' });
  await until(() => system.snapshot().pendingCommands.length === 0, 'reset rejection');
  assert.equal(system.snapshot().telemetry.fault, 'sensor');
});

test('acknowledged thresholds persist across simulator restart and boot remains stopped', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'industry-restart-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbPath = join(dir, 'app.sqlite');
  let system = await createSystem({ dbPath, mqttPort: 0, mqttHost: '127.0.0.1', cloudKey: '', simPublishMs: 100 });
  const address = await system.listen(0);
  try {
    await until(() => system.snapshot().connected);
    const response = await fetch(`http://127.0.0.1:${address.port}/api/commands`, { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'thresholds', values: { current: 0.75, vibration: 0.18 } }) });
    assert.equal(response.status, 202);
    await until(() => system.snapshot().thresholds.current === 0.75 && system.snapshot().pendingCommands.length === 0);
  } finally { await system.close(); }
  system = await createSystem({ dbPath, mqttPort: 0, mqttHost: '127.0.0.1', cloudKey: '' });
  try {
    await until(() => system.snapshot().connected);
    assert.deepEqual(system.snapshot().thresholds, { current: 0.75, vibration: 0.18 });
    assert.equal(system.snapshot().telemetry.motor, 'stopped');
  } finally { await system.close(); }
});

test('hardware MQTT supports local clock sync, fresh-data controls, timeout and cloud rate limits', async (t) => {
  const uploads = [];
  const { system, post, get } = await fixture(t, { mode: 'hardware', staleMs: 600, commandTimeoutMs: 350,
    cloudKey: 'test-key-not-returned-in-api', cloudIntervalMs: 60_000,
    fetch: async (url, options) => { uploads.push({ url, ...options }); return { ok: true, json: async () => ({ entry_id: 1, channel_id: 123, created_at: new Date().toISOString() }) }; } });
  assert.equal((await post('/api/commands', { action: 'start' })).status, 409);
  assert.equal((await post('/api/simulator', { scenario: 'normal' })).status, 409);
  const device = mqtt.connect(system.mqttUrl, { username: 'machine', password: 'local-demo-change-me', clientId: 'test-hardware', clean: true });
  device.on('error', () => {});
  t.after(() => new Promise((resolve) => device.end(true, {}, resolve)));
  await until(() => device.connected);
  const messages = [];
  device.on('message', (topic, payload, packet) => messages.push({ topic, value: JSON.parse(payload.toString()), retained: packet.retain }));
  await new Promise((resolve, reject) => device.subscribe(['machine/01/time/response', 'machine/01/control'], (error) => error ? reject(error) : resolve()));
  await until(() => system.snapshot().brokerConnected);
  device.publish('machine/01/time/request', JSON.stringify({ nonce: 'local-clock-test' }));
  await until(() => messages.some((m) => m.topic.endsWith('time/response')), 'clock response');
  const clock = messages.find((m) => m.topic.endsWith('time/response'));
  assert.equal(clock.value.nonce, 'local-clock-test'); assert.ok(Math.abs(clock.value.epochMs - Date.now()) < 3000);
  const point = { current: 0.41, vibration: 0.08, motor: 'stopped', fault: null, uptime: 1, sequence: 1 };
  device.publish('machine/01/state', JSON.stringify({ online: true, telemetry: point, thresholds: { current: 1.2, vibration: 0.35 } }), { retain: true });
  await until(() => system.snapshot().telemetry?.current === 0.41, 'nested state telemetry');
  assert.equal(system.snapshot().connected, false, 'state messages alone never establish live freshness');
  device.publish('machine/01/telemetry', JSON.stringify(point));
  await until(() => system.snapshot().connected);
  assert.equal(JSON.stringify(await get('/api/state')).includes('test-key-not-returned'), false);
  await system.uploadCloud(); await system.uploadCloud();
  assert.equal(uploads.length, 1); assert.match(uploads[0].body, /field1=0.41/);
  assert.equal(uploads[0].url, 'https://api.thingspeak.com/update.json');
  assert.ok(system.snapshot().cloud.lastUpload);
  const command = await post('/api/commands', { action: 'start' });
  assert.equal(command.status, 202);
  await until(() => messages.some((m) => m.topic.endsWith('control')), 'control delivery');
  const control = messages.find((m) => m.topic.endsWith('control'));
  assert.equal(control.retained, false); assert.equal(control.value.id, command.body.id);
  assert.ok(control.value.expiresAt > Date.now());
  await until(() => system.snapshot().pendingCommands.length === 0, 'missing acknowledgement timeout');
  await until(() => !system.snapshot().connected, 'stale telemetry');
  assert.equal((await post('/api/commands', { action: 'stop' })).status, 409);
  device.publish('machine/01/telemetry', JSON.stringify({ ...point, current: 'bad' }));
  await delay(100); assert.equal(system.snapshot().connected, false);
});

test('simulator rejects expired commands and cloud never receives simulated data', async (t) => {
  let called = false;
  const { system } = await fixture(t, { cloudKey: 'configured-key', fetch: async () => { called = true; throw new Error(); } });
  system.simulator.control({ id: 'expired-command', action: 'start', expiresAt: Date.now() - 1000 });
  assert.equal(system.simulator.motor, 'stopped');
  system.simulator.control({ id: 'retained-command', action: 'start', expiresAt: Date.now() + 5000 }, true);
  assert.equal(system.simulator.motor, 'stopped');
  system.simulator.control({ id: 'valid-start-command', action: 'start', expiresAt: Date.now() + 5000 });
  assert.equal(system.simulator.motor, 'running');
  system.simulator.control({ id: 'running-reset-command', action: 'reset', expiresAt: Date.now() + 5000 });
  assert.equal(system.simulator.motor, 'running', 'reset is rejected while running, matching firmware');
  system.simulator.control({ id: 'old-stop-command', action: 'stop', expiresAt: 0 });
  assert.equal(system.simulator.motor, 'stopped', 'stop remains safe even when the clock is unavailable');
  await system.uploadCloud(); assert.equal(called, false);
  assert.equal(system.snapshot().cloud.configured, false);
});

test('simulator MQTT namespace cannot actuate or consume data from a physical machine', async (t) => {
  const { system, post } = await fixture(t);
  assert.equal(system.topicPrefix, 'machine/sim-01/');
  const physical = mqtt.connect(system.mqttUrl, { username: 'machine', password: 'local-demo-change-me',
    clientId: 'physical-machine-test', clean: true, reconnectPeriod: 0 });
  physical.on('error', () => {});
  t.after(() => new Promise((resolve) => physical.end(true, {}, resolve)));
  const controls = [];
  physical.on('message', (topic) => controls.push(topic));
  await until(() => physical.connected);
  const grant = await new Promise((resolve) => physical.subscribe('machine/01/control', (error, grants) => resolve({ error, grants })));
  assert.ok(grant.error || !grant.grants?.length || grant.grants[0].qos === 128, `physical control topic denied by simulator broker: ${JSON.stringify(grant)}`);
  assert.equal((await post('/api/commands', { action: 'start' })).status, 202);
  await until(() => system.snapshot().telemetry.motor === 'running', 'simulated start');
  assert.equal(controls.length, 0, 'physical control subscriber received no simulator command');
  physical.publish('machine/01/telemetry', JSON.stringify({ current: 4.9, vibration: 3.9, motor: 'running', fault: null, uptime: 1, sequence: 1 }));
  await delay(150);
  assert.ok(system.snapshot().telemetry.current < 1, 'physical telemetry did not enter simulated state');
  assert.ok(system.store.history().every((row) => row.current < 1), 'physical telemetry did not enter simulated history');
});
