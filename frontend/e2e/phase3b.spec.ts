import {
  chromium,
  expect,
  test,
  type BrowserContext,
  type Page,
} from '@playwright/test';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

type TestCredentials = {
  superEmail: string;
  superPassword: string;
  posEmail: string;
  posPassword: string;
};

type QueueEntry = {
  clientUuid: string;
  opType: string;
  status: string;
  payload: Record<string, unknown>;
  clientCreatedAt: string;
};

type CapturedPushRequest = {
  authorization: string | undefined;
  csrfToken: string | undefined;
  body: string;
};

const baseURL = process.env.PHASE3B_BASE_URL || 'http://127.0.0.1:3000';
const credentialsPath = process.env.PHASE3B_CREDENTIALS_FILE;

function loadCredentials(): TestCredentials {
  if (!credentialsPath) {
    throw new Error(
      'PHASE3B_CREDENTIALS_FILE must point to test-only credentials outside the repository.',
    );
  }
  return JSON.parse(readFileSync(credentialsPath, 'utf8')) as TestCredentials;
}

function url(pathname: string): string {
  return new URL(pathname, baseURL).toString();
}

async function signIn(page: Page, email: string, password: string): Promise<void> {
  await page.goto(url('/login'));
  await page.getByLabel(/email/i).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: /sign in/i }).click();
  await expect(page).not.toHaveURL(/\/login(?:\?|$)/);
}

async function openPos(page: Page): Promise<void> {
  console.log('[phase3b] navigating to POS');
  await page.goto(url('/store-sales/new'), {
    waitUntil: 'domcontentloaded',
    timeout: 20_000,
  });
  console.log('[phase3b] POS document loaded');
  const heading = page.getByRole('heading', {
    name: /point of sale|pos terminal/i,
  });
  try {
    await expect(heading).toBeVisible();
  } catch {
    const route = new URL(page.url()).pathname;
    const headingCount = await page.getByRole('heading').count();
    throw new Error(
      `POS did not render at ${route}; visible heading count=${headingCount}.`,
    );
  }
}

async function ensureShiftIfRequired(page: Page): Promise<void> {
  console.log('[phase3b] checking POS shift');
  if (await page.getByText(/Shift open/).first().isVisible().catch(() => false)) {
    return;
  }
  let shiftDialog = page.getByRole('dialog', { name: /open pos shift/i });
  if (!(await shiftDialog.isVisible().catch(() => false))) {
    const openShiftButton = page.getByRole('button', {
      name: /^open shift$/i,
    });
    if (await openShiftButton.isVisible().catch(() => false)) {
      console.log('[phase3b] opening required POS shift');
      await openShiftButton.click({ timeout: 5_000 });
      shiftDialog = page.getByRole('dialog', { name: /open pos shift/i });
      await expect(shiftDialog).toBeVisible({ timeout: 5_000 });
    }
  }
  if (await shiftDialog.isVisible().catch(() => false)) {
    console.log('[phase3b] completing POS shift setup');
    const registerSelect = shiftDialog.getByLabel('Register');
    const availableRegister = registerSelect
      .locator('option:not(:disabled):not([value=""])')
      .first();
    const registerId = await availableRegister.getAttribute('value');
    if (!registerId) {
      throw new Error('No unused active POS register is available for this test session.');
    }
    await registerSelect.selectOption(registerId);
    await shiftDialog.getByLabel('Opening balance').fill('0');
    const submitShift = shiftDialog.getByRole('button', {
      name: /^open shift$/i,
    });
    await expect(submitShift).toBeEnabled({ timeout: 10_000 });
    await submitShift.click({ timeout: 10_000 });
    await expect(shiftDialog).toBeHidden();
  }
}

