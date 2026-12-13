import { expect, test } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

const authFile = resolve(__dirname, '..', 'playwright', '.auth', 'admin.json');
const adminEmail = process.env.E2E_ADMIN_EMAIL ?? process.env.SEED_ADMIN_EMAIL;
const adminPassword = process.env.E2E_ADMIN_PASSWORD ?? process.env.SEED_ADMIN_PASSWORD;

test('authenticate the administrator for feature tests', async ({ request }) => {
  if (!adminEmail || !adminPassword) {
    throw new Error('Set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD to run authenticated browser tests.');
  }

  const response = await request.post('/api/v1/auth/login', {
    data: { email: adminEmail, password: adminPassword },
  });
  if (!response.ok()) {
    throw new Error(`Administrator authentication failed with HTTP ${response.status()}.`);
  }

  const envelope = await response.json() as {
    data?: { user?: { id?: string }; csrfToken?: string };
  };
  expect(envelope.data?.user?.id).toBeTruthy();
  expect(envelope.data?.csrfToken).toBeTruthy();

  await mkdir(dirname(authFile), { recursive: true });
  await request.storageState({ path: authFile });
});
