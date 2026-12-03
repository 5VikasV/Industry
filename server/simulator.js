import mqtt from 'mqtt';
import { randomUUID } from 'node:crypto';
import { validThresholds } from './store.js';

/** An independent device model: networking never drives its local safety loop. */
export class Simulator {
  constructor({ url, username, password, thresholds, topicPrefix = 'machine/sim-01/', tickMs = 100, publishMs = 1000 }) {
    this.url = url;
    this.topicPrefix = topicPrefix;
    this.credentials = { username, password };
    this.thresholds = { ...thresholds };
    this.tickMs = tickMs;
    this.publishMs = publishMs;
    this.started = Date.now();
    this.bootId = randomUUID();
    this.motor = 'stopped';
    this.fault = null;
    this.scenario = 'normal';
    this.sequence = 0;
    this.current = 0;
    this.vibration = 0.004;
    this.connected = false;
    this.disconnected = false;
    this.eventBuffer = [];
    this.commands = new Map();
    this.timer = setInterval(() => this.tick(), tickMs);
    this.publishTimer = setInterval(() => this.publishTelemetry(), publishMs);
    this.connect();
  }

  connect() {
    if (this.disconnected || this.closing) return;
    const client = mqtt.connect(this.url, {
      ...this.credentials, clientId: `industry-simulator-${this.bootId}`, clean: true,
      reconnectPeriod: 500, connectTimeout: 3000, queueQoSZero: false,
      will: { topic: this.topicPrefix + 'state', payload: JSON.stringify({ online: false }), retain: true, qos: 1 },
    });
    this.client = client;
    client.on('connect', () => {
      if (this.disconnected || this.closing) return;
      this.connected = true;
      client.subscribe(this.topicPrefix + 'control', { qos: 0 }, () => {
        this.publishState();
        this.publishTelemetry();
        for (const event of this.eventBuffer.splice(0)) this.publish('events', event);
      });
    });
    client.on('close', () => { this.connected = false; });
    client.on('error', () => {});
    client.on('message', (topic, payload, packet) => {
      if (topic !== this.topicPrefix + 'control') return;
      try { this.control(JSON.parse(payload.toString()), packet.retain); } catch {}
    });
  }

  payload() {
    return {
      current: this.current, vibration: this.vibration, motor: this.motor,
      fault: this.fault, uptime: Math.floor((Date.now() - this.started) / 1000),
      sequence: this.sequence, thresholds: this.thresholds,
    };
  }

  publish(topic, data, retain = false) {
    if (this.connected && this.client?.connected) {
      this.client.publish(this.topicPrefix + topic, JSON.stringify(data), { qos: 0, retain });
    }
  }

  publishState() { this.publish('state', { online: true, ...this.payload() }, true); }
  publishTelemetry() {
    if (!this.connected) return;
    this.sequence += 1;
    this.publish('telemetry', this.payload());
  }

  event(type, message, details = {}) {
    const event = { id: `${this.bootId}:${randomUUID()}`, type, message, details: { ...details, occurredAt: Date.now() } };
    if (this.connected) this.publish('events', event);
    else { this.eventBuffer.push(event); if (this.eventBuffer.length > 32) this.eventBuffer.shift(); }
  }

  trip(reason) {
    if (this.fault) return;
    this.fault = reason;
    this.motor = 'stopped';
    this.event('fault', reason === 'sensor' ? 'Sensor failure: motor protection latched.'
      : `${reason === 'overcurrent' ? 'Current' : 'Vibration'} threshold exceeded. Motor shut down locally.`,
    { reason, current: this.current, vibration: this.vibration, offline: !this.connected });
    this.publishState();
    this.publishTelemetry();
  }

  tick() {
    const t = (Date.now() - this.started) / 1000;
    const running = this.motor === 'running';
    this.current = running ? 0.42 + Math.sin(t * 2.1) * 0.028 + Math.sin(t * 7) * 0.009 : 0.003;
    this.vibration = running ? 0.078 + Math.sin(t * 2.7) * 0.014 + Math.cos(t * 5) * 0.004 : 0.004;
    if (this.scenario === 'vibration' && running) this.vibration = 0.68 + Math.sin(t) * 0.03;
    if (this.scenario === 'overcurrent' && running) this.current = 1.85 + Math.sin(t) * 0.04;
    this.current = +this.current.toFixed(4);
    this.vibration = +this.vibration.toFixed(4);
    if (this.scenario === 'sensor') this.trip('sensor');
    else if (running && this.current > this.thresholds.current) this.trip('overcurrent');
    else if (running && this.vibration > this.thresholds.vibration) this.trip('vibration');
  }

  control(command, retained = false) {
    const { id, action, values, expiresAt } = command ?? {};
    if (typeof id !== 'string' || !id || id.length > 80 || retained) return;
    if (this.commands.has(id)) { this.publish('ack', this.commands.get(id)); return; }
    let error;
    if (action === 'stop') {
      // Match firmware: stopping is safe even if the device clock is unavailable.
      this.motor = 'stopped';
      this.event('motor', 'Motor stopped by operator.');
    } else if (!Number.isFinite(expiresAt) || expiresAt < Date.now() || expiresAt > Date.now() + 30_000) error = 'Command expired or invalid.';
    else if (action === 'start') {
      if (this.fault) error = 'Reset the latched fault before starting.';
      else if (this.scenario === 'sensor') error = 'Sensor is unavailable.';
      else { this.motor = 'running'; this.event('motor', 'Motor started by operator.'); }
    } else if (action === 'reset') {
      if (this.motor === 'running') error = 'Stop the motor before resetting.';
      else if (this.scenario === 'sensor') error = 'Sensor fault is still active. Restore normal conditions first.';
      else if (this.current > this.thresholds.current || this.vibration > this.thresholds.vibration) error = 'Readings must be below the protection thresholds.';
      else {
        this.motor = 'stopped'; this.fault = null;
        this.event('reset', 'Fault reset. Motor remains stopped.');
      }
    } else if (action === 'thresholds') {
      if (!validThresholds(values)) error = 'Threshold values are outside the supported range.';
      else if (this.motor === 'running') error = 'Stop the motor before changing thresholds.';
      else {
        this.thresholds = { ...values };
        this.event('configuration', 'Protection thresholds updated.', { thresholds: this.thresholds });
        this.tick();
      }
    } else error = 'Unknown command.';
    const ack = { id, ok: !error, ...(error ? { error } : {}) };
    this.commands.set(id, ack);
    if (this.commands.size > 64) this.commands.delete(this.commands.keys().next().value);
    if (!error) this.tick();
    this.publishState(); this.publishTelemetry(); this.publish('ack', ack);
  }

  async setScenario(scenario) {
    if (scenario === 'disconnect') {
      this.disconnected = true;
      this.publish('state', { online: false }, true);
      this.connected = false;
      if (this.client) await new Promise((resolve) => this.client.end(false, {}, resolve));
    } else if (scenario === 'reconnect') {
      if (this.disconnected) { this.disconnected = false; this.connect(); }
    } else {
      this.scenario = scenario;
      this.tick();
      this.publishTelemetry();
    }
  }

  async close() {
    this.closing = true;
    clearInterval(this.timer); clearInterval(this.publishTimer);
    if (this.client) await new Promise((resolve) => this.client.end(true, {}, resolve));
  }
}
