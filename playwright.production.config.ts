import { defineConfig } from '@playwright/test';
import config from './playwright.config';

export default defineConfig({
  ...config,
  use: { ...config.use, baseURL: 'http://127.0.0.1:3001' },
  webServer: {
    ...(config.webServer as object),
    command: 'npm start',
    url: 'http://127.0.0.1:3001/api/state',
  },
});
