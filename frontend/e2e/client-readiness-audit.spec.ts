import { expect, test, type Page } from '@playwright/test';

test.setTimeout(180_000);

const adminEmail = process.env.E2E_ADMIN_EMAIL ?? process.env.SEED_ADMIN_EMAIL;
const runId = Date.now().toString().slice(-7);
let checkingProtectedAdminMutations = false;

async function openAuthenticatedApp(page: Page) {
  await page.goto('/');
  await expect(page).not.toHaveURL(/\/login/);
  await expect(page.getByRole('main').first()).toBeVisible();
  const session = await page.evaluate(async () => {
    const response = await fetch('/api/v1/auth/me');
    const envelope = await response.json() as { data?: { user?: { id?: string } } };
    return { ok: response.ok, userId: envelope.data?.user?.id };
  });
  expect(session.ok).toBe(true);
  expect(session.userId).toBeTruthy();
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
      && !(checkingProtectedAdminMutations && /status of 40[03]/.test(message.text()))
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
  await openAuthenticatedApp(page);
  const routes = [
    '/', '/orders', '/orders/new', '/leads', '/customers', '/customers/new',
    '/store-sales', '/store-sales/new', '/store-sales/shifts', '/store-sales/credit',
    '/deliveries', '/returns', '/returns/new', '/products', '/products/new',
    '/products/labels', '/inventory', '/inventory/movements', '/inventory/adjustments',
    '/purchasing/suppliers', '/purchasing/orders', '/purchasing/orders/new',
    '/purchasing/grns', '/purchasing/grns/new', '/purchasing/returns',
    '/purchasing/payments', '/purchasing/payables', '/accounts/expenses',
    '/accounts/payments', '/accounts/cod', '/accounts/periods', '/accounts/cash-summary',
    '/reports', '/staff', '/staff/new', '/staff/roles', '/settings',
    '/settings/couriers', '/settings/backups', '/settings/imports', '/activity',
    '/activity/daily-summary', '/activity/login-history', '/notifications', '/tasks',
    '/sync', '/profile',
  ];
  for (const route of routes) {
    await page.goto(route);
    await expect(page.getByRole('main').first()).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('h1').first()).toBeVisible({ timeout: 15_000 });
    await expect(page).not.toHaveURL(/\/404(?:\?|$)/);
    await page.waitForTimeout(2_000);
  }
});

test('protected System Administrator identity cannot be changed through UI or API', async ({ page }) => {
  await openAuthenticatedApp(page);
  await page.goto('/profile');
  await expect(page.getByRole('heading', { name: 'Your profile' })).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('#profile-email')).toBeDisabled();
  await expect(page.locator('#profile-name')).toBeDisabled();
  await expect(page.locator('#profile-phone')).toBeDisabled();
  await expect(page.getByRole('tab', { name: 'Security' })).toHaveCount(0);

  const adminId = await page.evaluate(async () => {
    const response = await fetch('/api/v1/auth/me');
    const envelope = await response.json() as {
      data?: { user?: { id: string; role?: { name: string } } };
    };
    return {
      ok: response.ok,
      role: envelope.data?.user?.role?.name,
      id: envelope.data?.user?.id,
    };
  });
  expect(adminId.ok).toBe(true);
  expect(adminId.role).toBe('Administrator');
  expect(adminId.id).toBeTruthy();

  checkingProtectedAdminMutations = true;
  let rejectedMutations: number[];
  try {
    rejectedMutations = await page.evaluate(async (id) => {
      const token = decodeURIComponent(
        document.cookie
          .split('; ')
          .find((part) => part.startsWith('gt_csrf='))
          ?.split('=')
          .slice(1)
          .join('=') ?? '',
      );
      const headers = { 'Content-Type': 'application/json', 'X-CSRF-Token': token };
      const profile = await fetch('/api/v1/auth/me', {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ phone: '0771234567' }),
      });
      const password = await fetch(`/api/v1/users/${id}/reset-password`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ newPassword: 'ReplacementPassword1' }),
      });
      const deactivate = await fetch(`/api/v1/users/${id}/deactivate`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ reason: 'Audit protection check' }),
      });
      return [profile.status, password.status, deactivate.status];
    }, adminId.id!);
  } finally {
    checkingProtectedAdminMutations = false;
  }
  expect(rejectedMutations).toEqual([403, 403, 400]);

  const protectedUser = await page.evaluate(async (id) => {
    const response = await fetch(`/api/v1/users/${id}`);
    const envelope = await response.json() as {
      data?: { email: string; isActive: boolean };
    };
    return { status: response.status, user: envelope.data };
  }, adminId.id!);
  expect(protectedUser.status).toBe(200);
  expect(protectedUser.user).toMatchObject({
    email: adminEmail,
    isActive: true,
  });
});

test('create realistic customer and verify profile tabs', async ({ page }) => {
  await openAuthenticatedApp(page);
  await page.goto('/customers/new');
  const customerNameInput = page.locator('#customer-name');
  await expect(customerNameInput).toBeVisible({ timeout: 15_000 });
  await customerNameInput.fill(`Kasun Perera ${runId}`);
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
  await openAuthenticatedApp(page);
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
