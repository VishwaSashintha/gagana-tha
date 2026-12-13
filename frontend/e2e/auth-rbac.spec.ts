import { expect, request as apiRequest, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';

const adminEmail = process.env.E2E_ADMIN_EMAIL ?? process.env.SEED_ADMIN_EMAIL;
const adminPassword = process.env.E2E_ADMIN_PASSWORD ?? process.env.SEED_ADMIN_PASSWORD;
const apiBaseUrl = process.env.BACKEND_INTERNAL_URL ?? 'http://localhost:4000';

type ApiEnvelope<T> = { data?: T };

test('Data Entry can access permitted endpoints but cannot list staff users', async () => {
  if (!adminEmail || !adminPassword) {
    throw new Error('Set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD for RBAC tests.');
  }

  const admin = await apiRequest.newContext({ baseURL: apiBaseUrl });
  let createdUserId: string | undefined;
  let adminCsrfToken: string | undefined;
  try {
    const adminLogin = await admin.post('/api/v1/auth/login', {
      data: { email: adminEmail, password: adminPassword },
    });
    expect(adminLogin.status()).toBe(200);
    const adminLoginBody = await adminLogin.json() as ApiEnvelope<{
      csrfToken?: string;
      user?: { id?: string };
    }>;
    adminCsrfToken = adminLoginBody.data?.csrfToken;
    expect(adminCsrfToken).toBeTruthy();

    const rolesResponse = await admin.get('/api/v1/roles');
    expect(rolesResponse.status()).toBe(200);
    const rolesBody = await rolesResponse.json() as ApiEnvelope<
      Array<{ id: string; name: string }> | { items: Array<{ id: string; name: string }> }
    >;
    const rolesData = rolesBody.data;
    const roles = Array.isArray(rolesData) ? rolesData : rolesData?.items ?? [];
    const dataEntryRole = roles.find((role) => role.name === 'Data Entry');
    expect(dataEntryRole).toBeTruthy();

    const email = `e2e-${randomUUID()}@example.test`;
    const password = `E2e!Temp-${randomUUID()}`;
    const createResponse = await admin.post('/api/v1/users', {
      headers: { 'X-CSRF-Token': adminCsrfToken ?? '' },
      data: {
        fullName: 'E2E Data Entry',
        email,
        roleId: dataEntryRole?.id,
        password,
        mustChangePassword: false,
      },
    });
    expect(createResponse.status()).toBe(201);
    const createBody = await createResponse.json() as ApiEnvelope<{ id?: string }>;
    createdUserId = createBody.data?.id;
    expect(createdUserId).toBeTruthy();

    const dataEntry = await apiRequest.newContext({ baseURL: apiBaseUrl });
    try {
      const login = await dataEntry.post('/api/v1/auth/login', {
        data: { email, password },
      });
      expect(login.status()).toBe(200);

      const currentUser = await dataEntry.get('/api/v1/auth/me');
      expect(currentUser.status()).toBe(200);

      const forbiddenStaffList = await dataEntry.get('/api/v1/users');
      expect(forbiddenStaffList.status()).toBe(403);
    } finally {
      await dataEntry.dispose();
    }
  } finally {
    if (createdUserId && adminCsrfToken) {
      const deactivated = await admin.post(`/api/v1/users/${createdUserId}/deactivate`, {
        headers: { 'X-CSRF-Token': adminCsrfToken },
        data: { reason: 'Automated RBAC test cleanup' },
      });
      expect(deactivated.status()).toBe(200);
    }
    await admin.dispose();
  }
});
