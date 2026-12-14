import { expect, test } from '@playwright/test';

const viewports = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'mobile', width: 390, height: 844 },
];

const routes = ['/', '/orders', '/deliveries/sync', '/settings'];

test('dashboard and core pages fit desktop, tablet, and mobile viewports without browser errors', async ({ page }) => {
  const runtimeErrors: string[] = [];
  const failedApiResponses: string[] = [];

  page.on('pageerror', (error) => runtimeErrors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') {
      const text = message.text();
      const consoleNinjaCspMessage =
        text.startsWith("Connecting to 'ws://127.0.0.1:") &&
        text.includes('violates the following Content Security Policy directive');
      if (!consoleNinjaCspMessage) runtimeErrors.push(text);
    }
  });
  page.on('response', (response) => {
    if (response.url().includes('/api/v1/') && response.status() >= 400) {
      failedApiResponses.push(`${response.status()} ${response.url()}`);
    }
  });

  for (const viewport of viewports) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    for (const route of routes) {
      await page.goto(route);
      await expect(page.locator('main').first()).toBeVisible();
      const dimensions = await page.evaluate(() => ({
        clientWidth: document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
      }));
      expect(
        dimensions.scrollWidth,
        `${route} overflows horizontally at ${viewport.name} width`,
      ).toBeLessThanOrEqual(dimensions.clientWidth);
    }
  }

  expect(failedApiResponses, 'failed API responses').toEqual([]);
  expect(runtimeErrors, 'browser runtime errors').toEqual([]);
});
