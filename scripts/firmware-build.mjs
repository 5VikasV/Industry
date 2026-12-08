import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const localExecutable = resolve(root, '.venv', process.platform === 'win32' ? 'Scripts/pio.exe' : 'bin/pio');
const executable = process.env.PLATFORMIO_EXECUTABLE || (existsSync(localExecutable) ? localExecutable : 'pio');

// Keep toolchain/download caches inside this checkout by default. This runner
// only compiles: it does not upload or assert anything about a connected device.
const child = spawn(executable, ['run', '-d', resolve(root, 'firmware')], {
  cwd: root,
  stdio: 'inherit',
  env: {
    ...process.env,
    PLATFORMIO_CORE_DIR: process.env.PLATFORMIO_CORE_DIR || resolve(root, 'firmware/.pio-core'),
  },
});

child.once('error', (error) => {
  if (error.code === 'ENOENT') {
    console.error('PlatformIO was not found. Install it into .venv or add pio to PATH; see README.md.');
  } else console.error(`Unable to start the firmware compiler: ${error.message}`);
  process.exitCode = 1;
});
child.once('exit', (code, signal) => {
  if (signal) console.error(`Firmware build interrupted by ${signal}.`);
  process.exitCode = code ?? 1;
});
