import 'dotenv/config';
import { createSystem } from './system.js';

let system;
try {
  system = await createSystem();
  const address = await system.listen();
  console.log(`Machine monitor: http://${address.address}:${address.port}`);
  console.log(`Device mode: ${system.snapshot().mode}. MQTT: ${new URL(system.mqttUrl).host}`);
} catch (error) {
  console.error(`Unable to start machine monitor: ${error.message}`);
  if (system) await system.close();
  process.exitCode = 1;
}

let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, async () => {
  if (stopping) return;
  stopping = true;
  if (system) await system.close();
  process.exit(0);
});
