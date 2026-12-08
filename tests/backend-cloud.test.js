import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import mqtt from 'mqtt';
import { createCloudView, handleCloudRequest } from '../server/cloud-view.js';
import { createSystem } from '../server/system.js';
import { Store } from '../server/store.js';

const instant = Date.parse('2026-12-08T12:00:00Z');
const old = new Date(instant - 86_400_000 * 3).toISOString();
const recent = new Date(instant - 10_000).toISOString();
const channelId = '4321';
const legacy = (extra = {}) => ({ entry_id: 7, created_at: recent, field1: '0.42', field2: '0.08', field3: '0', field4: '1', ...extra });
const modern = (extra = {}) => legacy({ field5: '123', field6: '1.2', field7: '0.35', field8: '42',
  status: JSON.stringify({ schema: 'fieldwork-v1', source: 'hardware-mqtt', fault: 'vibration', observedAt: recent }), ...extra });
const response = (feeds, extra = {}) => ({ ok: true, json: async () => ({ channel: { id: Number(channelId) }, feeds, ...extra }) });

test('cloud view is unconfigured without channel; invalid identifiers never trigger upstream access', async () => {
  let requests = 0;
  let read = createCloudView({ env: {}, now: () => instant, fetch: async () => { requests++; throw new Error(); } });
  const result = await read();
  assert.equal(result.configured, false); assert.equal(result.status, 'unconfigured');
  assert.deepEqual(result.history, []); assert.equal(result.latest, null); assert.equal(result.sourceVerified, false);
  read = createCloudView({ env: { THINGSPEAK_CHANNEL_ID: '../private' }, now: () => instant, fetch: async () => { requests++; } });
  assert.equal((await read()).status, 'error'); assert.equal(requests, 0);
  await assert.rejects(() => read('all'), RangeError);
});

test('cloud adapter preserves old latest timestamp and does not relabel legacy origin as hardware', async () => {
  const requests = [];
  const read = createCloudView({ env: { THINGSPEAK_CHANNEL_ID: channelId, THINGSPEAK_READ_KEY: 'private-test-read-key' }, now: () => instant,
    fetch: async (url) => { requests.push(new URL(url)); return response([legacy({ created_at: old, field3: '1' })]); } });
  const view = await read('15m');
  assert.equal(view.status, 'available'); assert.equal(view.latest.timestamp, old);
  assert.equal(view.latest.fault, 'unknown'); assert.equal(view.sourceVerified, false);
  assert.equal(view.thresholds, null); assert.equal(view.uptime, null); assert.equal(view.sequence, null);
  assert.equal(view.history.length, 0, 'old latest remains visible but lies outside requested history');
  assert.equal(requests[0].searchParams.get('results'), '1');
  assert.equal(requests[1].searchParams.get('results'), '8000');
  assert.equal(requests[1].searchParams.get('start'), '2026-12-08 11:45:00');
  assert.equal(requests[1].searchParams.get('end'), '2026-12-08 12:00:00');
  assert.ok(requests.every((url) => url.searchParams.get('api_key') === 'private-test-read-key'));
  assert.equal(JSON.stringify(view).includes('private-test-read-key'), false);
});

test('cloud parser accepts declared metadata, drops invalid history and includes uncached latest', async () => {
  const history = [modern({ created_at: new Date(instant - 100_000).toISOString(), field3: '1' }),
    modern({ field1: '' }), modern({ field2: null }), modern({ field3: 'false' }), modern({ field4: null }),
    modern({ created_at: new Date(instant + 120_000).toISOString() }), modern({ created_at: old }), modern({ field1: '-1' })];
  const read = createCloudView({ env: { THINGSPEAK_CHANNEL_ID: channelId }, now: () => instant,
    fetch: async (url) => response(new URL(url).searchParams.get('results') === '1' ? [modern()] : history) });
  const view = await read('1h');
  assert.equal(view.status, 'available'); assert.equal(view.sourceVerified, true);
  assert.deepEqual(view.thresholds, { current: 1.2, vibration: 0.35 });
  assert.equal(view.uptime, 123); assert.equal(view.sequence, 42); assert.equal(view.lastEntryId, 7);
  assert.equal(view.history.length, 2); assert.equal(view.history[0].fault, 'vibration');
  assert.equal(view.history[1].timestamp, recent); assert.deepEqual(view.events, []);
});

test('cloud errors are generic; private keys and raw upstream bodies cannot leak', async () => {
  for (const result of [() => { throw new Error('private-key-123 https://secrets.example'); },
    () => ({ ok: true, json: async () => 0 }), () => ({ ok: false, json: async () => ({ key: 'private-key-123' }) }),
    () => response([legacy({ created_at: 'not-a-date' })]), () => response([], { channel: { id: 999 } })]) {
    const read = createCloudView({ env: { THINGSPEAK_CHANNEL_ID: channelId, THINGSPEAK_READ_KEY: 'private-key-123' }, now: () => instant, fetch: result });
    const view = await read(); assert.equal(view.status, 'error');
    assert.equal(JSON.stringify(view).includes('private-key-123'), false);
    assert.equal(JSON.stringify(view).includes('secrets.example'), false);
  }
  const read = createCloudView({ env: { THINGSPEAK_CHANNEL_ID: channelId }, now: () => instant, fetch: async () => response([]) });
  assert.equal((await read()).status, 'empty');
});

