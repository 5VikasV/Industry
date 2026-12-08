import { useCallback, useEffect, useRef, useState } from 'react';
import type { CloudView, Command, DashboardSource, MachineEvent, MachineState, Reading, Thresholds } from './types';
import { BrowserDemo } from './browserDemo';

export async function request<T>(url: string, body?: unknown): Promise<T> {
  const response = await fetch(url, body === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload.error || `Request failed (${response.status})`);
  }
  return response.json();
}

export function useMachine() {
  const [source, updateSource] = useState<DashboardSource>(() => {
    const requested = new URLSearchParams(location.search).get('source');
    if (requested === 'local' || requested === 'cloud' || requested === 'demo') return requested;
    return ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) ? 'local' : 'cloud';
  });
  const [cloudView, setCloudView] = useState<CloudView | null>(null);
  const sourceRef = useRef(source);
  sourceRef.current = source;
  const generation = useRef(0);
  const demo = useRef<BrowserDemo | null>(null);
  const [state, setState] = useState<MachineState | null>(null);
  const [events, setEvents] = useState<MachineEvent[]>([]);
  const [history, setHistory] = useState<Reading[]>([]);
  const [range, setRange] = useState('15m');
  const [socketConnected, setSocketConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [command, setCommand] = useState<Command | null>(null);
  const latestCommand = useRef<string | null>(null);
  const rangeRef = useRef(range);
  rangeRef.current = range;
  const setSource = useCallback((next: DashboardSource) => {
    if (next === sourceRef.current) return;
    sourceRef.current = next; generation.current += 1;
    // Clear in the same update as the source label, before another frame/export.
    setState(null); setHistory([]); setEvents([]); setError(null); setCommand(null);
    setCloudView(null); setSocketConnected(false); demo.current = null;
    latestCommand.current = null;
    updateSource(next);
  }, []);
  const refresh = useCallback(async () => {
    if (source !== 'local') return;
    const requestGeneration = generation.current;
    try {
      const [nextState, nextEvents] = await Promise.all([
        request<MachineState>('/api/state'), request<MachineEvent[]>('/api/events?limit=200'),
      ]);
      if (sourceRef.current !== 'local' || requestGeneration !== generation.current) return;
      setState(nextState); setEvents(nextEvents); setError(null);
    } catch (cause) {
      if (sourceRef.current === 'local' && requestGeneration === generation.current) throw cause;
    }
  }, [source]);

  useEffect(() => {
    if (source !== 'local') return;
    let disposed = false;
    const controller = new AbortController();
    fetch(`/api/history?range=${range}`, { signal: controller.signal })
      .then(response => { if (!response.ok) throw new Error('Could not load reading history'); return response.json(); })
      .then((data: Reading[]) => { if (!disposed) setHistory(data); })
      .catch(cause => { if (!disposed) setError(cause.message); });
    return () => { disposed = true; controller.abort(); };
  }, [range, source]);

  useEffect(() => {
    if (source !== 'local') return;
    let disposed = false;
    let socket: WebSocket | undefined;
    let retry: ReturnType<typeof setTimeout>;
    function connect() {
      socket = new WebSocket(`${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/ws`);
      socket.onopen = () => {
        if (disposed) return;
        setSocketConnected(true);
        refresh().catch(cause => setError(cause.message));
        request<Reading[]>(`/api/history?range=${rangeRef.current}`).then(data => { if (!disposed) setHistory(data); }).catch(() => {});
      };
      socket.onmessage = event => {
        if (disposed) return;
        try {
          const message = JSON.parse(event.data);
          if (message.type === 'state') setState(message.data);
          if (message.type === 'telemetry') setHistory(previous => {
            const windowMs = rangeRef.current === '24h' ? 86400000 : rangeRef.current === '1h' ? 3600000 : 900000;
            const next = [...previous.filter(point => Date.parse(point.timestamp) >= Date.now() - windowMs), message.data];
            return next.slice(-86400);
          });
          if (message.type === 'event') setEvents(previous => [message.data, ...previous.filter(item => item.id !== message.data.id)].slice(0, 200));
          if (message.type === 'command' && (!latestCommand.current || message.data.id === latestCommand.current)) setCommand(message.data);
        } catch { setError('Received an unreadable device update'); }
      };
      socket.onclose = () => {
        if (disposed) return;
        setSocketConnected(false);
        retry = setTimeout(connect, 2000);
      };
      socket.onerror = () => socket?.close();
    }
    refresh().catch(cause => setError(cause.message));
    connect();
    const poll = setInterval(() => { refresh().catch(cause => setError(cause.message)); }, 10000);
    return () => { disposed = true; clearTimeout(retry); clearInterval(poll); socket?.close(); };
  }, [refresh, source]);

  const sendCommand = useCallback(async (action: string, values?: Thresholds) => {
    setError(null);
    if (source === 'cloud') throw new Error('Cloud records are read-only. Use the local MQTT dashboard for physical motor controls.');
    if (source === 'demo') {
      try {
        const result = demo.current!.command(action, values);
        setState(demo.current!.state()); setHistory(demo.current!.readings.filter(inRange)); setEvents([...demo.current!.events]);
        setCommand(result); return result;
      } catch (cause) {
        const message = (cause as Error).message; setError(message); setCommand({ id: '', status: 'rejected', error: message }); throw cause;
      }
    }
    latestCommand.current = null;
    const commandGeneration = generation.current;
    setCommand({ id: '', status: 'pending' });
    try {
      const result = await request<Command>('/api/commands', { action, ...(values ? { values } : {}) });
      if (commandGeneration !== generation.current) return result;
      latestCommand.current = result.id;
      // An acknowledgement can arrive over WebSocket before the HTTP response.
      setCommand(previous => previous?.id === result.id && previous.status !== 'pending' ? previous : result);
      return result;
    } catch (cause) {
      if (commandGeneration !== generation.current) throw cause;
      const message = (cause as Error).message;
      setError(message); setCommand({ id: '', status: 'rejected', error: message });
      throw cause;
    }
  }, [source, range]);
  useEffect(() => {
    if (command?.status !== 'pending') return;
    const timer = setTimeout(() => {
      setCommand(previous => previous?.status === 'pending'
        ? { ...previous, status: 'timeout', error: 'Confirmation was not received. Check the device state before retrying.' }
        : previous);
      refresh().catch(() => {});
    }, 9000);
    return () => clearTimeout(timer);
  }, [command, refresh]);
  const simulate = useCallback(async (scenario: string) => {
    if (source === 'demo') {
      try { demo.current!.simulate(scenario); setState(demo.current!.state()); setHistory(demo.current!.readings.filter(inRange)); setEvents([...demo.current!.events]); }
      catch (cause) { setError((cause as Error).message); }
      return;
    }
    if (source !== 'local') return;
    try { await request('/api/simulator', { scenario }); await refresh(); }
    catch (cause) { setError((cause as Error).message); }
  }, [refresh, source, range]);
  function inRange(point: Reading) {
    const windowMs = rangeRef.current === '24h' ? 86400000 : rangeRef.current === '1h' ? 3600000 : 900000;
    return Date.parse(point.timestamp) >= Date.now() - windowMs;
  }
  useEffect(() => {
    const next = new URL(location.href); next.searchParams.set('source', source); window.history.replaceState(null, '', next);
  }, [source]);
  useEffect(() => {
    if (source !== 'demo') return;
    const model = demo.current || new BrowserDemo(); demo.current = model;
    function update() { model.tick(); setState(model.state()); setHistory([...model.readings.filter(inRange)]); setEvents([...model.events]); setSocketConnected(true); }
    update(); const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [source, range]);
  useEffect(() => {
    if (source !== 'cloud') return;
    let disposed = false, fetching = false;
    const controller = new AbortController();
    async function load() {
      if (fetching) return; fetching = true;
      try {
        const response = await fetch(`/api/cloud?range=${range}`, { signal: controller.signal });
        if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) throw new Error('Hosted cloud API unavailable. Deploy the complete repository, including its api/cloud.js function.');
        const data: CloudView = await response.json();
        if (disposed) return;
        if (!['unconfigured', 'empty', 'available', 'error'].includes(data.status)) throw new Error('The cloud service returned an invalid response.');
        setCloudView(data); setHistory(data.history); setEvents(data.events);
        setState({ mode: 'hardware', connected: false, brokerConnected: false,
          lastSeen: data.latest?.timestamp ?? null,
          telemetry: data.latest ? { ...data.latest, uptime: data.uptime ?? 0, sequence: data.sequence ?? 0 } : null,
          thresholds: data.thresholds ?? { current: 0, vibration: 0 }, pendingCommands: [],
          cloud: { configured: data.configured, lastUpload: data.latest?.timestamp ?? null, error: data.error } });
        setError(data.error); setSocketConnected(false);
      } catch (cause) { if (!disposed) setError((cause as Error).message); }
      finally { fetching = false; }
    }
    load(); const timer = setInterval(load, 20000);
    return () => { disposed = true; controller.abort(); clearInterval(timer); };
  }, [source, range]);
  async function exportData() {
    const exportGeneration = generation.current;
    try {
      let text: string;
      if (source === 'local') {
        const response = await fetch(`/api/export?range=${range}`);
        if (!response.ok) throw new Error('Export unavailable while the local backend is disconnected.');
        text = await response.text();
      } else text = ['timestamp,current_a,vibration_g,motor,fault,data_source', ...history.map(point =>
        [point.timestamp, point.current, point.vibration, point.motor, point.fault ?? '', source === 'demo' ? 'simulated-browser' : 'thingspeak-channel'].join(','))].join('\r\n');
      if (exportGeneration !== generation.current) return;
      const href = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
      const anchor = document.createElement('a'); anchor.href = href; anchor.download = `machine-01-${source}-${range}.csv`; anchor.click();
      setTimeout(() => URL.revokeObjectURL(href), 1000);
    } catch (cause) { if (exportGeneration === generation.current) setError((cause as Error).message); }
  }
  return { source, setSource, cloudView, exportData, state, events, history, range, setRange, socketConnected, error, setError, command, sendCommand, simulate };
}
