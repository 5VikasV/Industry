export type Fault = 'overcurrent' | 'vibration' | 'sensor' | 'unknown' | null;
export type Telemetry = { current: number; vibration: number; motor: 'running' | 'stopped'; fault: Fault; uptime: number; sequence: number };
export type Reading = Pick<Telemetry, 'current' | 'vibration' | 'motor' | 'fault'> & { timestamp: string };
export type Thresholds = { current: number; vibration: number };
export type MachineEvent = { id: number; timestamp: string; type: string; message: string; details: Record<string, unknown> };
export type MachineState = {
  mode: 'simulator' | 'hardware'; connected: boolean; brokerConnected: boolean; lastSeen: string | null;
  telemetry: Telemetry | null; thresholds: Thresholds;
  cloud: { configured: boolean; lastUpload: string | null; error: string | null };
  pendingCommands: { id: string; action: string }[];
};
export type Command = { id: string; status: 'pending' | 'acknowledged' | 'rejected' | 'timeout'; error?: string };
export type DashboardSource = 'local' | 'cloud' | 'demo';
export type CloudView = {
  configured: boolean; channelId: string | null; channelUrl: string | null;
  status: 'unconfigured' | 'empty' | 'available' | 'error'; error: string | null;
  latest: Reading | null; history: Reading[]; events: MachineEvent[];
  thresholds: Thresholds | null; uptime: number | null; sequence: number | null;
  sourceVerified: boolean; lastEntryId: number | null; fetchedAt: string;
};
