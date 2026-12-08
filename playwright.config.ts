import { defineConfig } from '@playwright/test';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const cachedChromium = [1248, 1243, 1234]
  .map(revision => join(homedir(), `.cache/ms-playwright/chromium-${revision}/chrome-linux64/chrome`))
  .find(path => existsSync(path));
export default defineConfig({
  testDir: './tests/browser',
  testIgnore: 'hosted.spec.ts',
  timeout: 30000,
  expect: { timeout: 8000 },
  workers: 1,
  use: {
    baseURL: 'http://127.0.0.1:5173',
    viewport: { width: 1512, height: 1100 },
    launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || cachedChromium },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'npm run dev',
    url: 'http://127.0.0.1:5173/api/state',
    reuseExistingServer: false,
    env: { DEVICE_MODE: 'simulator', MQTT_PORT: '1886', DB_PATH: `/tmp/fieldwork-browser-${process.pid}.sqlite`, THINGSPEAK_WRITE_KEY: '' },
    timeout: 30000,
  },
});
