import { defineConfig } from '@playwright/test';
import config from './playwright.config';

export default defineConfig({
  ...config,
  testMatch: 'hosted.spec.ts',
  testIgnore: [],
  use: { ...config.use, baseURL: 'http://127.0.0.1:4173' },
  webServer: {
    command: 'node scripts/hosted-preview.mjs',
    url: 'http://127.0.0.1:4173/api/cloud',
    reuseExistingServer: false,
    env: { THINGSPEAK_CHANNEL_ID: '', THINGSPEAK_READ_KEY: '' },
  },
});
