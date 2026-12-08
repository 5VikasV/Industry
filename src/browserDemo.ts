import type { Command, Fault, MachineEvent, MachineState, Reading, Thresholds } from './types';

// Explicit browser-only model. No MQTT client, hardware connection, or cloud upload.
// Saved demo data never enters the local hardware database or ThingSpeak.
const KEY = 'fieldwork:browser-demo:v1';
const validLimits = (value: Thresholds) => Number.isFinite(value?.current) && value.current >= .05 && value.current <= 5
  && Number.isFinite(value?.vibration) && value.vibration >= .01 && value.vibration <= 4;

export class BrowserDemo {
  private started = Date.now();
  private online = true;
  private motor: 'running' | 'stopped' = 'stopped';
  private fault: Exclude<Fault, 'unknown'> = null;
  private scenario = 'normal';
  private sequence = 0;
  private current = .003;
  private vibration = .004;
  private thresholds: Thresholds = { current: 1.2, vibration: .35 };
  private lastSeen: string | null = null;
  private displayed: MachineState['telemetry'] = null;
  private buffered: MachineEvent[] = [];
  private eventId = Date.now();
  readings: Reading[] = [];
  events: MachineEvent[] = [];
  storageAvailable = true;

  constructor() {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (validLimits(saved?.thresholds)) this.thresholds = saved.thresholds;
      if (Array.isArray(saved?.readings)) this.readings = saved.readings.filter((row: Reading) => typeof row.timestamp === 'string'
        && Number.isFinite(row.current) && Number.isFinite(row.vibration) && ['running', 'stopped'].includes(row.motor)
        && Date.parse(row.timestamp) > Date.now() - 86400000).slice(-2000);
      if (Array.isArray(saved?.events)) this.events = saved.events.filter((row: MachineEvent) => Number.isFinite(row.id) && typeof row.message === 'string').slice(0, 200);
    } catch { this.storageAvailable = false; }
    this.event('demo', 'Browser demonstration started. Readings and controls are simulated.');
    this.tick();
  }
  private event(type: string, message: string) {
    const value = { id: ++this.eventId, timestamp: new Date().toISOString(), type, message, details: { source: 'browser-demo' } };
    if (this.online) this.events = [value, ...this.events].slice(0, 200);
    else this.buffered = [...this.buffered, value].slice(-32);
  }
  private save() {
    try { localStorage.setItem(KEY, JSON.stringify({ thresholds: this.thresholds, readings: this.readings, events: this.events })); }
    catch { this.storageAvailable = false; }
  }
  tick() {
    const t = (Date.now() - this.started) / 1000;
    this.current = this.motor === 'running' ? .42 + Math.sin(t * 2) * .025 : .003;
    this.vibration = this.motor === 'running' ? .078 + Math.sin(t * 3) * .012 : .004;
    if (this.motor === 'running' && this.scenario === 'overcurrent') this.current = 1.85;
    if (this.motor === 'running' && this.scenario === 'vibration') this.vibration = .68;
    const reason = this.scenario === 'sensor' ? 'sensor'
      : this.motor === 'running' && this.current > this.thresholds.current ? 'overcurrent'
      : this.motor === 'running' && this.vibration > this.thresholds.vibration ? 'vibration' : null;
    if (reason && !this.fault) {
      this.motor = 'stopped'; this.fault = reason;
      this.event('fault', `Simulated ${reason} fault: model stopped its motor locally${this.online ? '.' : ' while disconnected.'}`);
    }
    if (this.online) {
      this.lastSeen = new Date().toISOString();
      this.displayed = { current: this.current, vibration: this.vibration, motor: this.motor, fault: this.fault,
        uptime: Math.floor(t), sequence: ++this.sequence };
      this.readings = [...this.readings, { ...this.displayed, timestamp: this.lastSeen }].slice(-2000);
      this.save();
    }
  }
  state(): MachineState {
    return { mode: 'simulator', connected: this.online, brokerConnected: false, lastSeen: this.lastSeen,
      telemetry: this.displayed, thresholds: { ...this.thresholds },
      cloud: { configured: false, lastUpload: null, error: null }, pendingCommands: [] };
  }
  command(action: string, values?: Thresholds): Command {
    if (!this.online) throw new Error('Demo link is disconnected. Reconnect before sending commands.');
    if (action === 'start') {
      if (this.fault || this.scenario === 'sensor') throw new Error('Reset the simulated fault before starting.');
      this.motor = 'running'; this.event('demo', 'Simulated motor started. No physical device was commanded.');
    } else if (action === 'stop') {
      this.motor = 'stopped'; this.event('demo', 'Simulated motor stopped.');
    } else if (action === 'reset') {
      if (this.motor === 'running') throw new Error('Stop the simulated motor before resetting.');
      if (this.scenario === 'sensor') throw new Error('Sensor fault is still active. Restore Normal first.');
      this.fault = null; this.event('reset', 'Simulated fault reset. Motor remains stopped.');
    } else if (action === 'thresholds') {
      if (this.motor === 'running') throw new Error('Stop the simulated motor before saving thresholds.');
      if (!values || !validLimits(values)) throw new Error('Current must be 0.05–5 A and vibration 0.01–4 g.');
      this.thresholds = { ...values }; this.event('configuration', 'Browser-demo thresholds updated.');
    } else throw new Error('Unknown demonstration command.');
    this.tick(); this.save();
    return { id: crypto.randomUUID(), status: 'acknowledged' };
  }
  simulate(scenario: string) {
    if (scenario === 'disconnect') { this.event('connection', 'Simulated link disconnected; the browser model continues.'); this.online = false; }
    else if (scenario === 'reconnect') {
      this.online = true; this.events = [...this.buffered.reverse(), ...this.events].slice(0, 200); this.buffered = [];
      this.event('connection', 'Simulated link reconnected. Buffered demo events restored.');
    } else if (['normal', 'vibration', 'overcurrent', 'sensor'].includes(scenario)) this.scenario = scenario;
    else throw new Error('Unknown demonstration scenario.');
    this.tick();
  }
}