test('serverless cloud handler accepts GET only and rejects invalid range', async () => {
  let calls = 0;
  const reader = async () => { calls++; return { configured: false }; };
  const res = () => ({ headers: {}, code: null, body: null,
    setHeader(key, value) { this.headers[key] = value; }, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } });
  let result = res(); await handleCloudRequest({ method: 'POST', url: '/api/cloud' }, result, reader);
  assert.equal(result.code, 405); assert.equal(result.headers.Allow, 'GET');
  result = res(); await handleCloudRequest({ method: 'GET', url: '/api/cloud?range=forever' }, result, reader);
  assert.equal(result.code, 400); assert.equal(calls, 0);
  result = res(); await handleCloudRequest({ method: 'GET', url: '/api/cloud?range=1h' }, result, reader);
  assert.equal(result.code, 200); assert.equal(calls, 1); assert.equal(result.headers['Cache-Control'], 'no-store');
});

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(predicate, description) {
  const start = Date.now();
  while (Date.now() - start < 4000) { if (predicate()) return; await pause(15); }
  throw new Error(`Timed out: ${description}`);
}

async function hardware(options) {
  const system = await createSystem({ mqttHost: '127.0.0.1', mqttPort: 0, cloudIntervalMs: 60_000, cloudKey: 'test-write-key', ...options });
  const device = mqtt.connect(system.mqttUrl, { username: 'machine', password: 'local-demo-change-me', reconnectPeriod: 0 });
  device.on('error', () => {});
  await until(() => device.connected && system.snapshot().brokerConnected, 'MQTT connect');
  device.publish('machine/01/telemetry', JSON.stringify({ current: 0.42, vibration: 0.08, motor: 'running', fault: null,
    uptime: 123, sequence: 42, thresholds: { current: 1.2, vibration: 0.35 } }));
  await until(() => system.snapshot().connected, 'fresh hardware test packet');
  return { system, async close() { await new Promise((resolve) => device.end(true, {}, resolve)); await system.close(); } };
}

test('cloud uploads validate JSON receipts, persist evidence/rate limit and include all eight fields', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'industry-cloud-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbPath = join(dir, 'cloud.sqlite');
  const sent = [];
  const fetcher = async (url, init) => { sent.push({ url, init }); return { ok: true, json: async () => ({ channel_id: 4321, entry_id: 71, created_at: new Date().toISOString() }) }; };
  let fixture = await hardware({ dbPath, mode: 'hardware', channelId, fetch: fetcher });
  try {
    await fixture.system.uploadCloud(); await fixture.system.uploadCloud();
    assert.equal(sent.length, 1); assert.equal(sent[0].url, 'https://api.thingspeak.com/update.json');
    const values = new URLSearchParams(sent[0].init.body);
    assert.equal(values.get('field5'), '123'); assert.equal(values.get('field6'), '1.2');
    assert.equal(values.get('field7'), '0.35'); assert.equal(values.get('field8'), '42');
    assert.deepEqual(JSON.parse(values.get('status')), { schema: 'fieldwork-v1', source: 'hardware-mqtt', fault: null, observedAt: fixture.system.snapshot().lastSeen });
    assert.equal(fixture.system.snapshot().cloud.lastEntryId, 71);
    assert.equal(fixture.system.snapshot().cloud.channelId, channelId);
    assert.equal(fixture.system.snapshot().cloud.verified, true);
    assert.ok(fixture.system.store.events().some((e) => e.type === 'cloud_upload' && e.details.entryId === 71));
    assert.equal(JSON.stringify(fixture.system.snapshot()).includes('test-write-key'), false);
  } finally { await fixture.close(); }
  fixture = await hardware({ dbPath, mode: 'hardware', channelId, fetch: fetcher });
  try {
    assert.equal(fixture.system.snapshot().cloud.lastEntryId, 71);
    await fixture.system.uploadCloud(); assert.equal(sent.length, 1, '20 second limit survives backend restart');
  } finally { await fixture.close(); }
});

test('invalid cloud receipts are rejected and errors are logged once across retries', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'industry-cloud-errors-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbPath = join(dir, 'cloud.sqlite');
  let fixture = await hardware({ dbPath, mode: 'hardware', channelId, fetch: async () => ({ ok: true, json: async () => 0 }) });
  try {
    await fixture.system.uploadCloud();
    assert.equal(fixture.system.snapshot().cloud.lastEntryId, null);
    assert.equal(fixture.system.snapshot().cloud.verified, false);
    assert.ok(fixture.system.snapshot().cloud.error);
    assert.equal(fixture.system.store.events().filter((e) => e.type === 'cloud_error').length, 1);
  } finally { await fixture.close(); }
  const db = new Store(dbPath, 'hardware');
  db.setSetting('cloud', { ...db.setting('cloud'), lastAttempt: Date.now() - 21_000 }); db.close();
  fixture = await hardware({ dbPath, mode: 'hardware', channelId,
    fetch: async () => ({ ok: true, json: async () => ({ channel_id: 999, entry_id: 2, created_at: new Date().toISOString() }) }) });
  try {
    await fixture.system.uploadCloud();
    assert.equal(fixture.system.snapshot().cloud.verified, false, 'wrong channel receipt is rejected');
    assert.equal(fixture.system.store.events().filter((e) => e.type === 'cloud_error').length, 1, 'unchanged retry failures do not flood logs');
  } finally { await fixture.close(); }
});

test('local Express exposes cloud adapter without configuring an upload key', async (t) => {
  let called = 0;
  const system = await createSystem({ mode: 'simulator', mqttHost: '127.0.0.1', mqttPort: 0, dbPath: ':memory:', cloudKey: '',
    cloudEnv: {}, fetch: async () => { called++; throw new Error(); } });
  t.after(() => system.close()); const address = await system.listen(0);
  const result = await fetch(`http://127.0.0.1:${address.port}/api/cloud`);
  assert.equal(result.status, 200); assert.equal((await result.json()).status, 'unconfigured'); assert.equal(called, 0);
});