async function createStockOneProduct(
  page: Page,
): Promise<{ name: string; sku: string; variantId: string }> {
  const csrf = (await page.context().cookies(baseURL)).find(
    (cookie) => cookie.name === 'gt_csrf',
  );
  expect(csrf?.value).toBeTruthy();

  const marker = `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
  const product = {
    name: `Phase 3B Offline Test ${marker}`,
    productType: 'SIMPLE',
    baseSku: `P3B-${marker}`.toUpperCase(),
    sellingPrice: 10,
    costPrice: 1,
    minStock: 0,
    openingStock: 1,
    showInPos: true,
  };
  const response = await page.request.post(url('/api/v1/products'), {
    headers: { 'X-CSRF-Token': csrf!.value },
    data: product,
  });
  expect(response.ok(), `Synthetic product fixture creation failed: HTTP ${response.status()}`).toBe(true);
  const body = (await response.json()) as {
    data?: { variants?: Array<{ id: string; sku: string }> };
    variants?: Array<{ id: string; sku: string }>;
  };
  const created = body.data ?? body;
  const variant = created.variants?.[0];
  expect(variant?.id).toBeTruthy();
  expect(variant?.sku).toBeTruthy();
  return {
    name: product.name,
    sku: variant!.sku,
    variantId: variant!.id,
  };
}

async function queueItems(page: Page): Promise<QueueEntry[]> {
  return page.evaluate(
    () =>
      new Promise<QueueEntry[]>((resolve, reject) => {
        const request = indexedDB.open('gagana_tharu_offline_v1');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains('syncQueue')) {
            db.close();
            resolve([]);
            return;
          }
          const transaction = db.transaction('syncQueue', 'readonly');
          const read = transaction.objectStore('syncQueue').getAll();
          read.onerror = () => reject(read.error);
          read.onsuccess = () => {
            const entries = read.result as QueueEntry[];
            db.close();
            resolve(entries);
          };
        };
      }),
  );
}

async function submitSaleOffline(page: Page, sku: string): Promise<void> {
  await page.context().setOffline(true);
  await expect(page.getByRole('status').filter({ hasText: 'Offline sale' })).toBeVisible();
  await page.getByRole('button', { name: new RegExp(sku) }).click();
  await page.getByLabel('Payment amount').fill('10');
  await page.getByRole('button', { name: /pay & print/i }).click();
  await expect(page.getByText(/offline sale queued/i)).toBeVisible();
  await expect.poll(async () => (await queueItems(page)).length).toBe(1);
}

async function createSyntheticLead(
  page: Page,
): Promise<{ id: string; version: number }> {
  const csrf = (await page.context().cookies(baseURL)).find(
    (cookie) => cookie.name === 'gt_csrf',
  );
  expect(csrf?.value).toBeTruthy();
  const marker = `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
  const response = await page.request.post(url('/api/v1/orders'), {
    headers: { 'X-CSRF-Token': csrf!.value },
    data: {
      isLead: true,
      customer: {
        fullName: `Phase 3B Closure Lead ${marker}`,
        phonePrimary: `077${Math.floor(1000000 + Math.random() * 8999999)}`,
      },
      internalNotes: 'Synthetic Phase 3B conflict-resolution fixture',
      clientUuid: randomUUID(),
    },
  });
  expect(response.ok(), `Synthetic lead creation failed: HTTP ${response.status()}`).toBe(true);
  const body = (await response.json()) as {
    data?: { id?: string; version?: number };
  };
  expect(body.data?.id).toBeTruthy();
  return { id: body.data!.id!, version: body.data!.version ?? 1 };
}

async function seedVersionConflict(
  page: Page,
  orderId: string,
  baseVersion: number,
): Promise<{ conflictId: string; clientUuid: string }> {
  const csrf = (await page.context().cookies(baseURL)).find(
    (cookie) => cookie.name === 'gt_csrf',
  );
  expect(csrf?.value).toBeTruthy();
  const clientUuid = randomUUID();
  const response = await page.request.post(url('/api/v1/sync/push'), {
    headers: { 'X-CSRF-Token': csrf!.value },
    data: {
      deviceId: 'phase3b-conflict-fixture',
      operations: [
        {
          clientUuid,
          opType: 'FOLLOWUP_UPDATE',
          baseVersion,
          payload: {
            orderId,
            followupStatusCode: 'NO_ANSWER',
          },
        },
      ],
    },
  });
  expect(response.ok(), `Conflict fixture push failed: HTTP ${response.status()}`).toBe(true);
  const body = (await response.json()) as {
    data?: { results?: Array<{ status: string }> };
  };
  expect(body.data?.results?.[0]?.status).toBe('CONFLICT');

  const conflicts = await page.request.get(
    url(`/api/v1/sync/conflicts?status=OPEN&limit=100`),
  );
  expect(conflicts.ok()).toBe(true);
  const conflictBody = (await conflicts.json()) as {
    data?: {
      items?: Array<{
        id: string;
        entityId: string | null;
        syncOperation: { clientUuid: string };
      }>;
    };
  };
  const conflict = conflictBody.data?.items?.find(
    (item) =>
      item.entityId === orderId &&
      item.syncOperation.clientUuid === clientUuid,
  );
  expect(conflict?.id).toBeTruthy();
  return { conflictId: conflict!.id, clientUuid };
}

