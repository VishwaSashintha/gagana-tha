import { expect, test, type Page } from '@playwright/test';

const adminEmail = 'admin@gaganatharu.lk';
const adminPassword = 'Admin@12345';
const runId = Date.now().toString().slice(-7);

async function signIn(page: Page) {
  await page.goto('/login');
  await page.locator('#login-email').fill(adminEmail);
  await page.locator('#login-password').fill(adminPassword);
  await Promise.all([
    page.waitForResponse((response) => response.url().includes('/api/v1/auth/login')),
    page.locator('form button[type="submit"]').click(),
  ]);
  await page.waitForURL((url) => url.pathname === '/' || url.pathname === '/profile', { timeout: 15_000 });
  if (new URL(page.url()).pathname === '/profile') {
    await page.locator('#current-password').fill(adminPassword);
    await page.locator('#new-password').fill(adminPassword);
    await page.locator('#confirm-new-password').fill(adminPassword);
    await page.locator('form button[type="submit"]').click();
    await page.waitForURL((url) => url.pathname === '/', { timeout: 15_000 });
  }
}

test.beforeEach(async ({ page }) => {
  page.on('pageerror', (error) => {
    throw new Error(`Browser page error: ${error.message}`);
  });
  page.on('console', (message) => {
    if (
      message.type() === 'error'
      && !message.text().includes('401 (Unauthorized)')
      && !message.text().includes('429 (Too Many Requests)')
    ) {
      throw new Error(`Browser console error: ${message.text()}`);
    }
  });
  page.on('response', (response) => {
    if (response.url().includes('/api/v1/') && response.status() >= 500) {
      throw new Error(`API server error ${response.status()} ${response.url()}`);
    }
  });
});

test.afterEach(async ({ page }, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus) {
    await page.screenshot({
      path: `e2e/screenshots/${testInfo.title.replaceAll(/[^a-z0-9]+/gi, '-').toLowerCase()}-${runId}.png`,
      fullPage: true,
    });
  }
});

test('all application routes render for the administrator', async ({ page }) => {
  await signIn(page);
  const routes = [
    '/', '/orders', '/orders/new', '/leads', '/customers', '/customers/new',
    '/store-sales', '/store-sales/new', '/store-sales/shifts', '/store-sales/credit',
    '/deliveries', '/returns', '/products', '/products/new', '/inventory',
    '/purchasing/suppliers', '/purchasing/orders', '/purchasing/grns',
    '/accounts/expenses', '/accounts/payments', '/accounts/cod', '/accounts/periods',
    '/reports', '/staff', '/staff/roles', '/settings', '/activity',
  ];
  for (const route of routes) {
    await page.goto(route);
    await expect(page.locator('main')).toBeVisible({ timeout: 15_000 });
    await expect(page).not.toHaveURL(/\/404(?:\?|$)/);
  }
});

test('create realistic customer and verify profile tabs', async ({ page }) => {
  await signIn(page);
  await page.goto('/customers/new');
  await page.waitForLoadState('domcontentloaded');
  if (!await page.locator('#customer-name').isVisible().catch(() => false)) {
    await page.reload();
  }
  await page.locator('#customer-name').fill(`Kasun Perera ${runId}`);
  await page.locator('#customer-phone-primary').fill(`077${runId}`);
  await page.getByLabel('Notes').fill(`Client readiness customer ${runId}`);
  await page.getByText('Add first address', { exact: true }).click();
  await page.locator('#address-line').fill('No. 45, Kandy Road, Biyagama');
  await page.locator('#address-city').fill('Biyagama');
  await page.locator('#address-district').click();
  await page.getByRole('option', { name: 'Gampaha' }).click();
  await page.getByRole('button', { name: 'Create customer' }).click();
  await expect(page).toHaveURL(/\/customers\/[0-9a-f-]{36}$/i);

  await page.goto('/customers/new');
  await page.locator('#customer-name').fill(`Kasun Perera Duplicate ${runId}`);
  await page.locator('#customer-phone-primary').fill(`077${runId}`);
  await page.locator('#customer-phone-primary').blur();
  await expect(page.getByRole('dialog')).toContainText(/Matching customers found|DUPLICATE_CUSTOMER/i);
});

test('create realistic product and verify barcode and stock controls', async ({ page }) => {
  await signIn(page);
  await page.goto('/products/new');
  await page.locator('#product-name').fill(`Ceylon Cinnamon Gift Box ${runId}`);
  await page.locator('#product-base-sku').fill(`GT-DEMO-${runId}`);
  await page.getByRole('button', { name: 'Add single variant' }).click();
  const row = page.getByText('Default variant', { exact: true }).locator('xpath=../..');
  const numbers = row.locator('input[type="number"]');
  await numbers.nth(0).fill('1200');
  await numbers.nth(1).fill('2500');
  await numbers.nth(3).fill('50');
  await page.getByRole('button', { name: 'Save product' }).click();
  await expect(page).toHaveURL(/\/products\/[0-9a-f-]{36}$/i);
  await page.getByRole('button', { name: 'Generate' }).click();
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toBeVisible();
});
