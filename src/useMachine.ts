import { useCallback, useEffect, useRef, useState } from 'react';
import type { Command, MachineEvent, MachineState, Reading, Thresholds } from './types';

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
  const refresh = useCallback(async () => {
    const [nextState, nextEvents] = await Promise.all([
      request<MachineState>('/api/state'), request<MachineEvent[]>('/api/events?limit=200'),
    ]);
    setState(nextState); setEvents(nextEvents); setError(null);
  }, []);

  useEffect(() => {
    let disposed = false;
    const controller = new AbortController();
    fetch(`/api/history?range=${range}`, { signal: controller.signal })
      .then(response => { if (!response.ok) throw new Error('Could not load reading history'); return response.json(); })
      .then((data: Reading[]) => { if (!disposed) setHistory(data); })
      .catch(cause => { if (!disposed) setError(cause.message); });
    return () => { disposed = true; controller.abort(); };
  }, [range]);

  useEffect(() => {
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
  }, [refresh]);

  const sendCommand = useCallback(async (action: string, values?: Thresholds) => {
    setError(null);
    latestCommand.current = null;
    setCommand({ id: '', status: 'pending' });
    try {
      const result = await request<Command>('/api/commands', { action, ...(values ? { values } : {}) });
      latestCommand.current = result.id;
      // An acknowledgement can arrive over WebSocket before the HTTP response.
      setCommand(previous => previous?.id === result.id && previous.status !== 'pending' ? previous : result);
      return result;
    } catch (cause) {
      const message = (cause as Error).message;
      setError(message); setCommand({ id: '', status: 'rejected', error: message });
      throw cause;
    }
  }, []);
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
    try { await request('/api/simulator', { scenario }); await refresh(); }
    catch (cause) { setError((cause as Error).message); }
  }, [refresh]);
  return { state, events, history, range, setRange, socketConnected, error, setError, command, sendCommand, simulate };
}
