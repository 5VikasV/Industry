import { defineConfig } from '@playwright/test';
import config from './playwright.hosted.config';

// Explicit manual smoke check. Controls exercised by this suite are browser-only;
// the hosted cloud reader is read-only and never receives hardware commands.
export default defineConfig({
  ...config,
  webServer: undefined,
  use: { ...config.use, baseURL: process.env.LIVE_URL || 'https://industry-six-sigma.vercel.app' },
});