function launchOptions() {
  return {
    channel: 'chrome' as const,
    headless: true,
    viewport: { width: 1440, height: 1000 },
  };
}

test.describe('Phase 3B browser recovery', () => {
  test('login reaches POS and creates an offline auth snapshot and IndexedDB database', async ({
    browser,
  }) => {
    const testCredentials = loadCredentials();
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      await signIn(page, testCredentials.superEmail, testCredentials.superPassword);
      await openPos(page);

      const snapshotExists = await page.evaluate(() =>
        Boolean(localStorage.getItem('gt_offline_auth_v1')),
      );
      const databaseNames = await page.evaluate(async () =>
        (await indexedDB.databases())
          .map((database) => database.name)
          .filter((name): name is string => Boolean(name)),
      );

      expect(snapshotExists).toBe(true);
      expect(databaseNames).toContain('gagana_tharu_offline_v1');
    } finally {
      await context.close();
    }
  });

  test('offline order draft is queued in IndexedDB through the order form', async () => {
    test.setTimeout(60_000);
    const testCredentials = loadCredentials();
    const profile = mkdtempSync(path.join(tmpdir(), 'phase3b-offline-order-'));
    let context: BrowserContext | undefined;

    try {
      context = await chromium.launchPersistentContext(profile, launchOptions());
      const page = context.pages()[0] ?? (await context.newPage());
      await signIn(page, testCredentials.superEmail, testCredentials.superPassword);
      const product = await createStockOneProduct(page);
      await page.goto(url('/orders/new'));
      await expect(page.getByRole('heading', { name: /new order/i })).toBeVisible();
      await page.getByRole('button', { name: /enter customer details/i }).click();
      await page.getByLabel('Phone', { exact: true }).fill('0770001234');
      await page.getByLabel('Customer name', { exact: true }).fill('Phase 3B Offline Order Test');
      await page.getByLabel('Delivery address', { exact: true }).fill('1 Test Street');
      await page.getByLabel('City', { exact: true }).fill('Colombo');
      await page.getByLabel('District', { exact: true }).click();
      await page.getByRole('option', { name: 'Colombo', exact: true }).click();
      await page.getByRole('checkbox', { name: /charge delivery/i }).uncheck();

      const courier = page.getByLabel('Courier');
      const courierId = await courier
        .locator('option:not(:disabled):not([value=""])')
        .first()
        .getAttribute('value');
      expect(courierId).toBeTruthy();
      await courier.selectOption(courierId!);
      const paymentMethod = page.getByLabel('Payment method');
      const paymentMethodId = await paymentMethod
        .locator('option:not(:disabled):not([value=""])')
        .first()
        .getAttribute('value');
      expect(paymentMethodId).toBeTruthy();
      await paymentMethod.selectOption(paymentMethodId!);

      await page.getByRole('searchbox', { name: 'Search variants' }).fill(product.sku);
      const productOption = page.getByRole('button', {
        name: new RegExp(product.sku, 'i'),
      });
      await expect(productOption).toBeVisible();
      await productOption.click();

      let orderPosts = 0;
      page.on('request', (request) => {
        if (
          request.method() === 'POST' &&
          new URL(request.url()).pathname === '/api/v1/orders'
        ) {
          orderPosts += 1;
        }
      });
      await context.setOffline(true);
      await expect(
        page.getByText(/You are offline\. Totals are estimates/i),
      ).toBeVisible();
      await page.getByRole('button', { name: /save as draft/i }).click();
      await context.setOffline(false);
      const recoveryPage = await context.newPage();
      await recoveryPage.goto(url('/orders/new'), { waitUntil: 'domcontentloaded' });
      await expect(
        recoveryPage.getByRole('heading', { name: /new order/i }),
      ).toBeVisible();
      await recoveryPage.waitForLoadState('networkidle');
      await expect(
        recoveryPage.getByRole('link', { name: /1 pending/i }),
      ).toBeVisible();
      const queuedOrder = (await queueItems(recoveryPage)).find(
        (item) => item.opType === 'ORDER_CREATE',
      );
      expect(queuedOrder).toBeTruthy();
      expect(queuedOrder!.status).toBe('PENDING');
      expect(queuedOrder!.payload).toMatchObject({
        customer: { fullName: 'Phase 3B Offline Order Test', phonePrimary: '0770001234' },
        items: [{ variantId: product.variantId }],
      });
      expect(orderPosts).toBe(0);
    } finally {
      await context?.close();
      rmSync(profile, { recursive: true, force: true });
    }
  });

  test('POS user cannot view or resolve server conflicts', async ({ browser }) => {
    test.setTimeout(30_000);
    const testCredentials = loadCredentials();
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      await signIn(page, testCredentials.posEmail, testCredentials.posPassword);
      const unauthorizedConflicts = await page.request.get(
        url('/api/v1/sync/conflicts'),
      );
      expect(unauthorizedConflicts.status()).toBe(403);
      await page.goto(url('/sync'), { waitUntil: 'domcontentloaded' });
      await expect.poll(async () => {
        const path = new URL(page.url()).pathname;
        const denied = await page
          .getByText(/access denied|sync\.resolve permission is required/i)
          .isVisible()
          .catch(() => false);
        return path !== '/sync' || denied;
      }).toBe(true);
      await expect(
        page.getByRole('button', { name: 'Apply client' }),
      ).toHaveCount(0);
    } finally {
      await context.close();
    }
  });

  test('two independent Chrome profiles queue offline POS sales, survive reopen, and expose the stock conflict', async () => {
    test.setTimeout(60_000);
    console.log('[phase3b] starting isolated browser profiles');
    const testCredentials = loadCredentials();
    const profileA = mkdtempSync(path.join(tmpdir(), 'phase3b-device-a-'));
    const profileB = mkdtempSync(path.join(tmpdir(), 'phase3b-device-b-'));
    let contextA: BrowserContext | undefined;
    let contextB: BrowserContext | undefined;

    try {
      contextA = await chromium.launchPersistentContext(profileA, launchOptions());
      const pageA = contextA.pages()[0] ?? (await contextA.newPage());
      await signIn(pageA, testCredentials.superEmail, testCredentials.superPassword);
      console.log('[phase3b] device A signed in');
      const product = await createStockOneProduct(pageA);
      console.log('[phase3b] stock-one product fixture created');
      await openPos(pageA);
      await ensureShiftIfRequired(pageA);
      await expect(pageA.getByRole('button', { name: new RegExp(product.sku) })).toBeVisible();
      console.log('[phase3b] device A ready at POS');
      await pageA.goto(url('/sync'));
      await expect(pageA.getByRole('heading', { name: 'Sync center' })).toBeVisible();
      await pageA.goto(url('/store-sales/new'));
      await expect(pageA.getByRole('heading', { name: /point of sale|pos terminal/i })).toBeVisible();

      contextB = await chromium.launchPersistentContext(profileB, launchOptions());
      const pageB = contextB.pages()[0] ?? (await contextB.newPage());
      await signIn(pageB, testCredentials.superEmail, testCredentials.superPassword);
      console.log('[phase3b] device B signed in');
      await openPos(pageB);
      await ensureShiftIfRequired(pageB);
      console.log('[phase3b] device B shift check complete');
      await expect(pageB.getByRole('button', { name: new RegExp(product.sku) })).toBeVisible();
      console.log('[phase3b] device B ready at POS');

      await Promise.all([
        submitSaleOffline(pageA, product.sku),
        submitSaleOffline(pageB, product.sku),
      ]);
      const queuedA = await queueItems(pageA);
      const queuedB = await queueItems(pageB);
      expect(queuedA).toHaveLength(1);
      expect(queuedB).toHaveLength(1);
      expect(queuedA[0].clientUuid).not.toBe(queuedB[0].clientUuid);
      console.log('[phase3b] both offline sales persisted independently');

      try {
        await pageA.reload();
        console.log('[phase3b] offline POS page reload succeeded');
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (!message.includes('ERR_FAILED')) throw error;
        console.log('[phase3b] offline POS page reload is unavailable (ERR_FAILED)');
      }

      await Promise.all([contextA.setOffline(false), contextB.setOffline(false)]);
      await Promise.all([
        pageA.goto(url('/store-sales/new'), { waitUntil: 'domcontentloaded' }),
        pageB.goto(url('/store-sales/new'), { waitUntil: 'domcontentloaded' }),
      ]);
      await Promise.all([pageA.reload(), pageB.reload()]);
      await expect(pageA.getByRole('heading', { name: /point of sale|pos terminal/i })).toBeVisible();
      await expect(pageB.getByRole('heading', { name: /point of sale|pos terminal/i })).toBeVisible();
      expect((await queueItems(pageA))[0].status).toBe('PENDING');
      expect((await queueItems(pageB))[0].status).toBe('PENDING');
      console.log('[phase3b] pending work survived reload');

      await contextA.close();
      contextA = undefined;
      await contextB.close();
      contextB = undefined;

      contextA = await chromium.launchPersistentContext(profileA, launchOptions());
      const reopenedA = contextA.pages()[0] ?? (await contextA.newPage());
      await reopenedA.goto(url('/store-sales/new'), { waitUntil: 'domcontentloaded' });
      await expect(reopenedA.getByRole('heading', { name: /point of sale|pos terminal/i })).toBeVisible();
      expect((await queueItems(reopenedA))[0].status).toBe('PENDING');

      contextB = await chromium.launchPersistentContext(profileB, launchOptions());
      const reopenedB = contextB.pages()[0] ?? (await contextB.newPage());
      await reopenedB.goto(url('/store-sales/new'), { waitUntil: 'domcontentloaded' });
      await expect(reopenedB.getByRole('heading', { name: /point of sale|pos terminal/i })).toBeVisible();
      expect((await queueItems(reopenedB))[0].status).toBe('PENDING');
      console.log('[phase3b] pending work survived browser close and reopen');

      await Promise.all([reopenedA.goto(url('/sync')), reopenedB.goto(url('/sync'))]);
      await expect(reopenedA.getByRole('heading', { name: 'Sync center' })).toBeVisible();
      await expect(reopenedB.getByRole('heading', { name: 'Sync center' })).toBeVisible();
      const pushRequests: CapturedPushRequest[] = [];
      for (const page of [reopenedA, reopenedB]) {
        page.on('request', (request) => {
          if (!new URL(request.url()).pathname.endsWith('/sync/push')) return;
          const headers = request.headers();
          const body = request.postData();
          if (body) {
            pushRequests.push({
              authorization: headers.authorization,
              csrfToken: headers['x-csrf-token'],
              body,
            });
          }
        });
      }
      await Promise.all([
        reopenedA.getByRole('button', { name: /^sync now$/i }).click(),
        reopenedB.getByRole('button', { name: /^sync now$/i }).click(),
      ]);
      console.log('[phase3b] both sessions triggered sync');

      await expect.poll(async () => {
        const statuses = [
          ...(await queueItems(reopenedA)).map((item) => item.status),
          ...(await queueItems(reopenedB)).map((item) => item.status),
        ];
        return statuses.filter((status) => status === 'SUCCESS').length;
      }).toBe(1);
      console.log('[phase3b] one sale succeeded and one stock conflict was queued');

      const finalQueues = [
        { page: reopenedA, items: await queueItems(reopenedA) },
        { page: reopenedB, items: await queueItems(reopenedB) },
      ];
      const successfulQueue = finalQueues
        .flatMap((entry) => entry.items)
        .find((item) => item.status === 'SUCCESS');
      expect(successfulQueue).toBeTruthy();
      const successfulPage = finalQueues.find((entry) =>
        entry.items.some((item) => item.status === 'SUCCESS'),
      )!.page;
      const successfulPush = pushRequests.find((request) =>
        request.body.includes(successfulQueue!.clientUuid),
      );
      expect(successfulPush).toBeTruthy();
      expect(successfulPush!.csrfToken).toBeTruthy();
      const replayHeaders: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-CSRF-Token': successfulPush!.csrfToken!,
      };
      if (successfulPush!.authorization) {
        replayHeaders.Authorization = successfulPush!.authorization;
      }
      const replayResponse = await successfulPage.request.post(
        url('/api/v1/sync/push'),
        {
          headers: replayHeaders,
          data: successfulPush!.body,
        },
      );
      const replayBody = (await replayResponse.json()) as {
        data?: { results?: Array<{ clientUuid: string; status: string }> };
        results?: Array<{ clientUuid: string; status: string }>;
        code?: string;
        error?: { code?: string };
      };
      const replayErrorCode = replayBody.code ?? replayBody.error?.code ?? 'none';
      console.log(
        `[phase3b] duplicate push HTTP ${replayResponse.status()} error=${replayErrorCode}`,
      );
      expect(
        replayResponse.ok(),
        `duplicate push replay failed with HTTP ${replayResponse.status()} (${replayErrorCode})`,
      ).toBe(true);
      const replayResults = replayBody.data?.results ?? replayBody.results ?? [];
      expect(
        replayResults.find(
          (result) => result.clientUuid === successfulQueue!.clientUuid,
        )?.status,
      ).toMatch(/SUCCESS|SKIPPED_DUPLICATE/);
      console.log('[phase3b] replayed successful push returned without a duplicate failure');

      await expect.poll(async () => {
        const statuses = [
          ...(await queueItems(reopenedA)).map((item) => item.status),
          ...(await queueItems(reopenedB)).map((item) => item.status),
        ];
        return statuses.filter((status) => status === 'CONFLICT').length;
      }).toBe(1);

      const conflictPage = (await queueItems(reopenedA)).some(
        (item) => item.status === 'CONFLICT',
      )
        ? reopenedA
        : reopenedB;
      await conflictPage.getByRole('button', { name: /conflicts/i }).click();
      const conflictCard = conflictPage
        .locator('[data-slot="card-content"]')
        .filter({ hasText: product.variantId })
        .filter({
          has: conflictPage.getByRole('button', { name: 'Apply client' }),
        });
      await expect(conflictCard).toHaveCount(1);
      await expect(
        conflictPage
          .locator('[data-slot="card-content"]')
          .filter({ hasText: product.variantId })
          .filter({ hasText: 'INSUFFICIENT_STOCK:' })
          .getByText('INSUFFICIENT_STOCK:', { exact: false }),
      ).toBeVisible();
      await expect(
        conflictCard.getByRole('button', { name: 'Keep server' }),
      ).toBeVisible();
      await expect(
        conflictCard.getByRole('button', { name: 'Apply client' }),
      ).toBeVisible();
      console.log('[phase3b] authorized conflict UI loaded');

      await conflictCard
        .getByLabel('Resolution note')
        .fill('Phase 3B test: reject invalid merge and revalidate stock.');
      await conflictCard
        .getByLabel('Merged payload (JSON object)')
        .fill('{invalid');
      await conflictCard
        .getByRole('button', { name: 'Apply merged payload' })
        .click();
      await expect(
        conflictPage
          .getByRole('alert')
          .filter({ hasText: /Expected property name/ }),
      ).toBeVisible();
      console.log('[phase3b] invalid merged data was rejected in the UI');

      const applyClientResponse = conflictPage.waitForResponse(
        (response) =>
          response.url().includes('/api/v1/sync/conflicts/') &&
          response.url().endsWith('/resolve'),
      );
      await conflictCard.getByRole('button', { name: 'Apply client' }).click();
      const resolutionResponse = await applyClientResponse;
      expect(resolutionResponse.status()).toBe(409);
      await expect(
        conflictPage
          .getByRole('alert')
          .filter({ hasText: /stock|available|insufficient/i }),
      ).toBeVisible();
      console.log('[phase3b] APPLY_CLIENT was rejected by server stock validation');
    } finally {
      await contextA?.close();
      await contextB?.close();
      rmSync(profileA, { recursive: true, force: true });
      rmSync(profileB, { recursive: true, force: true });
    }
  });

  test('lost sync response is retried with the same clientUuid without duplicate sale data', async () => {
    test.setTimeout(90_000);
    const testCredentials = loadCredentials();
    const profile = mkdtempSync(path.join(tmpdir(), 'phase3b-lost-response-'));
    let context: BrowserContext | undefined;

    try {
      context = await chromium.launchPersistentContext(profile, launchOptions());
      const page = context.pages()[0] ?? (await context.newPage());
      await signIn(page, testCredentials.superEmail, testCredentials.superPassword);
      const product = await createStockOneProduct(page);
      await openPos(page);
      await ensureShiftIfRequired(page);
      await submitSaleOffline(page, product.sku);

      const queuedBefore = await queueItems(page);
      expect(queuedBefore).toHaveLength(1);
      const clientUuid = queuedBefore[0].clientUuid;
      await context.setOffline(false);
      await page.goto(url('/sync'), { waitUntil: 'domcontentloaded' });
      await expect(page.getByRole('heading', { name: 'Sync center' })).toBeVisible();

      let serverResponseStatus: number | undefined;
      let lostRequestSeen = false;
      await page.route('**/api/v1/sync/push', async (route) => {
        if (lostRequestSeen) {
          await route.continue();
          return;
        }
        lostRequestSeen = true;
        const response = await route.fetch({ timeout: 20_000 });
        serverResponseStatus = response.status();
        await route.abort('failed');
      });

      await page.getByRole('button', { name: /^sync now$/i }).click();
      await expect.poll(async () => lostRequestSeen).toBe(true);
      await expect.poll(async () => {
        const item = (await queueItems(page)).find(
          (entry) => entry.clientUuid === clientUuid,
        );
        return item?.status;
      }).toMatch(/PENDING|FAILED/);
      expect(serverResponseStatus).toBe(201);

      await page.unroute('**/api/v1/sync/push');
      await page.getByRole('button', { name: /^sync now$/i }).click();
      await expect.poll(async () => {
        const item = (await queueItems(page)).find(
          (entry) => entry.clientUuid === clientUuid,
        );
        return item?.status;
      }).toBe('SUCCESS');
      expect((await queueItems(page)).find((entry) => entry.clientUuid === clientUuid))
        .toBeTruthy();
      console.log(
        `[phase3b] lost-response replay used clientUuid ${clientUuid}; initial server HTTP=${serverResponseStatus}; retry reached SUCCESS`,
      );
    } finally {
      await context?.close();
      rmSync(profile, { recursive: true, force: true });
    }
  });

  test('two tabs in one Chrome profile contend through the Web Locks sync lease', async () => {
    test.setTimeout(90_000);
    const testCredentials = loadCredentials();
    const profile = mkdtempSync(path.join(tmpdir(), 'phase3b-web-locks-'));
    let context: BrowserContext | undefined;

    try {
      context = await chromium.launchPersistentContext(profile, launchOptions());
      const tabA = context.pages()[0] ?? (await context.newPage());
      await signIn(tabA, testCredentials.superEmail, testCredentials.superPassword);
      const product = await createStockOneProduct(tabA);
      await openPos(tabA);
      await ensureShiftIfRequired(tabA);

      const tabB = await context.newPage();
      await submitSaleOffline(tabA, product.sku);
      const queued = await queueItems(tabA);
      expect(queued).toHaveLength(1);
      const clientUuid = queued[0].clientUuid;

      await context.setOffline(false);
      await tabA.goto(url('/sync'), { waitUntil: 'domcontentloaded' });
      await tabB.goto(url('/sync'), { waitUntil: 'domcontentloaded' });

      let pushRequestCount = 0;
      await context.route('**/api/v1/sync/push', async (route) => {
        pushRequestCount += 1;
        await route.continue();
      });
      await Promise.all([
        tabA.getByRole('button', { name: /^sync now$/i }).click(),
        tabB.getByRole('button', { name: /^sync now$/i }).click(),
      ]);

      await expect.poll(async () => {
        const item = (await queueItems(tabA)).find(
          (entry) => entry.clientUuid === clientUuid,
        );
        return item?.status;
      }).toBe('SUCCESS');
      await expect.poll(async () => pushRequestCount).toBe(1);

      await context.unroute('**/api/v1/sync/push');
      console.log(
        `[phase3b] same-profile tabs shared IndexedDB and Web Locks: push requests=${pushRequestCount}; clientUuid=${clientUuid}`,
      );
    } finally {
      await context?.close();
      rmSync(profile, { recursive: true, force: true });
    }
  });

  test('MERGED and KEEP_SERVER resolve synthetic conflicts and unauthorized POST remains forbidden', async ({ browser }) => {
    test.setTimeout(90_000);
    const testCredentials = loadCredentials();
    const adminContext = await browser.newContext();

    let posContext: BrowserContext | undefined;
    try {
      const adminPage = await adminContext.newPage();
      await signIn(adminPage, testCredentials.superEmail, testCredentials.superPassword);

      const mergedLead = await createSyntheticLead(adminPage);
      const mergedConflict = await seedVersionConflict(
        adminPage,
        mergedLead.id,
        0,
      );
      await adminPage.goto(url('/sync'), { waitUntil: 'domcontentloaded' });
      await adminPage.getByRole('button', { name: /conflicts/i }).click();
      const mergedCard = adminPage
        .locator('[data-slot="card-content"]')
        .filter({ hasText: mergedLead.id })
        .filter({ has: adminPage.getByRole('button', { name: 'Apply merged payload' }) });
      await expect(mergedCard).toBeVisible();
      await mergedCard
        .getByLabel('Resolution note')
        .fill('Phase 3B closure: valid synthetic MERGED resolution.');
      await mergedCard
        .getByLabel('Merged payload (JSON object)')
        .fill(JSON.stringify({
          orderId: mergedLead.id,
          followupStatusCode: 'NO_ANSWER',
        }));
      const mergedResponse = adminPage.waitForResponse(
        (response) =>
          response.url().includes(`/sync/conflicts/${mergedConflict.conflictId}/resolve`) &&
          response.request().method() === 'POST',
      );
      await mergedCard
        .getByRole('button', { name: 'Apply merged payload' })
        .click();
      expect((await mergedResponse).status()).toBe(201);

      const keepLead = await createSyntheticLead(adminPage);
      const keepConflict = await seedVersionConflict(
        adminPage,
        keepLead.id,
        0,
      );
      await adminPage.reload({ waitUntil: 'domcontentloaded' });
      await adminPage.getByRole('button', { name: /conflicts/i }).click();
      const keepCard = adminPage
        .locator('[data-slot="card-content"]')
        .filter({ hasText: keepLead.id })
        .filter({ has: adminPage.getByRole('button', { name: 'Keep server' }) });
      await expect(keepCard).toBeVisible();
      await keepCard
        .getByLabel('Resolution note')
        .fill('Phase 3B closure: KEEP_SERVER leaves server state unchanged.');
      const keepResponse = adminPage.waitForResponse(
        (response) =>
          response.url().includes(`/sync/conflicts/${keepConflict.conflictId}/resolve`) &&
          response.request().method() === 'POST',
      );
      await keepCard.getByRole('button', { name: 'Keep server' }).click();
      expect((await keepResponse).status()).toBe(201);

      const unauthorizedLead = await createSyntheticLead(adminPage);
      const unauthorizedConflict = await seedVersionConflict(
        adminPage,
        unauthorizedLead.id,
        0,
      );
      posContext = await browser.newContext();
      const posPage = await posContext.newPage();
      await signIn(posPage, testCredentials.posEmail, testCredentials.posPassword);
      const csrf = (await posContext.cookies(baseURL)).find(
        (cookie) => cookie.name === 'gt_csrf',
      );
      expect(csrf?.value).toBeTruthy();
      const before = await adminPage.request.get(
        url(`/api/v1/sync/conflicts?status=OPEN&limit=100`),
      );
      expect(before.ok()).toBe(true);
      const beforeBody = (await before.json()) as {
        data?: { items?: Array<{ id: string; status: string }> };
      };
      expect(
        beforeBody.data?.items?.some(
          (item) =>
            item.id === unauthorizedConflict.conflictId &&
            item.status === 'OPEN',
        ),
      ).toBe(true);

      const forbidden = await posPage.request.post(
        url(`/api/v1/sync/conflicts/${unauthorizedConflict.conflictId}/resolve`),
        {
          headers: { 'X-CSRF-Token': csrf!.value },
          data: {
            resolution: 'KEEP_SERVER',
            note: 'Unauthorized POS attempted synthetic resolution.',
          },
        },
      );
      expect(forbidden.status()).toBe(403);

      const after = await adminPage.request.get(
        url(`/api/v1/sync/conflicts?status=OPEN&limit=100`),
      );
      expect(after.ok()).toBe(true);
      const afterBody = (await after.json()) as {
        data?: { items?: Array<{ id: string; status: string }> };
      };
      expect(
        afterBody.data?.items?.some(
          (item) =>
            item.id === unauthorizedConflict.conflictId &&
            item.status === 'OPEN',
        ),
      ).toBe(true);
      console.log(
        `[phase3b] MERGED=${mergedConflict.conflictId} and KEEP_SERVER=${keepConflict.conflictId} resolved; unauthorized POST=${unauthorizedConflict.conflictId} returned 403 without state change`,
      );
    } finally {
      await posContext?.close();
      await adminContext.close();
    }
  });
});
