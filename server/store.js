import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export const DEFAULT_THRESHOLDS = { current: 1.2, vibration: 0.35 };
export const RANGES = { '15m': 15 * 60_000, '1h': 3_600_000, '24h': 86_400_000 };

export function validThresholds(values) {
  return values && typeof values.current === 'number' && Number.isFinite(values.current)
    && values.current >= 0.05 && values.current <= 5
    && typeof values.vibration === 'number' && Number.isFinite(values.vibration)
    && values.vibration >= 0.01 && values.vibration <= 4;
}

export class Store {
  constructor(path, mode) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.mode = mode;
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS readings (
        id INTEGER PRIMARY KEY, mode TEXT NOT NULL, timestamp TEXT NOT NULL,
        current REAL NOT NULL, vibration REAL NOT NULL, motor TEXT NOT NULL, fault TEXT
      );
      CREATE INDEX IF NOT EXISTS readings_time ON readings(mode,timestamp);
      CREATE TABLE IF NOT EXISTS events (
        id INTEGER PRIMARY KEY, mode TEXT NOT NULL, timestamp TEXT NOT NULL,
        type TEXT NOT NULL, message TEXT NOT NULL, details TEXT NOT NULL,
        external_id TEXT
      );
      CREATE INDEX IF NOT EXISTS events_time ON events(mode,timestamp);
      CREATE UNIQUE INDEX IF NOT EXISTS events_external ON events(mode,external_id)
        WHERE external_id IS NOT NULL;
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY,value TEXT NOT NULL);
    `);
    this.prune();
  }

  thresholds() {
    const row = this.db.prepare('SELECT value FROM settings WHERE key=?').get(`${this.mode}:thresholds`);
    if (row) {
      try { const value = JSON.parse(row.value); if (validThresholds(value)) return value; } catch {}
    }
    return { ...DEFAULT_THRESHOLDS };
  }

  setThresholds(value) {
    if (!validThresholds(value)) throw new Error('Invalid thresholds');
    this.db.prepare('INSERT OR REPLACE INTO settings(key,value) VALUES (?,?)')
      .run(`${this.mode}:thresholds`, JSON.stringify(value));
  }

  setting(key, fallback = null) {
    const row = this.db.prepare('SELECT value FROM settings WHERE key=?').get(`${this.mode}:${key}`);
    try { return row ? JSON.parse(row.value) : fallback; } catch { return fallback; }
  }

  setSetting(key, value) {
    this.db.prepare('INSERT OR REPLACE INTO settings(key,value) VALUES (?,?)')
      .run(`${this.mode}:${key}`, JSON.stringify(value));
  }

  reading(telemetry, timestamp = new Date().toISOString()) {
    const { current, vibration, motor, fault } = telemetry;
    this.db.prepare('INSERT INTO readings(mode,timestamp,current,vibration,motor,fault) VALUES (?,?,?,?,?,?)')
      .run(this.mode, timestamp, current, vibration, motor, fault);
    return { timestamp, current, vibration, motor, fault };
  }

  history(range = '15m') {
    const since = new Date(Date.now() - RANGES[range]).toISOString();
    const rows = this.db.prepare('SELECT timestamp,current,vibration,motor,fault FROM readings WHERE mode=? AND timestamp>=? ORDER BY timestamp,id')
      .all(this.mode, since);
    return rows.map((row) => ({ ...row }));
  }

  event(type, message, details = {}, externalId = null) {
    const receivedAt = new Date().toISOString();
    const occurredAt = details?.occurredAt;
    const timestamp = typeof occurredAt === 'number' && Number.isFinite(occurredAt)
      && occurredAt >= Date.UTC(2020, 0, 1) && occurredAt <= Date.now() + 60_000
      ? new Date(occurredAt).toISOString() : receivedAt;
    details = { ...details, receivedAt };
    const result = this.db.prepare('INSERT OR IGNORE INTO events(mode,timestamp,type,message,details,external_id) VALUES (?,?,?,?,?,?)')
      .run(this.mode, timestamp, type, message, JSON.stringify(details), externalId);
    if (!result.changes) return null;
    return { id: Number(result.lastInsertRowid), timestamp, type, message, details };
  }

  events(limit = 100) {
    return this.db.prepare('SELECT id,timestamp,type,message,details FROM events WHERE mode=? ORDER BY id DESC LIMIT ?')
      .all(this.mode, limit).map((row) => ({ ...row, details: JSON.parse(row.details) }));
  }

  prune() {
    const cutoff = new Date(Date.now() - 7 * 86_400_000).toISOString();
    this.db.prepare('DELETE FROM readings WHERE timestamp<?').run(cutoff);
    this.db.prepare('DELETE FROM events WHERE timestamp<?').run(cutoff);
  }

  close() { this.db.close(); }
}
