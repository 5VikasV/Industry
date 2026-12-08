import { test, expect } from '@playwright/test';

test('hosted default reports missing cloud configuration without contacting a local backend', async ({ page }) => {
  const requests: string[] = [], sockets: string[] = [], errors: string[] = [];
  page.on('request', request => { if (request.url().includes('/api/')) requests.push(new URL(request.url()).pathname); });
  page.on('websocket', socket => sockets.push(socket.url()));
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/?source=cloud');
  await expect(page.getByText('Cloud logging is not configured yet', { exact: true })).toBeVisible();
  await expect(page.getByText('CLOUD RECORDS · READ ONLY', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start motor' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Export data' })).toBeDisabled();
  await expect(page.locator('.metric-card').first().locator('.metric-main strong')).toHaveText('—');
  await expect(page.locator('.alert.error')).toHaveCount(0);
  expect(requests).toEqual(['/api/cloud']); expect(sockets).toEqual([]); expect(errors).toEqual([]);
  await page.screenshot({ path: '/tmp/industry-cloud-unconfigured.png', fullPage: true });
});

test('explicit browser simulation operates with no API and cannot impersonate MQTT or physical evidence', async ({ page }) => {
  const requests: string[] = [];
  await page.route('**/api/**', route => { requests.push(route.request().url()); return route.abort(); });
  await page.goto('/?source=demo');
  await expect(page.getByText('BROWSER DEMO · SIMULATED', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start motor' })).toBeEnabled();
  await page.getByRole('button', { name: 'Start motor' }).click();
  await expect(page.locator('.motor-state strong')).toHaveText('Running');
  await expect(page.locator('.system-panel')).toContainText('Browser demo does not use MQTT');
  await page.getByRole('button', { name: 'Drop Wi-Fi' }).click();
  await page.getByRole('button', { name: 'Overcurrent', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Reconnect', exact: true }).click();
  await expect(page.locator('.fault-alert')).toContainText('Overcurrent detected');
  await expect(page.locator('.motor-state strong')).toHaveText('Stopped');
  await page.getByRole('button', { name: 'Normal', exact: true }).click();
  await page.getByRole('button', { name: 'Reset fault', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Start motor' })).toBeEnabled();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export data' }).click();
  expect((await download).suggestedFilename()).toContain('demo');
  await page.reload();
  await expect(page.locator('.motor-state strong')).toHaveText('Stopped');
  expect(requests).toEqual([]);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: '/tmp/industry-browser-demo.png', fullPage: true });
});

test('cloud fixtures retain stale timestamps and unknown fields; cloud buttons never send commands', async ({ page }) => {
  // Fixture is deliberately marked as a test; never shipped as device history.
  const stamp = new Date(Date.now() - 3_600_000).toISOString();
  const latest = { timestamp: stamp, current: .41, vibration: .08, motor: 'stopped', fault: 'unknown' };
  await page.route('**/api/cloud?*', route => route.fulfill({ json: {
    configured: true, channelId: '123', channelUrl: 'https://thingspeak.mathworks.com/channels/123',
    status: 'available', error: null, latest, history: [latest], events: [],
    thresholds: null, uptime: null, sequence: null, sourceVerified: false, lastEntryId: 9, fetchedAt: new Date().toISOString(),
  } }));
  await page.goto('/?source=cloud');
  await expect(page.getByText('Cloud records — origin not verified', { exact: true })).toBeVisible();
  await expect(page.getByText('Historical sample — no fresh cloud update in the last minute.', { exact: true })).toBeVisible();
  await expect(page.locator('.metric-card').first().locator('.metric-main strong')).toHaveText('0.41');
  await expect(page.locator('.metric-card').nth(3).locator('.metric-main strong')).toHaveText('—');
  await expect(page.getByRole('button', { name: 'Start motor' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Configure thresholds' })).toBeDisabled();
  await expect(page.locator('.system-panel')).toContainText('Live connection not observable');
  await expect(page.getByText('Not recorded', { exact: true })).toHaveCount(2);
  await page.getByRole('button', { name: 'Event log', exact: true }).click();
  await expect(page.getByText('Cloud snapshots do not contain the complete MQTT event log.', { exact: true })).toBeVisible();
});

test('source changes clear demo data rather than relabel it as cloud records', async ({ page }) => {
  await page.goto('/?source=demo');
  await page.getByRole('button', { name: 'Start motor' }).click();
  await expect(page.locator('.motor-state strong')).toHaveText('Running');
  await page.getByRole('combobox', { name: 'Dashboard data source' }).selectOption('cloud');
  await expect(page.getByText('Cloud logging is not configured yet', { exact: true })).toBeVisible();
  await expect(page.locator('.metric-card').first().locator('.metric-main strong')).toHaveText('—');
  await expect(page.locator('.event-list')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Start motor' })).toBeDisabled();
});
