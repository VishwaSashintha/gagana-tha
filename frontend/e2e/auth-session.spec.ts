import { expect, request as apiRequest, test } from '@playwright/test';

const adminEmail = process.env.E2E_ADMIN_EMAIL ?? process.env.SEED_ADMIN_EMAIL;
const adminPassword = process.env.E2E_ADMIN_PASSWORD ?? process.env.SEED_ADMIN_PASSWORD;
const apiBaseUrl = process.env.BACKEND_INTERNAL_URL ?? 'http://localhost:4000';

test('unauthenticated requests are denied and authenticated sessions can log out', async () => {
  if (!adminEmail || !adminPassword) {
    throw new Error('Set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD for authentication tests.');
  }

  const context = await apiRequest.newContext({
    baseURL: apiBaseUrl,
    storageState: { cookies: [], origins: [] },
  });
  try {
    expect((await context.storageState()).cookies).toHaveLength(0);
    const unauthenticated = await context.get('/api/v1/auth/me');
    expect(unauthenticated.url()).toBe(`${apiBaseUrl}/api/v1/auth/me`);
    expect(unauthenticated.status()).toBe(401);

    const publicRegistration = await context.post('/api/v1/auth/register', {
      headers: {
        Cookie: 'gt_csrf=registration-probe',
        'X-CSRF-Token': 'registration-probe',
      },
      data: { fullName: 'Unauthenticated Registration', email: 'public-signup@example.test' },
    });
    expect(publicRegistration.status()).toBe(404);

    const invalidLogin = await context.post('/api/v1/auth/login', {
      data: { email: adminEmail, password: `${adminPassword}-invalid` },
    });
    expect(invalidLogin.status()).toBe(401);

    const login = await context.post('/api/v1/auth/login', {
      data: { email: adminEmail, password: adminPassword },
    });
    expect(login.status()).toBe(200);
    const loginBody = await login.json() as {
      data?: { csrfToken?: string; user?: { id?: string } };
    };
    const csrfToken = loginBody.data?.csrfToken;
    expect(loginBody.data?.user?.id).toBeTruthy();
    expect(csrfToken).toBeTruthy();

    for (let attempt = 0; attempt < 12; attempt += 1) {
      const authenticated = await context.get('/api/v1/auth/me');
      expect(authenticated.status(), `authenticated session check ${attempt + 1}`).toBe(200);
    }

    const logout = await context.post('/api/v1/auth/logout', {
      headers: { 'X-CSRF-Token': csrfToken ?? '' },
    });
    expect(logout.status()).toBe(204);

    const afterLogout = await context.get('/api/v1/auth/me');
    expect(afterLogout.status()).toBe(401);
  } finally {
    await context.dispose();
  }
});

test('protected browser routes redirect unauthenticated visitors to login', async ({ browser }) => {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  try {
    const page = await context.newPage();
    await page.goto('/settings');
    await expect(page).toHaveURL(/\/login(?:\?|$)/);
    await expect(page.getByRole('button', { name: /sign in/i })).toBeVisible();
  } finally {
    await context.close();
  }
});
