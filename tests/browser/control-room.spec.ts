import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page, request }) => {
  await request.post('/api/simulator', { data: { scenario: 'reconnect' } });
  await request.post('/api/simulator', { data: { scenario: 'normal' } });
  await expect.poll(async () => (await (await request.get('/api/state')).json()).connected).toBe(true);
  for (const action of ['stop', 'reset']) {
    await request.post('/api/commands', { data: { action } });
    await expect.poll(async () => (await (await request.get('/api/state')).json()).pendingCommands.length).toBe(0);
  }
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Start motor' })).toBeEnabled();
});

test('real MQTT controls, latched faults, acknowledgement and separate restart', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await expect(page.getByText('SIMULATOR MODE', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Start motor' }).click();
  await expect(page.locator('.motor-state strong')).toHaveText('Running');
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeEnabled();
  await expect.poll(async () => Number(await page.locator('.metric-card').first().locator('.metric-main strong').textContent())).toBeGreaterThan(.2);
  await page.getByRole('button', { name: 'Vibration fault', exact: true }).click();
  await expect(page.locator('.fault-alert')).toContainText('Excessive vibration');
  await expect(page.locator('.motor-state strong')).toHaveText('Stopped');
  await expect(page.getByRole('button', { name: 'Start motor' })).toBeDisabled();
  await page.getByRole('button', { name: 'Normal', exact: true }).click();
  await page.getByRole('button', { name: 'Reset fault', exact: true }).click();
  await expect(page.locator('.fault-alert')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Start motor' })).toBeEnabled();
  await expect(page.locator('.motor-state strong')).toHaveText('Stopped');
  await page.getByRole('button', { name: 'Start motor' }).click();
  await expect(page.locator('.motor-state strong')).toHaveText('Running');
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeEnabled();
  await page.screenshot({ path: '/tmp/fieldwork-desktop.png', fullPage: true });
  expect(errors).toEqual([]);
});

test('threshold controls persist, CSV downloads, history and searchable events', async ({ page }) => {
  await page.getByRole('button', { name: 'Configure thresholds' }).click();
  const modal = page.getByRole('dialog');
  await modal.getByLabel('Current trip threshold').fill('1.25');
  await modal.getByLabel('Vibration trip threshold').fill('0.4');
  await modal.getByRole('button', { name: 'Apply thresholds' }).click();
  await expect(modal.locator('.applied-values')).toContainText('1.25 A');
  await expect(modal.locator('.applied-values')).toContainText('0.4 g');
  await expect(modal.getByRole('button', { name: 'Apply thresholds' })).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);
  await page.reload();
  await expect(page.getByText('Limit 1.25 A', { exact: true })).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export data' }).click();
  expect((await download).suggestedFilename()).toContain('.csv');
  await page.getByRole('button', { name: 'Signal history', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Latest readings' })).toBeVisible();
  await page.getByRole('combobox', { name: 'Reading time range' }).selectOption('1h');
  await page.getByRole('button', { name: 'Event log', exact: true }).click();
  await page.getByRole('textbox', { name: 'Search events' }).fill('threshold');
  await expect(page.locator('.full-events')).toContainText('Protection thresholds updated');
});

test('offline controls, reconnect and responsive layout', async ({ page }) => {
  await page.getByRole('button', { name: 'Start motor' }).click();
  await expect(page.locator('.motor-state strong')).toHaveText('Running');
  await page.getByRole('button', { name: 'Drop Wi-Fi' }).click();
  await expect(page.locator('.alert.offline')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start motor' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Reconnect', exact: true }).click();
  await expect(page.locator('.alert.offline')).toHaveCount(0);
  await expect(page.locator('.motor-state strong')).toHaveText('Running');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('heading', { name: 'A pulse on your machine.' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(page.locator('.motor-state strong')).toHaveText('Stopped');
  await page.screenshot({ path: '/tmp/fieldwork-mobile.png', fullPage: true });
  await page.getByRole('button', { name: 'Project guide', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('Explore the simulator');
  await page.keyboard.press('Escape');
});

test('sensor and current faults use live protection states', async ({ page }) => {
  await page.getByRole('button', { name: 'Start motor' }).click();
  await expect(page.locator('.motor-state strong')).toHaveText('Running');
  await page.getByRole('button', { name: 'Overcurrent', exact: true }).click();
  await expect(page.locator('.fault-alert')).toContainText('Overcurrent detected');
  await page.getByRole('button', { name: 'Normal', exact: true }).click();
  await page.getByRole('button', { name: 'Reset fault', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Start motor' })).toBeEnabled();
  await page.getByRole('button', { name: 'Sensor failure', exact: true }).click();
  await expect(page.locator('.fault-alert')).toContainText('Sensor reading failure');
  await page.getByRole('button', { name: 'Reset fault', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Sensor fault is still active' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start motor' })).toBeDisabled();
});

test('an offline device shuts down locally and delivers its buffered fault on reconnect', async ({ page }) => {
  await page.getByRole('button', { name: 'Start motor' }).click();
  await expect(page.locator('.motor-state strong')).toHaveText('Running');
  await page.getByRole('button', { name: 'Drop Wi-Fi' }).click();
  await expect(page.locator('.alert.offline')).toBeVisible();
  await page.getByRole('button', { name: 'Overcurrent', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Reconnect', exact: true }).click();
  await expect(page.locator('.fault-alert')).toContainText('Overcurrent detected');
  await expect(page.locator('.motor-state strong')).toHaveText('Stopped');
  await expect(page.getByRole('button', { name: 'Start motor' })).toBeDisabled();
  await expect(page.locator('.event-list').first()).toContainText('Motor shut down locally');
});
