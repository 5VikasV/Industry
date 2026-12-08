import { useEffect, useMemo, useState } from 'react';
import {
  Activity, ArrowDownToLine, ArrowRight, ArrowUpRight, BookOpen, Check, CheckCheck,
  ChevronDown, ChevronRight, CircleHelp, Clock3, Cloud, Cpu, FlaskConical, Gauge,
  History, LayoutDashboard, Loader2, Play, Radio, RotateCcw, Search, Settings2,
  ShieldCheck, ShieldOff, SlidersHorizontal, Square, Terminal, Waves, Wifi, WifiOff, X, Zap,
} from 'lucide-react';
import {
  Area, CartesianGrid, ComposedChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import Motor from './Motor';
import { useMachine } from './useMachine';
import type { CloudView, DashboardSource, MachineEvent, MachineState, Reading, Thresholds } from './types';

type View = 'overview' | 'history' | 'events' | 'setup';
const rangeLabels: Record<string, string> = { '15m': 'Last 15 minutes', '1h': 'Last hour', '24h': 'Last 24 hours' };
const faultLabels: Record<string, string> = { overcurrent: 'Overcurrent detected', vibration: 'Excessive vibration', sensor: 'Sensor reading failure', unknown: 'Unspecified cloud-reported fault' };
const time = (stamp: string) => new Date(stamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
function duration(seconds: number) {
  const hours = Math.floor(seconds / 3600);
  return `${String(hours).padStart(2, '0')}:${String(Math.floor(seconds / 60) % 60).padStart(2, '0')}:${String(Math.floor(seconds) % 60).padStart(2, '0')}`;
}
function EventIcon({ type }: { type: string }) {
  if (/fault|trip|sensor/.test(type)) return <ShieldOff size={15}/>;
  if (/threshold|config/.test(type)) return <SlidersHorizontal size={15}/>;
  if (/connect|offline|online/.test(type)) return <Wifi size={15}/>;
  if (/start|running/.test(type)) return <Play size={15}/>;
  return <Activity size={15}/>;
}
function EventRows({ events, full = false }: { events: MachineEvent[]; full?: boolean }) {
  if (!events.length) return <div className="empty-state"><History size={24}/><p>No events yet</p><span>Device activity will appear here as it happens.</span></div>;
  return <div className={`event-list ${full ? 'full-events' : ''}`}>{events.map(event => <div className="event-row" key={event.id}>
    <span className={`event-symbol ${/fault|trip|sensor/.test(event.type) ? 'danger' : ''}`}><EventIcon type={event.type}/></span>
    <div className="event-copy"><strong>{event.message}</strong><span>{event.type.replaceAll('_', ' ')}{full ? ` · ${new Date(event.timestamp).toLocaleDateString()}` : ''}</span></div>
    <time dateTime={event.timestamp}>{time(event.timestamp)}</time>
  </div>)}</div>;
}

function Sparkline({ data, field, color }: { data: Reading[]; field: 'current' | 'vibration'; color: string }) {
  const values = data.slice(-25).map(point => point[field]);
  const max = Math.max(...values, field === 'current' ? .5 : .1);
  const points = values.map((value, index) => `${values.length > 1 ? index / (values.length - 1) * 100 : 0},${29 - value / max * 24}`).join(' ');
  return <svg className="sparkline" viewBox="0 0 100 34" aria-hidden="true"><path d="M0 32H100" stroke="#344037" strokeDasharray="2 4"/>{values.length > 1 && <polyline points={points} stroke={color} strokeWidth="1.8" fill="none" strokeLinejoin="round"/>}</svg>;
}

function SignalChart({ history, field, threshold, connected, expanded = false, sampleInterval = 1000 }: { history: Reading[]; field: 'current' | 'vibration'; threshold: number | null; connected: boolean; expanded?: boolean; sampleInterval?: number }) {
  const color = field === 'current' ? '#c4ef76' : '#a0b9f2';
  const label = field === 'current' ? 'Motor current' : 'Vibration';
  const unit = field === 'current' ? 'A' : 'g';
  const plotted = useMemo(() => {
    const result: { timestamp: number; value: number | null }[] = [];
    // Keep chart cost bounded, preserve each bucket's maximum so a spike remains visible.
    const stride = Math.max(1, Math.ceil(history.length / 600));
    for (let index = 0; index < history.length; index += stride) {
      const bucket = history.slice(index, index + stride);
      const point = bucket.reduce((highest, next) => next[field] > highest[field] ? next : highest);
      const stamp = Date.parse(point.timestamp);
      const last = result.at(-1);
      if (last && stamp - last.timestamp > Math.max(sampleInterval * 2.5, stride * sampleInterval * 2.5)) result.push({ timestamp: last.timestamp + 1000, value: null });
      result.push({ timestamp: stamp, value: point[field] });
    }
    return result;
  }, [history, field, sampleInterval]);
  return <section className={`panel chart-panel ${expanded ? 'expanded' : ''}`}>
    <div className="panel-heading"><div><span className="signal-dot" style={{ background: color }}/><h3>{label}</h3><span className="unit-tag">{field === 'current' ? 'AMPERES' : 'RMS · g'}</span></div><span className="chart-rate">{connected ? '1 Hz stream' : 'Historical data'}</span></div>
    <div className="chart-legend"><span><i style={{ background: color }}/>Measured {label.toLowerCase()}</span><span><i className="threshold-key"/>Trip threshold <b>{threshold === null ? 'Not recorded' : `${threshold} ${unit}`}</b></span></div>
    <div className="signal-chart">
      {!plotted.length ? <div className="empty-state"><Activity size={24}/><p>Waiting for the first reading</p><span>The live signal will appear here.</span></div> : <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <ComposedChart data={plotted} margin={{ top: 15, right: 8, bottom: 3, left: -20 }}>
          <defs><linearGradient id={`chart-fill-${field}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={color} stopOpacity={.14}/><stop offset="100%" stopColor={color} stopOpacity={0}/></linearGradient></defs>
          <CartesianGrid vertical={false} stroke="#2b3432" strokeDasharray="3 5"/>
          <XAxis dataKey="timestamp" type="number" domain={['dataMin', 'dataMax']} scale="time" tickFormatter={value => new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', ...(history.length && Date.parse(history[history.length - 1].timestamp) - Date.parse(history[0].timestamp) < 120000 ? { second: '2-digit' as const } : {}) })} stroke="#55615b" tickLine={false} axisLine={false} minTickGap={60} tick={{ fontSize: 10, fill: '#849087' }}/>
          <YAxis domain={[0, (max: number) => Math.max(max * 1.15, (threshold ?? 0) * 1.2)]} tickCount={4} tickLine={false} axisLine={false} tick={{ fontSize: 10, fill: '#849087' }} tickFormatter={value => Number(value).toFixed(field === 'current' ? 1 : 2)}/>
          <Tooltip contentStyle={{ background: '#171f1c', border: '1px solid #3a493e', borderRadius: 8, color: '#e7ede5', fontSize: 12 }} labelFormatter={value => time(new Date(Number(value)).toISOString())} formatter={value => [`${Number(value).toFixed(3)} ${unit}`, label]}/>
          {threshold !== null && <ReferenceLine y={threshold} stroke="#b99263" strokeDasharray="5 5"/>}
          <Area type="linear" dataKey="value" stroke={color} strokeWidth={1.7} fill={`url(#chart-fill-${field})`} isAnimationActive={false} connectNulls={false} dot={plotted.length === 1 || sampleInterval > 1000 ? { r: 2, fill: color } : false}/>
        </ComposedChart>
      </ResponsiveContainer>}
    </div>
  </section>;
}

function ThresholdForm({ state, send, busy, onClose }: { state: MachineState; send: (action: string, values?: Thresholds) => Promise<unknown>; busy: boolean; onClose?: () => void }) {
  const [values, setValues] = useState(state.thresholds);
  const [error, setError] = useState('');
  useEffect(() => { setValues(state.thresholds); }, [state.thresholds.current, state.thresholds.vibration]);
  async function save(event: React.FormEvent) {
    event.preventDefault(); setError('');
    try { await send('thresholds', values); } catch (cause) { setError((cause as Error).message); }
  }
  return <form onSubmit={save} className="threshold-form">
    <div className="form-notice"><ShieldCheck size={19}/><p>These limits run on the NodeMCU. Protection continues when the website is closed.</p></div>
    <label htmlFor="current-limit">Current trip threshold <span>A</span></label>
    <div className="number-field"><Zap size={17}/><input id="current-limit" name="current-limit" type="number" min="0.05" max="5" step="0.01" required value={values.current} onChange={event => setValues({ ...values, current: Number(event.target.value) })}/><span>amperes</span></div>
    <p className="field-hint">0.05–5 A · Calibrate against your motor's normal current.</p>
    <label htmlFor="vibration-limit">Vibration trip threshold <span>g RMS</span></label>
    <div className="number-field"><Waves size={17}/><input id="vibration-limit" name="vibration-limit" type="number" min="0.01" max="4" step="0.01" required value={values.vibration} onChange={event => setValues({ ...values, vibration: Number(event.target.value) })}/><span>g RMS</span></div>
    <p className="field-hint">0.01–4 g · Dynamic acceleration with gravity removed.</p>
    <div className="applied-values"><span>Device-applied limits</span><strong>{state.thresholds.current} A <i>/</i> {state.thresholds.vibration} g</strong></div>
    <p className="field-hint">Stop the motor before applying thresholds. Changes are confirmed only after the device acknowledges them.</p>
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="form-actions">{onClose && <button type="button" className="button secondary" onClick={onClose}>Close</button>}<button type="submit" className="button primary" disabled={busy || !state.connected || state.telemetry?.motor === 'running'}>{busy ? <Loader2 size={16} className="spin"/> : <Check size={16}/>}Apply thresholds</button></div>
  </form>;
}

export default function App() {
  const { source, setSource, cloudView, exportData, state, history, events, range, setRange, socketConnected, error, setError, command, sendCommand, simulate } = useMachine();
  const [view, setView] = useState<View>('overview');
  const [thresholdOpen, setThresholdOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [eventFilter, setEventFilter] = useState('all');
  const [now, setNow] = useState(new Date());
  const [simBusy, setSimBusy] = useState(false);
  useEffect(() => { const timer = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(timer); }, []);
  useEffect(() => {
    if (!thresholdOpen && !helpOpen) return;
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') { setThresholdOpen(false); setHelpOpen(false); } };
    window.addEventListener('keydown', close); return () => window.removeEventListener('keydown', close);
  }, [thresholdOpen, helpOpen]);
  const cloud = source === 'cloud';
  const demo = source === 'demo';
  const isLocalHost = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  const limitsKnown = !cloud || Boolean(cloudView?.thresholds);
  const telemetry = state?.telemetry;
  const connected = Boolean(state?.connected && socketConnected && state.lastSeen && now.getTime() - Date.parse(state.lastSeen) < 6000);
  const fault = telemetry?.fault;
  const running = telemetry?.motor === 'running';
  const busy = command?.status === 'pending' || Boolean(state?.pendingCommands?.length);
  const controlDisabled = cloud || !connected || busy;
  const title = view === 'overview' ? 'A pulse on your machine.' : view === 'history' ? 'The story in every signal.' : view === 'events' ? 'Every moment, accounted for.' : 'Fine-tune your protection.';
  const filteredEvents = events.filter(event => `${event.message} ${event.type}`.toLowerCase().includes(search.toLowerCase()) && (eventFilter === 'all' || (eventFilter === 'faults' ? /fault|trip|sensor/.test(event.type) : /threshold|config|reset|start|stop/.test(event.type))));
  const safeSend = (action: string) => { sendCommand(action).catch(() => {}); };
  async function setScenario(scenario: string) { setSimBusy(true); try { await simulate(scenario); } finally { setSimBusy(false); } }
  const chartProps = { history, connected, sampleInterval: cloud ? 20000 : 1000 };
  const displayState = state ? { ...state, connected, brokerConnected: state.brokerConnected && socketConnected } : null;

  return <div className="app-shell">
    <aside className="sidebar" aria-label="Main navigation">
      <button className="brand-mark" aria-label="Fieldwork overview" onClick={() => setView('overview')}>f<span>.</span></button>
      <div className="sidebar-nav">{([
        ['overview', LayoutDashboard, 'Overview'], ['history', Activity, 'Signal history'], ['events', History, 'Event log'], ['setup', Settings2, 'Settings'],
      ] as const).map(([key, Icon, label]) => <button key={key} className={`nav-icon ${view === key ? 'active' : ''}`} aria-label={label} aria-current={view === key ? 'page' : undefined} title={label} onClick={() => setView(key)}><Icon size={21}/><span className="nav-tooltip">{label}</span></button>)}</div>
      <div className="sidebar-bottom"><button className="nav-icon" aria-label="Project guide" title="Project guide" onClick={() => setHelpOpen(true)}><BookOpen size={20}/></button><span className="avatar" title="Local workspace">FW</span></div>
    </aside>

    <div className="workspace">
      <header className="topbar">
        <a href="#" className="wordmark" onClick={event => { event.preventDefault(); setView('overview'); }}>FIELDWORK<span>INDUSTRIAL INTELLIGENCE</span></a>
        <div className="workspace-label"><span className="workspace-divider"/>{cloud ? 'Cloud records' : demo ? 'Browser demonstration' : 'Local workspace'} <ChevronDown size={13}/></div>
        <div className="topbar-right"><span className={`connection-label ${connected ? 'positive' : ''}`}><i/>{cloud ? 'Read-only cloud view' : demo ? connected ? 'Demo model active' : 'Demo link disconnected' : connected ? 'System connected' : 'Awaiting local connection'}</span><span className="topbar-divider"/><time className="live-clock">{now.toLocaleTimeString([], { hour12: false })}<span>LOCAL TIME</span></time><button className="icon-button" aria-label="Open project guide" onClick={() => setHelpOpen(true)}><CircleHelp size={19}/></button></div>
      </header>

      <main>
        <div className="breadcrumb">WORKSPACE <ChevronRight size={12}/> MACHINE 01 <ChevronRight size={12}/><span>{view === 'overview' ? 'OVERVIEW' : view === 'history' ? 'SIGNAL HISTORY' : view === 'events' ? 'EVENT LOG' : 'SETTINGS'}</span></div>
        <div className="page-heading"><div><h1>{title}</h1><p>{cloud ? 'Stored sensor samples from ThingSpeak. Physical controls stay on the local dashboard.' : demo ? 'Browser-only simulation. These are generated readings, not hardware evidence.' : 'Real-time condition monitoring through your local MQTT backend.'}</p></div><div className="heading-actions"><span className={`mode-badge ${state?.mode === 'hardware' ? 'hardware' : ''}`}><FlaskConical size={13}/>{cloud ? 'CLOUD RECORDS · READ ONLY' : demo ? 'BROWSER DEMO · SIMULATED' : state?.mode === 'hardware' ? 'HARDWARE MODE' : state?.mode === 'simulator' ? 'SIMULATOR MODE' : 'LOCAL BACKEND · CONNECTING'}</span><button className="button secondary export-button" onClick={exportData} disabled={!history.length}><ArrowDownToLine size={15}/>Export data</button></div></div>

        <section className="source-panel" aria-label="Data source">
          <div><strong>Data source</strong><p>{cloud ? 'Cloud records are snapshots, not a live connection to the relay.' : demo ? 'This independent model makes no MQTT connections and sends no cloud uploads.' : 'The laptop backend connects to MQTT. Its mode determines whether readings are physical or simulated.'}</p></div>
          <select aria-label="Dashboard data source" value={source} onChange={event => setSource(event.target.value as DashboardSource)}>
            <option value="cloud">ThingSpeak cloud records</option>
            <option value="demo">Browser demo (simulated)</option>
            <option value="local" disabled={!isLocalHost}>Local MQTT backend{!isLocalHost ? ' — open on laptop' : ''}</option>
          </select>
        </section>
        {cloud && <section className="source-notice" role="status"><Cloud size={21}/><div>
          <strong>{!cloudView ? 'Checking cloud configuration…' : cloudView.status === 'unconfigured' ? 'Cloud logging is not configured yet' : cloudView.status === 'empty' ? 'Channel configured — no valid sensor records yet' : cloudView.status === 'error' ? 'Cloud records are temporarily unavailable' : cloudView.sourceVerified ? 'Hardware source declared by the MQTT bridge' : 'Cloud records — origin not verified'}</strong>
          <p>{!cloudView?.configured ? 'A ThingSpeak channel and actual hardware uploads are required. The project currently has no verified cloud data. You can explicitly select Browser demo to explore the interface.' : 'The viewer refreshes every 20 seconds. Saved records do not prove that the device is currently online or that a relay physically switched.'}</p>
          {cloudView?.latest && <p>Last sample: <time>{new Date(cloudView.latest.timestamp).toLocaleString()}</time> · {Math.max(0, Math.floor((now.getTime() - Date.parse(cloudView.latest.timestamp)) / 1000))} seconds old · entry #{cloudView.lastEntryId ?? 'unknown'}</p>}
          {cloudView?.latest && now.getTime() - Date.parse(cloudView.latest.timestamp) > 60000 && <p className="negative">Historical sample — no fresh cloud update in the last minute.</p>}
          {cloudView?.channelUrl && <a href={cloudView.channelUrl} target="_blank" rel="noreferrer">View source channel</a>}
          <a href="https://github.com/5VikasV/Industry/blob/main/docs/submission.md" target="_blank" rel="noreferrer">Project evidence and remaining verification</a>
        </div></section>}
        {error && <div className="alert error" role="alert"><ShieldOff size={17}/><span>{error}</span><button aria-label="Dismiss error" onClick={() => setError(null)}><X size={16}/></button></div>}
        {!cloud && !connected && <div className="alert offline" role="status"><WifiOff size={17}/><span>{state ? 'Device signal unavailable. Readings are stale and remote controls are disabled.' : 'Connecting to your local monitoring service…'} {state?.lastSeen && `Last seen ${time(state.lastSeen)}.`}</span></div>}
        {connected && fault && <div className="alert error fault-alert" role="alert"><ShieldOff size={20}/><div><strong>{faultLabels[fault] || fault} — motor shut down</strong><span>Local protection has latched the fault. Check the machine, reset the fault, then start separately.</span></div><button className="button danger-outline" disabled={controlDisabled} onClick={() => safeSend('reset')}><RotateCcw size={15}/>Reset fault</button></div>}
        {command && command.status !== 'pending' && <div className={`command-feedback ${command.status === 'acknowledged' ? 'positive' : 'negative'}`} role="status">{command.status === 'acknowledged' ? <CheckCheck size={14}/> : <ShieldOff size={14}/>} {command.status === 'acknowledged' ? demo ? 'Simulated command applied by the browser model' : 'Command confirmed by device' : command.error || `Command ${command.status}`}</div>}

        {(view === 'overview' || view === 'history') && <div className="metrics-grid">
          <section className="metric-card"><div className="metric-label"><Zap size={15}/><span>Motor current</span><span className="metric-index">01</span></div><div className="metric-main"><strong>{telemetry ? telemetry.current.toFixed(2) : '—'}</strong><span>A</span><Sparkline data={history} field="current" color="#c4ef76"/></div><div className="metric-footer"><span className={connected ? 'positive' : ''}><i/>{cloud ? 'Cloud sample' : demo ? 'Simulated reading' : connected ? 'Live reading' : 'Awaiting live data'}</span><span>Limit {limitsKnown ? state?.thresholds.current ?? '—' : '—'} A</span></div></section>
          <section className="metric-card"><div className="metric-label"><Waves size={16}/><span>Vibration level</span><span className="metric-index">02</span></div><div className="metric-main"><strong>{telemetry ? telemetry.vibration.toFixed(3) : '—'}</strong><span>g <small>RMS</small></span><Sparkline data={history} field="vibration" color="#a0b9f2"/></div><div className="metric-footer"><span className={connected ? 'positive' : ''}><i/>{cloud ? 'Cloud sample' : demo ? 'Simulated reading' : connected ? 'Live reading' : 'Awaiting live data'}</span><span>Limit {limitsKnown ? state?.thresholds.vibration ?? '—' : '—'} g</span></div></section>
          <section className="metric-card"><div className="metric-label"><ShieldCheck size={16}/><span>Protection status</span><span className="metric-index">03</span></div><div className={`metric-main protection-value ${connected ? fault ? 'negative' : 'positive' : ''}`}><strong>{cloud ? !telemetry ? 'Unknown' : fault ? 'Fault record' : 'Clear record' : !connected ? 'Unknown' : fault ? 'Tripped' : demo ? 'Model armed' : 'Armed'}</strong><span className="shield-emblem"><ShieldCheck size={36} strokeWidth={1}/></span></div><div className="metric-footer"><span>{cloud ? 'Last uploaded fault flag' : connected ? fault ? demo ? 'Simulated shutdown' : 'Relay commanded off' : demo ? 'Simulated protection' : 'Local threshold protection' : 'Device state unavailable'}</span><span>{cloud ? 'SNAPSHOT' : demo ? 'MODEL' : 'ON DEVICE'}</span></div></section>
          <section className="metric-card"><div className="metric-label"><Clock3 size={15}/><span>Device uptime</span><span className="metric-index">04</span></div><div className="metric-main uptime-value"><strong>{cloud && cloudView?.uptime == null ? '—' : duration(telemetry?.uptime ?? 0)}</strong><Radio size={25} className={connected ? 'positive' : ''}/></div><div className="metric-footer"><span>{cloud ? 'At time of cloud sample' : demo ? 'Since demo started' : 'Since controller boot'}</span><span>{cloud ? 'RECORDED' : connected ? demo ? 'SIMULATED' : 'CONNECTED' : 'OFFLINE'}</span></div></section>
        </div>}

        {view === 'overview' && <>
          <div className="machine-row">
            <section className="panel machine-panel"><div className="panel-heading"><div><span className="section-number">01 /</span><h2>{cloud ? 'Machine reference view' : demo ? 'Simulated machine' : 'Machine live view'}</h2></div><span className="technical-label"><span className="mini-dot"/>DC MOTOR · 5V</span></div><Motor running={running} fault={Boolean(fault)} connected={connected} current={telemetry?.current ?? 0} vibration={telemetry?.vibration ?? 0}/><div className="machine-caption"><span><Cpu size={14}/>{cloud ? 'CLOUD RECORD · NO LIVE DEVICE LINK' : demo ? 'BROWSER MODEL' : state?.mode === 'hardware' ? 'NODEMCU ESP8266' : state ? 'VIRTUAL NODEMCU' : 'CONTROLLER NOT CONNECTED'}</span><span><i className={`mini-dot ${connected ? 'green' : ''}`}/>{cloud ? 'Recorded data' : demo ? 'Simulated data' : connected ? 'Telemetry streaming' : 'Signal unavailable'}</span><span className="machine-id">ASSET / MCH-001</span></div></section>
            <section className="panel control-panel"><div className="panel-heading"><div><Gauge size={16}/><h2>Motor control</h2></div><span className="technical-label">RELAY 01</span></div><div className={`motor-state ${connected && running ? 'running' : ''} ${fault && connected ? 'faulted' : ''}`}><span className="state-orbit"><span/>{!connected ? <WifiOff size={26}/> : fault ? <ShieldOff size={29}/> : running ? <Activity size={29}/> : <Square size={24}/>}</span><div><span className="eyebrow">{cloud ? 'CLOUD-RECORDED RELAY COMMAND' : connected ? 'CURRENT RELAY COMMAND' : 'LAST REPORTED RELAY COMMAND'}</span><strong>{!telemetry ? 'Waiting' : running ? 'Running' : 'Stopped'}</strong><p>{cloud ? 'Read-only view. Use the local dashboard to control hardware.' : !connected ? 'Waiting for a fresh device signal' : fault ? 'Fault latched · reset required' : running ? 'Machine is operating' : 'Ready when you are'}</p></div></div>
              <div className="control-buttons"><button className="button primary start-button" disabled={controlDisabled || running || Boolean(fault)} onClick={() => safeSend('start')}>{busy ? <Loader2 size={16} className="spin"/> : <Play size={16} fill="currentColor"/>}Start motor</button><button className="button stop-button" disabled={controlDisabled || !running} onClick={() => safeSend('stop')}><Square size={14} fill="currentColor"/>Stop</button></div>
              <button className="reset-button" disabled={controlDisabled || !fault} onClick={() => safeSend('reset')}><RotateCcw size={14}/>Reset fault latch<ArrowRight size={14}/></button>
              <div className="local-safety"><ShieldCheck size={16}/><p>{cloud ? 'Cloud records do not establish physical motor motion or local shutdown. Verify these on the hardware.' : demo ? 'This is a simulated safety model running in your browser. No physical motor is connected.' : 'Firmware protection runs on the controller independently of Wi-Fi. The reported motor state is a relay command, not measured shaft speed.'}</p></div>
              <button className="threshold-shortcut" disabled={cloud} onClick={() => setThresholdOpen(true)}><SlidersHorizontal size={16}/><span>Configure thresholds</span><ChevronRight size={15}/></button>
            </section>
          </div>
          <div className="section-heading"><div><h2>{cloud ? 'Recorded cloud signals' : demo ? 'Simulated signals' : 'Signals, in real time'}</h2><span>{cloud ? '20-second snapshots · not an MQTT stream' : demo ? 'Generated by the browser model' : 'Measurements received by MQTT'}</span></div><RangeSelector range={range} setRange={setRange}/></div>
          <div className="charts-grid"><SignalChart {...chartProps} field="current" threshold={limitsKnown ? state?.thresholds.current ?? 1.2 : null}/><SignalChart {...chartProps} field="vibration" threshold={limitsKnown ? state?.thresholds.vibration ?? .35 : null}/></div>
          <div className="bottom-grid"><section className="panel"><div className="panel-heading"><div><History size={16}/><h2>Recent activity</h2><span className="count-pill">{events.length}</span></div><button className="text-button" onClick={() => setView('events')}>View all<ArrowUpRight size={14}/></button></div>{cloud ? <div className="empty-state"><p>Exact MQTT event history is stored locally.</p><span>Periodic cloud fault flags cannot reconstruct every event.</span></div> : <EventRows events={events.slice(0, 4)}/>}</section><SystemPanel state={displayState} source={source} cloudView={cloudView}/></div>
        </>}

        {view === 'history' && <><div className="section-heading"><div><h2>Recorded signals</h2><span>{history.length.toLocaleString()} readings in this window · gaps indicate missing data</span></div><RangeSelector range={range} setRange={setRange}/></div><div className="history-charts"><SignalChart {...chartProps} field="current" threshold={limitsKnown ? state?.thresholds.current ?? 1.2 : null} expanded/><SignalChart {...chartProps} field="vibration" threshold={limitsKnown ? state?.thresholds.vibration ?? .35 : null} expanded/></div><section className="panel readings-table"><div className="panel-heading"><div><Terminal size={16}/><h2>Latest readings</h2></div><span className="technical-label">LATEST 20</span></div><div className="table-scroll"><table><thead><tr><th>Timestamp</th><th>Current</th><th>Vibration</th><th>Motor state</th><th>Fault</th></tr></thead><tbody>{history.slice(-20).reverse().map((point, index) => <tr key={`${point.timestamp}-${index}`}><td>{new Date(point.timestamp).toLocaleString()}</td><td>{point.current.toFixed(3)} A</td><td>{point.vibration.toFixed(3)} g</td><td><span className={`table-state ${point.motor === 'running' ? 'positive' : ''}`}>{point.motor}</span></td><td className={point.fault ? 'negative' : ''}>{point.fault ? faultLabels[point.fault] : '—'}</td></tr>)}</tbody></table>{!history.length && <div className="empty-state"><p>No readings in this time range</p></div>}</div></section></>}

        {view === 'events' && <section className="panel events-panel"><div className="events-toolbar"><div className="search-field"><Search size={16}/><input aria-label="Search events" placeholder="Search machine events…" value={search} onChange={event => setSearch(event.target.value)}/></div><select aria-label="Filter events" value={eventFilter} onChange={event => setEventFilter(event.target.value)}><option value="all">All events</option><option value="faults">Faults & protection</option><option value="controls">Controls & settings</option></select><span className="technical-label">{filteredEvents.length} EVENTS</span></div>{cloud ? <div className="empty-state"><p>Cloud snapshots do not contain the complete MQTT event log.</p><span>Export the local event history for submission evidence.</span></div> : <EventRows events={filteredEvents} full/>}</section>}

        {view === 'setup' && <div className="settings-grid"><section className="panel"><div className="panel-heading"><div><SlidersHorizontal size={16}/><h2>Protection thresholds</h2></div><span className="technical-label">DEVICE SETTINGS</span></div>{cloud ? <div className="empty-state"><p>Cloud records are read-only.</p><span>Apply thresholds through the local MQTT dashboard while the motor is stopped.</span></div> : state ? <ThresholdForm state={{ ...state, connected }} send={sendCommand} busy={busy}/> : <div className="empty-state"><p>Connecting to monitoring service…</p></div>}</section><div><SystemPanel state={displayState} source={source} cloudView={cloudView}/><section className="panel setting-note"><Cpu size={20}/><h3>Ready for the real machine?</h3><p>The local MQTT dashboard provides physical control. The hosted website reads ThingSpeak records. See the repository's submission guide for setup and the checks still needed for your actual circuit.</p><button className="text-button" onClick={() => setHelpOpen(true)}>Open connection guide<ArrowUpRight size={14}/></button></section></div></div>}

        {!cloud && state?.mode === 'simulator' && <section className="simulator-strip" aria-label="Simulator controls"><div className="simulator-title"><FlaskConical size={17}/><div><strong>Test the unexpected.</strong><span>{demo ? 'Browser simulation · no MQTT or physical motor' : 'MQTT simulator · no physical motor connected'}</span></div></div><div className="simulator-actions"><button disabled={simBusy} onClick={() => setScenario('normal')}><Check size={13}/>Normal</button><button disabled={simBusy} onClick={() => setScenario('vibration')}><Waves size={13}/>Vibration fault</button><button disabled={simBusy} onClick={() => setScenario('overcurrent')}><Zap size={13}/>Overcurrent</button><button disabled={simBusy} onClick={() => setScenario('sensor')}><Cpu size={13}/>Sensor failure</button><button disabled={simBusy} onClick={() => setScenario(connected ? 'disconnect' : 'reconnect')}>{connected ? <WifiOff size={13}/> : <Wifi size={13}/>} {connected ? 'Drop Wi-Fi' : 'Reconnect'}</button></div></section>}
        <footer className="page-footer"><span><span className="footer-logo">f.</span> FIELDWORK <i>/</i> MACHINE CONDITION MONITORING</span><span>Industry 4.0 <i>·</i> Built for a clearer picture.</span></footer>
      </main>
    </div>

    {thresholdOpen && state && <Dialog title="Protection thresholds" subtitle="CONFIGURE / MACHINE 01" close={() => setThresholdOpen(false)}><ThresholdForm state={{ ...state, connected }} send={sendCommand} busy={busy} onClose={() => setThresholdOpen(false)}/></Dialog>}
    {helpOpen && <Dialog title="Your machine, connected." subtitle="FIELD NOTES / QUICK START" close={() => setHelpOpen(false)}><div className="guide-content"><p>Fieldwork connects a NodeMCU, vibration sensor, current sensor and relay to a local control room.</p><div className="guide-step"><span>01</span><div><h3>Explore the simulator</h3><p>Start the motor, watch live readings, then trigger a fault. Select Normal to clear the simulated cause, reset the latch, and start separately.</p></div></div><div className="guide-step"><span>02</span><div><h3>Connect your hardware</h3><p>Follow <code>docs/hardware.md</code>. Power the relay and motor from a separate 5V supply. Upload the firmware in <code>firmware/</code> with your Wi-Fi and MQTT settings.</p></div></div><div className="guide-step"><span>03</span><div><h3>Switch to real readings</h3><p>Set <code>DEVICE_MODE=hardware</code> in your local <code>.env</code>, restart the app, and connect NodeMCU to the laptop's MQTT broker. Detailed instructions are in <code>README.md</code>.</p></div></div><div className="guide-step"><span>04</span><div><h3>Add cloud logging</h3><p>Create a ThingSpeak channel and add its write key to the laptop's <code>.env</code>. Configure the channel ID and optional read key on Vercel. A positive ThingSpeak entry ID is the evidence of a successful upload; no channel has been configured in this checkout.</p></div></div><a className="guide-course" href="https://nptel.ac.in/courses/106105195" target="_blank" rel="noreferrer"><BookOpen size={18}/><div><strong>Learn Industry 4.0 · IIT Kharagpur</strong><span>Free NPTEL learning · optional paid certification</span></div><ArrowUpRight size={17}/></a></div></Dialog>}
  </div>;
}

function RangeSelector({ range, setRange }: { range: string; setRange: (range: string) => void }) {
  return <div className="range-select"><Clock3 size={13}/><select aria-label="Reading time range" value={range} onChange={event => setRange(event.target.value)}>{Object.entries(rangeLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select><ChevronDown size={13}/></div>;
}
function SystemPanel({ state, source, cloudView }: { state: MachineState | null; source: DashboardSource; cloudView: CloudView | null }) {
  const demo = source === 'demo', cloud = source === 'cloud';
  return <section className="panel system-panel"><div className="panel-heading"><div><Radio size={16}/><h2>System connections</h2></div><span className="technical-label">PIPELINE</span></div>
    <div className="system-row"><span className="system-icon"><Cpu size={18}/></span><div><strong>{cloud ? 'Physical controller' : demo ? 'Browser simulation' : state?.mode === 'hardware' ? 'NodeMCU controller' : state ? 'Virtual controller' : 'Controller'}</strong><span>{cloud ? 'Live connection not observable from cloud records' : demo ? 'Generated data · not a hardware connection' : state?.mode === 'hardware' ? 'ESP8266 · machine/01' : 'MQTT simulator · machine/sim-01'}</span></div><span className={`connection-pill ${!cloud && state?.connected ? 'positive' : ''}`}>{cloud ? 'Not observed' : demo ? 'Simulated' : state?.connected ? 'Connected' : 'Offline'}</span></div>
    <div className="system-row"><span className="system-icon"><Wifi size={18}/></span><div><strong>MQTT broker</strong><span>{cloud ? 'Runs on the laptop · not inside this viewer' : demo ? 'Browser demo does not use MQTT' : 'Local telemetry & commands'}</span></div><span className={`connection-pill ${source === 'local' && state?.brokerConnected ? 'positive' : ''}`}>{cloud ? 'Not observed' : demo ? 'Not used' : state?.brokerConnected ? 'Connected' : 'Offline'}</span></div>
    <div className="system-row"><span className="system-icon"><Cloud size={18}/></span><div><strong>ThingSpeak cloud</strong><span>{cloud ? cloudView?.latest ? `Recorded ${new Date(cloudView.latest.timestamp).toLocaleString()}` : 'Waiting for configured channel and real uploads' : state?.mode === 'simulator' || demo ? 'No simulated uploads' : state?.cloud.error || (state?.cloud.lastUpload ? `Last accepted upload ${time(state.cloud.lastUpload)}` : 'HTTPS · 20 second interval')}</span></div><span className="connection-pill">{cloud ? cloudView?.latest ? 'Records available' : cloudView?.configured ? 'No records' : 'Not set up' : demo || state?.mode === 'simulator' ? 'Disabled' : state?.cloud.configured ? state.cloud.error ? 'Error' : state.cloud.lastUpload ? 'Accepted' : 'Waiting' : 'Not set up'}</span></div>
  </section>;
}
function Dialog({ title, subtitle, close, children }: { title: string; subtitle: string; close: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const focused = document.activeElement as HTMLElement | null;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
    dialog?.focus();
    function trap(event: KeyboardEvent) {
      if (event.key !== 'Tab') return;
      const nodes = dialog?.querySelectorAll<HTMLElement>('button:not(:disabled),input,select,a[href]');
      if (!nodes?.length) return;
      const first = nodes[0], last = nodes[nodes.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || document.activeElement === dialog)) { event.preventDefault(); first.focus(); }
    }
    document.addEventListener('keydown', trap);
    return () => { document.body.style.overflow = previous; document.removeEventListener('keydown', trap); focused?.focus(); };
  }, []);
  return <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) close(); }}><section role="dialog" aria-modal="true" aria-labelledby="dialog-title" tabIndex={-1} className="modal"><div className="modal-heading"><div><span className="eyebrow">{subtitle}</span><h2 id="dialog-title">{title}</h2></div><button className="icon-button" aria-label="Close dialog" onClick={close}><X size={20}/></button></div>{children}</section></div>;
}
