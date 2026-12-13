import { expect, request as apiRequest, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';

const adminEmail = process.env.E2E_ADMIN_EMAIL ?? process.env.SEED_ADMIN_EMAIL;
const adminPassword = process.env.E2E_ADMIN_PASSWORD ?? process.env.SEED_ADMIN_PASSWORD;
const apiBaseUrl = process.env.BACKEND_INTERNAL_URL ?? 'http://localhost:4000';
const frontendBaseUrl = process.env.PLAYWRIGHT_BASE_URL ?? 'http://localhost:3000';

type ApiEnvelope<T> = { data?: T };
type Role = { id: string; name: string };
type StaffUser = {
  id: string;
  fullName: string;
  email: string;
  roleId: string;
  role: { id: string; name: string };
  isActive: boolean;
  version: number;
};

test('Administrator manages staff roles and Data Entry is denied staff access', async ({ browser }) => {
  if (!adminEmail || !adminPassword) {
    throw new Error('Set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD for RBAC tests.');
  }

  const admin = await apiRequest.newContext({ baseURL: apiBaseUrl });
  const runId = randomUUID();
  const createdUsers: StaffUser[] = [];
  let customRoleId: string | undefined;
  let adminCsrfToken: string | undefined;
  let dataEntryCredentials: { email: string; password: string } | undefined;
  let dataEntryRoleId: string | undefined;

  try {
    const adminLogin = await admin.post('/api/v1/auth/login', {
      data: { email: adminEmail, password: adminPassword },
    });
    expect(adminLogin.status()).toBe(200);
    const adminLoginBody = await adminLogin.json() as ApiEnvelope<{
      csrfToken?: string;
    }>;
    adminCsrfToken = adminLoginBody.data?.csrfToken;
    expect(adminCsrfToken).toBeTruthy();

    const adminHeaders = { 'X-CSRF-Token': adminCsrfToken ?? '' };
    const rolesResponse = await admin.get('/api/v1/roles');
    expect(rolesResponse.status()).toBe(200);
    const rolesBody = await rolesResponse.json() as ApiEnvelope<Role[]>;
    const roles = rolesBody.data ?? [];
    const managerRole = roles.find((role) => role.name === 'Manager');
    const orderCheckerRole = roles.find((role) => role.name === 'Order Checker');
    const dataEntryRole = roles.find((role) => role.name === 'Data Entry');
    expect(managerRole).toBeTruthy();
    expect(orderCheckerRole).toBeTruthy();
    expect(dataEntryRole).toBeTruthy();
    dataEntryRoleId = dataEntryRole?.id;

    async function createStaffUser(role: Role, label: string): Promise<StaffUser> {
      const email = `e2e-${runId}-${label.toLowerCase().replace(/\s+/g, '-')}@example.test`;
      const password = `E2e!Temp-${randomUUID()}`;
      const response = await admin.post('/api/v1/users', {
        headers: adminHeaders,
        data: {
          fullName: `E2E ${label} ${runId.slice(0, 8)}`,
          email,
          roleId: role.id,
          password,
          mustChangePassword: false,
        },
      });
      expect(response.status()).toBe(201);
      const body = await response.json() as ApiEnvelope<StaffUser>;
      expect(body.data?.id).toBeTruthy();
      const user = body.data!;
      createdUsers.push(user);
      if (role.name === 'Data Entry') dataEntryCredentials = { email, password };
      expect(user.role.name).toBe(role.name);

      const updateResponse = await admin.patch(`/api/v1/users/${user.id}`, {
        headers: adminHeaders,
        data: {
          fullName: `${user.fullName} Updated`,
          version: user.version,
        },
      });
      expect(updateResponse.status()).toBe(200);
      const updatedBody = await updateResponse.json() as ApiEnvelope<StaffUser>;
      expect(updatedBody.data?.fullName).toBe(`${user.fullName} Updated`);

      const deactivateResponse = await admin.post(`/api/v1/users/${user.id}/deactivate`, {
        headers: adminHeaders,
        data: { reason: 'Automated RBAC test lifecycle' },
      });
      expect(deactivateResponse.status()).toBe(200);
      const deactivatedBody = await deactivateResponse.json() as ApiEnvelope<StaffUser>;
      expect(deactivatedBody.data?.isActive).toBe(false);

      const activateResponse = await admin.post(`/api/v1/users/${user.id}/activate`, {
        headers: adminHeaders,
      });
      expect(activateResponse.status()).toBe(200);
      const activatedBody = await activateResponse.json() as ApiEnvelope<StaffUser>;
      expect(activatedBody.data?.isActive).toBe(true);

      return user;
    }

    await createStaffUser(managerRole!, 'Manager');
    await createStaffUser(orderCheckerRole!, 'Order Checker');
    const dataEntryUser = await createStaffUser(dataEntryRole!, 'Data Entry');

    const customRoleName = `POS User / Order Manager ${runId.slice(0, 8)}`;
    const createRoleResponse = await admin.post('/api/v1/roles', {
      headers: adminHeaders,
      data: {
        name: customRoleName,
        description: 'E2E custom POS and order management role',
        copyFromRoleId: managerRole?.id,
      },
    });
    expect(createRoleResponse.status()).toBe(201);
    const createRoleBody = await createRoleResponse.json() as ApiEnvelope<Role>;
    expect(createRoleBody.data?.id).toBeTruthy();
    customRoleId = createRoleBody.data!.id;

    const updateRoleResponse = await admin.patch(`/api/v1/roles/${customRoleId}`, {
      headers: adminHeaders,
      data: { description: 'Updated E2E POS and order management role' },
    });
    expect(updateRoleResponse.status()).toBe(200);
    const updatedRoleBody = await updateRoleResponse.json() as ApiEnvelope<{
      description: string;
      isSystem: boolean;
    }>;
    expect(updatedRoleBody.data?.description).toBe('Updated E2E POS and order management role');
    expect(updatedRoleBody.data?.isSystem).toBe(false);

    const customPermissions = [
      'orders.view',
      'orders.create',
      'orders.update',
      'orders.submit',
      'orders.verify',
      'pos.open_shift',
      'pos.close_shift',
      'pos.cash_movement',
    ];
    const permissionResponse = await admin.put(`/api/v1/roles/${customRoleId}/permissions`, {
      headers: adminHeaders,
      data: { permissionKeys: customPermissions },
    });
    expect(permissionResponse.status()).toBe(200);
    const permissionBody = await permissionResponse.json() as ApiEnvelope<{
      permissionKeys: string[];
    }>;
    expect(permissionBody.data?.permissionKeys).toEqual([...customPermissions].sort());

    const customRole = { id: customRoleId, name: customRoleName };
    const customUser = await createStaffUser(customRole, 'POS Order Manager');

    const dataEntryApi = await apiRequest.newContext({ baseURL: apiBaseUrl });
    try {
      const login = await dataEntryApi.post('/api/v1/auth/login', {
        data: {
          email: dataEntryCredentials?.email,
          password: dataEntryCredentials?.password,
        },
      });
      expect(login.status()).toBe(200);

      const forbiddenUsers = await dataEntryApi.get('/api/v1/users');
      expect(forbiddenUsers.status()).toBe(403);
      const forbiddenRoles = await dataEntryApi.get('/api/v1/roles');
      expect(forbiddenRoles.status()).toBe(403);
    } finally {
      await dataEntryApi.dispose();
    }

    const dataEntryBrowser = await browser.newContext();
    try {
      const uiLogin = await dataEntryBrowser.request.post(
        new URL('/api/v1/auth/login', frontendBaseUrl).toString(),
        {
          data: {
            email: dataEntryCredentials?.email,
            password: dataEntryCredentials?.password,
          },
        },
      );
      expect(uiLogin.status()).toBe(200);

      const page = await dataEntryBrowser.newPage();
      await page.goto(new URL('/staff', frontendBaseUrl).toString());
      await expect(page.getByText('You do not have permission to view staff.')).toBeVisible();
      await page.goto(new URL('/staff/roles', frontendBaseUrl).toString());
      await expect(page.getByText('You do not have permission to view roles.')).toBeVisible();
    } finally {
      await dataEntryBrowser.close();
    }

    expect(customUser.role.name).toBe(customRoleName);
    expect(dataEntryUser.role.name).toBe('Data Entry');
  } finally {
    if (adminCsrfToken) {
      const adminHeaders = { 'X-CSRF-Token': adminCsrfToken };
      const customUser = createdUsers.find((user) => user.roleId === customRoleId);
      if (customRoleId && customUser && dataEntryRoleId) {
        const currentResponse = await admin.get(`/api/v1/users/${customUser.id}`);
        if (currentResponse.ok()) {
          const currentBody = await currentResponse.json() as ApiEnvelope<StaffUser>;
          const current = currentBody.data;
          if (current?.roleId === customRoleId) {
            const reassigned = await admin.patch(`/api/v1/users/${customUser.id}`, {
              headers: adminHeaders,
              data: { roleId: dataEntryRoleId, version: current.version },
            });
            expect(reassigned.status()).toBe(200);
          }
        }
      }

      for (const user of createdUsers) {
        const deactivated = await admin.post(`/api/v1/users/${user.id}/deactivate`, {
          headers: adminHeaders,
          data: { reason: 'Automated RBAC test cleanup' },
        });
        expect(deactivated.status()).toBe(200);
      }

      if (customRoleId) {
        const deletedRole = await admin.delete(`/api/v1/roles/${customRoleId}`, {
          headers: adminHeaders,
        });
        expect(deletedRole.status()).toBe(204);
      }
    }
    await admin.dispose();
  }
});
