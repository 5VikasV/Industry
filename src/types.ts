export type Fault = 'overcurrent' | 'vibration' | 'sensor' | null;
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
