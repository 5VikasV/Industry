// This module deliberately has no MQTT, SQLite or filesystem dependency.
// It can run both in a Vercel function and in the local Express backend.
const WINDOWS = { '15m': 900_000, '1h': 3_600_000, '24h': 86_400_000 };
const REASONS = new Set(['overcurrent', 'vibration', 'sensor']);

function numeric(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string' || !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim())) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function counter(value) {
  const number = numeric(value);
  return Number.isSafeInteger(number) && number >= 0 ? number : null;
}

function timestamp(value, now) {
  if (typeof value !== 'string') return null;
  const epoch = Date.parse(value);
  return Number.isFinite(epoch) && epoch >= 0 && epoch <= now + 60_000 ? new Date(epoch).toISOString() : null;
}

function readEntry(entry, now) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
  const time = timestamp(entry.created_at, now);
  const current = numeric(entry.field1); const vibration = numeric(entry.field2);
  // Empty/null flags are unknown, never equivalent to a safe state.
  const faultFlag = entry.field3 === '0' || entry.field3 === 0 ? false : entry.field3 === '1' || entry.field3 === 1 ? true : null;
  const motorFlag = entry.field4 === '0' || entry.field4 === 0 ? false : entry.field4 === '1' || entry.field4 === 1 ? true : null;
  if (!time || current === null || current < 0 || current > 20 || vibration === null || vibration < 0 || vibration > 32
    || faultFlag === null || motorFlag === null) return null;
  let metadata = null;
  try { metadata = typeof entry.status === 'string' ? JSON.parse(entry.status) : null; } catch {}
  const sourceVerified = metadata?.schema === 'fieldwork-v1' && metadata?.source === 'hardware-mqtt';
  const currentLimit = numeric(entry.field6); const vibrationLimit = numeric(entry.field7);
  const thresholds = currentLimit !== null && currentLimit >= 0.05 && currentLimit <= 5
    && vibrationLimit !== null && vibrationLimit >= 0.01 && vibrationLimit <= 4
    ? { current: currentLimit, vibration: vibrationLimit } : null;
  return {
    reading: { timestamp: time, current, vibration, motor: motorFlag ? 'running' : 'stopped',
      fault: faultFlag ? (sourceVerified && REASONS.has(metadata.fault) ? metadata.fault : 'unknown') : null },
    thresholds, uptime: counter(entry.field5), sequence: counter(entry.field8),
    sourceVerified, entryId: counter(entry.entry_id),
  };
}

const dateParameter = (epoch) => new Date(epoch).toISOString().slice(0, 19).replace('T', ' ');

/** sourceVerified means uploader-declared provenance; it is not hardware attestation. */
export function createCloudView({ env = process.env, fetch: fetcher = globalThis.fetch, now = Date.now } = {}) {
  return async function readCloudView(range = '15m') {
    if (!Object.hasOwn(WINDOWS, range)) throw new RangeError('Range must be 15m, 1h or 24h.');
    const instant = now();
    const configuredId = String(env.THINGSPEAK_CHANNEL_ID ?? '').trim();
    const validId = /^[1-9]\d{0,15}$/.test(configuredId);
    const view = {
      configured: !!configuredId, channelId: validId ? configuredId : null,
      channelUrl: validId ? `https://thingspeak.mathworks.com/channels/${configuredId}` : null,
      status: 'unconfigured', error: null, latest: null, history: [], events: [],
      thresholds: null, uptime: null, sequence: null, sourceVerified: false,
      lastEntryId: null, fetchedAt: new Date(instant).toISOString(),
    };
    if (!configuredId) return view;
    if (!validId) return { ...view, status: 'error', error: 'The configured ThingSpeak channel ID is invalid.' };
    const key = String(env.THINGSPEAK_READ_KEY ?? '').trim();
    function url(query) {
      const target = new URL(`https://api.thingspeak.com/channels/${configuredId}/feeds.json`);
      for (const [name, value] of Object.entries(query)) target.searchParams.set(name, String(value));
      target.searchParams.set('status', 'true');
      if (key) target.searchParams.set('api_key', key);
      return target;
    }
    async function read(query) {
      const response = await fetcher(url(query).toString(), { headers: { Accept: 'application/json' }, cache: 'no-store', signal: AbortSignal.timeout(8000) });
      if (!response.ok) throw new Error('upstream');
      const data = await response.json();
      if (!data || typeof data !== 'object' || !Array.isArray(data.feeds)) throw new Error('invalid feed');
      if (data.channel?.id !== undefined && String(data.channel.id) !== configuredId) throw new Error('wrong channel');
      return data;
    }
    const since = instant - WINDOWS[range];
    // Latest is queried separately: ThingSpeak does not cache results<=100, while
    // long history responses may be cached upstream for five minutes.
    const results = await Promise.allSettled([
      read({ results: 1 }),
      read({ results: 8000, start: dateParameter(since), end: dateParameter(instant) }),
    ]);
    const [recent, historical] = results;
    if (recent.status === 'fulfilled') {
      const parsed = recent.value.feeds.map((row) => readEntry(row, instant)).filter(Boolean).sort((a, b) => Date.parse(b.reading.timestamp) - Date.parse(a.reading.timestamp))[0];
      if (parsed) Object.assign(view, { latest: parsed.reading, thresholds: parsed.thresholds, uptime: parsed.uptime,
        sequence: parsed.sequence, sourceVerified: parsed.sourceVerified, lastEntryId: parsed.entryId });
    }
    if (historical.status === 'fulfilled') {
      view.history = historical.value.feeds.map((row) => readEntry(row, instant)).filter(Boolean)
        .map((row) => row.reading).filter((row) => Date.parse(row.timestamp) >= since && Date.parse(row.timestamp) <= instant)
        .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
      // Including the uncached latest point avoids hiding a newer sample in an
      // otherwise cached history response, without inventing intermediate samples.
      if (view.latest && Date.parse(view.latest.timestamp) >= since && Date.parse(view.latest.timestamp) <= instant
        && !view.history.some((row) => row.timestamp === view.latest.timestamp)) {
        view.history.push(view.latest);
        view.history.sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
      }
    }
    const invalidNonempty = recent.status === 'fulfilled' && recent.value.feeds.length > 0 && !view.latest;
    if (results.some((result) => result.status === 'rejected') || invalidNonempty) {
      return { ...view, status: 'error', error: 'Cloud records could not be read completely. Check the channel, read access and connectivity.' };
    }
    return { ...view, status: view.latest || view.history.length ? 'available' : 'empty' };
  };
}

export async function handleCloudRequest(req, res, reader = createCloudView()) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Cloud records are read-only. Use GET.' });
  }
  const query = req.query?.range ?? new URL(req.url, 'http://localhost').searchParams.get('range') ?? '15m';
  if (typeof query !== 'string' || !Object.hasOwn(WINDOWS, query)) return res.status(400).json({ error: 'Range must be 15m, 1h or 24h.' });
  return res.status(200).json(await reader(query));
}
