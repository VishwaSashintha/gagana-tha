import { expect, test, type Page } from '@playwright/test';

const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? 'http://localhost:3000';

const runId = process.env.E2E_DEMO_RUN_ID ?? Date.now().toString().slice(-7);
const demoCustomer = `Kasun Perera ${runId}`;
const demoPhone = `077${runId}`;
const demoSku = `GT-DEMO-${runId}`;
const demoProduct = `Ceylon Cinnamon Gift Box ${runId}`;

const pageErrors: string[] = [];
const failedResponses: string[] = [];
const serverErrors: string[] = [];
const expectedAuth401s: string[] = [];

async function queuedItemStatuses(page: Page, opType: string, label: string) {
  try {
    return await page.evaluate(async ({ expectedOpType, expectedLabel }) => {
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('gagana_tharu_offline_v1');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      if (!database.objectStoreNames.contains('syncQueue')) return [];
      const records = await new Promise<Array<{ opType: string; label?: string; payload: Record<string, unknown>; status: string }>>((resolve, reject) => {
        const request = database.transaction('syncQueue', 'readonly').objectStore('syncQueue').getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      database.close();
      return records
        .filter((record) => record.opType === expectedOpType && (record.label === expectedLabel || record.payload.fullName === expectedLabel || record.payload.customerName === expectedLabel))
        .map((record) => record.status);
    }, { expectedOpType: opType, expectedLabel: label });
  } catch (error) {
    if (error instanceof Error && /execution context was destroyed|most likely because of a navigation/i.test(error.message)) {
      return [];
    }
    throw error;
  }
}

async function openAuthenticatedApp(page: Page) {
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    if (message.text().includes('401 (Unauthorized)') && expectedAuth401s.length > 0) return;
    if (/net::ERR_(INTERNET_DISCONNECTED|NETWORK_CHANGED)/.test(message.text())) return;
    pageErrors.push(`console: ${message.text()} (${message.location().url})`);
  });
  page.on('response', (response) => {
    const url = response.url();
    if (!url.startsWith(baseURL)) return;
    if (response.status() === 401 && response.request().method() === 'GET' && new URL(url).pathname === '/api/v1/auth/me') {
      expectedAuth401s.push(url);
      return;
    }
    if (response.status() >= 500) serverErrors.push(`${response.status()} ${url}`);
    if (response.status() >= 400) failedResponses.push(`${response.status()} ${url}`);
  });

  await page.goto('/');
  await expect(page).not.toHaveURL(/\/login/);
  if (new URL(page.url()).pathname === '/profile') {
    throw new Error('The protected System Administrator must not require a client-side password change.');
  }
  await expect(page.getByRole('main').first()).toBeVisible();
  const session = await page.evaluate(async () => {
    const response = await fetch('/api/v1/auth/me');
    const envelope = await response.json() as { data?: { user?: { id?: string } } };
    return { ok: response.ok, userId: envelope.data?.user?.id };
  });
  expect(session.ok).toBe(true);
  expect(session.userId).toBeTruthy();
}

test.setTimeout(180_000);

test('order customer picker searches newly created customers by name', async ({ page }) => {
  await openAuthenticatedApp(page);

  const customerName = `Lookup customer ${runId}`;
  const phone = `078${runId}`;
  await page.goto('/customers/new');
  await page.locator('#customer-name').fill(customerName);
  const phoneInput = page.locator('#customer-phone-primary');
  await phoneInput.fill(phone);
  await phoneInput.blur();
  const createCustomerButton = page.getByRole('button', { name: 'Create customer' });
  await expect(createCustomerButton).toBeEnabled();
  await createCustomerButton.click();
  await expect(page).toHaveURL(/\/customers\/[0-9a-f-]{36}$/i);

  await page.goto('/orders/new');
  await expect(page.getByRole('heading', { name: 'New Order' })).toBeVisible({ timeout: 15_000 });
  await page.locator('button[role="combobox"]').first().click();
  await page.getByPlaceholder('Type name or phone (min 2 chars)...').fill(customerName);
  const customerOption = page.getByRole('button', { name: new RegExp(customerName) });
  await expect(customerOption).toBeVisible({ timeout: 15_000 });
  await customerOption.click();
  await expect(page.locator('button[role="combobox"]').first()).toContainText(customerName);
});

test('dashboard, navigation, global search, and date presets', async ({ page }) => {
  await openAuthenticatedApp(page);
  const nav = page.locator('nav[aria-label="Primary Navigation"]');
  await expect(nav).toBeVisible();

  for (let pass = 0; pass < 6; pass += 1) {
    const collapsed = nav.locator('button[aria-expanded="false"]');
    if (await collapsed.count() === 0) break;
    await collapsed.first().click();
  }

  const hrefs = await nav.locator('a[href^="/"]').evaluateAll((anchors) => [
    ...new Set(anchors.map((anchor) => (anchor as HTMLAnchorElement).getAttribute('href')).filter((href): href is string => Boolean(href))),
  ]);
  expect(hrefs.length).toBeGreaterThan(0);

  for (const href of hrefs) {
    const link = nav.locator(`a[href="${href}"]`).first();
    if (!await link.isVisible().catch(() => false)) {
      for (let pass = 0; pass < 6; pass += 1) {
        const collapsed = nav.locator('button[aria-expanded="false"]');
        if (await collapsed.count() === 0) break;
        await collapsed.first().click();
      }
    }
    await link.click({ timeout: 10_000 });
    await expect(page.getByRole('main').first()).toBeVisible();
    await expect(page).not.toHaveURL(/\/404(?:\?|$)/);
    await expect(page.locator('h1').first()).toBeVisible();
  }

  const homeLink = nav.locator('a[href="/"]').first();
  await homeLink.click();
  const quickActionLinks = page.locator('section[aria-labelledby="dashboard-quick-actions"] a[href]');
  for (const href of await quickActionLinks.evaluateAll((anchors) => anchors.map((anchor) => (anchor as HTMLAnchorElement).getAttribute('href')).filter((href): href is string => Boolean(href)))) {
    await homeLink.click();
    await page.locator(`section[aria-labelledby="dashboard-quick-actions"] a[href="${href}"]`).click();
    await expect(page.getByRole('main').first()).toBeVisible();
  }

  await homeLink.click();
  await expect(page.getByText('Ctrl K', { exact: true })).toBeVisible();
  await page.keyboard.press('Control+k');
  const globalSearch = page.getByRole('textbox', { name: 'Global search query' });
  await expect(globalSearch).toBeVisible();
  await globalSearch.fill('Kasun');
  await page.keyboard.press('Escape');

  const dateRangeTrigger = page.locator('button:has(svg.lucide-calendar)');
  for (const preset of ['Today', 'Yesterday', 'This week', 'This month', 'Last month', 'This year']) {
    await dateRangeTrigger.click();
    await page.getByRole('dialog').getByRole('button', { name: preset, exact: true }).click();
    await expect(dateRangeTrigger).toContainText(preset);
  }
});

test('create product and customer, detect duplicates, and complete courier order lifecycle', async ({ page }) => {
  await openAuthenticatedApp(page);

  await page.goto('/products/new');
  await page.waitForLoadState('domcontentloaded');
  if (!await page.locator('#product-name').isVisible().catch(() => false)) {
    await page.reload();
  }
  await page.locator('#product-name').fill(demoProduct);
  await page.locator('#product-base-sku').fill(demoSku);
  await page.getByRole('button', { name: 'Add single variant' }).click();
  const variantRow = page.getByText('Default variant', { exact: true }).locator('xpath=../..');
  const variantNumbers = variantRow.locator('input[type="number"]');
  await expect(variantNumbers).toHaveCount(4);
  await variantNumbers.nth(0).fill('1200');
  await variantNumbers.nth(1).fill('2500');
  await variantNumbers.nth(3).fill('50');
  await page.getByRole('button', { name: 'Save product' }).click();
  await expect(page).toHaveURL(/\/products\/[^/]+$/);
  await page.getByRole('button', { name: 'Generate' }).click();
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toBeVisible();
  await expect.poll(() => page.locator('input[disabled]').evaluateAll((inputs) => (
    inputs.some((input) => /^GT\d{8}$/.test((input as HTMLInputElement).value))
  ))).toBe(true);

  const adjustmentReason = `Audit stock correction ${runId}`;
  await page.goto('/inventory/adjustments');
  await page.getByRole('button', { name: 'New adjustment' }).click();
  const adjustmentDialog = page.getByRole('dialog');
  await adjustmentDialog.getByRole('searchbox', { name: 'Search variants' }).fill(demoSku);
  await adjustmentDialog.getByRole('button', { name: new RegExp(demoProduct) }).click();
  await adjustmentDialog.locator('select').selectOption('MANUAL_ADJUSTMENT');
  await adjustmentDialog.locator('input[type="number"]').fill('2');
  await adjustmentDialog.locator('input').last().fill(adjustmentReason);
  await adjustmentDialog.getByRole('button', { name: 'Submit adjustment' }).click();
  const adjustmentRow = page.locator('tr').filter({ hasText: adjustmentReason });
  await expect(adjustmentRow).toBeVisible();
  const approveAdjustment = adjustmentRow.getByRole('button', { name: 'Approve' });
  if (await approveAdjustment.count()) await approveAdjustment.click();
  await expect(adjustmentRow).toContainText(/APPROVED|NOT_REQUIRED/);

  await page.goto('/inventory/movements');
  await page.getByRole('searchbox', { name: 'Search variants' }).fill(demoSku);
  await page.getByRole('button', { name: new RegExp(demoProduct) }).click();
  await expect(page.getByRole('main').first()).toContainText('MANUAL_ADJUSTMENT');
  await expect(page.getByRole('main').first()).toContainText(adjustmentReason);

  await page.goto('/customers/new');
  await expect(page.locator('#customer-name')).toBeVisible({ timeout: 15_000 });
  await page.locator('#customer-name').fill(demoCustomer);
  await page.locator('#customer-phone-primary').fill(demoPhone);
  const customerNote = `First-time customer order audit ${runId}`;
  await page.locator('#customer-notes').fill(customerNote);
  await page.getByLabel('Add first address').check();
  await page.locator('#address-line').fill('No. 45, Kandy Road, Biyagama');
  await page.locator('#address-city').fill('Biyagama');
  await page.locator('#address-district').click();
  await page.getByRole('option', { name: 'Gampaha' }).click();
  await page.getByRole('button', { name: 'Create customer' }).click();
  await expect(page).toHaveURL(/\/customers\/[0-9a-f-]{36}$/i);
  const customerId = new URL(page.url()).pathname.split('/').pop();
  expect(customerId).toBeTruthy();
  await expect(page.getByRole('main').first()).toContainText(customerNote);
  const customerFlagNote = `Confirm delivery instructions ${runId}`;
  await page.getByRole('textbox', { name: 'Note (optional)' }).fill(customerFlagNote);
  await page.getByRole('button', { name: 'Add flag' }).click();
  await expect(page.getByRole('main').first()).toContainText(customerFlagNote);
  const customerTabs = page.getByRole('tab');
  await expect(customerTabs).toHaveCount(5);
  for (let index = 0; index < await customerTabs.count(); index += 1) {
    const tab = customerTabs.nth(index);
    await tab.click();
    await expect(tab).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tabpanel')).toBeVisible();
  }
  await page.getByRole('tab').first().click();

  await page.goto('/customers/new');
  await page.locator('#customer-name').fill(`${demoCustomer} Duplicate`);
  await page.locator('#customer-phone-primary').fill(demoPhone);
  await page.locator('#customer-phone-primary').blur();
  await expect(page.getByRole('dialog')).toContainText('Matching customers found');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();

  const businessDate = await page.evaluate(() => {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Colombo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    const part = (type: string) => parts.find((value) => value.type === type)?.value ?? '';
    return `${part('year')}-${part('month')}-${part('day')}`;
  });
  const profitLossBefore = await page.evaluate(async (date) => {
    const response = await fetch(`/api/v1/reports/profit_loss?from=${date}&to=${date}`);
    const envelope = await response.json() as { data?: { rows?: Array<{ line: string; amount: string }> } };
    return { status: response.status, rows: envelope.data?.rows ?? [] };
  }, businessDate);
  expect(profitLossBefore.status).toBe(200);

  const courierList = await page.evaluate(async () => {
    const response = await fetch('/api/v1/couriers?includeInactive=true');
    return { status: response.status, body: await response.json() as { data?: unknown } };
  });
  expect(courierList.status).toBe(200);
  const courierBody = courierList.body.data as { items?: Array<{ id: string; name: string; isActive?: boolean }> } | Array<{ id: string; name: string; isActive?: boolean }>;
  const couriers = Array.isArray(courierBody) ? courierBody : courierBody.items ?? [];
  const mockCourier = couriers.find((courier) => courier.name === 'Mock Courier');
  expect(mockCourier).toBeTruthy();
  const mockSetup = await page.evaluate(async (courierId) => {
    const token = decodeURIComponent(document.cookie.split('; ').find((part) => part.startsWith('gt_csrf='))?.split('=').slice(1).join('=') ?? '');
    const headers = { 'Content-Type': 'application/json', 'X-CSRF-Token': token };
    const credentials = await fetch(`/api/v1/couriers/${courierId}/credentials`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ credentials: {} }),
    });
    const connection = await fetch(`/api/v1/couriers/${courierId}/test-connection`, {
      method: 'POST',
      headers,
      body: '{}',
    });
    const connectionBody = await connection.json() as { data?: { ok?: boolean }; ok?: boolean };
    const activation = await fetch(`/api/v1/couriers/${courierId}/activate`, {
      method: 'POST',
      headers,
      body: '{}',
    });
    return {
      credentials: credentials.status,
      connection: connection.status,
      connected: connectionBody.data?.ok ?? connectionBody.ok ?? false,
      activation: activation.status,
    };
  }, mockCourier!.id);
  expect([200, 201, 204]).toContain(mockSetup.credentials);
  expect([200, 201, 204]).toContain(mockSetup.connection);
  expect(mockSetup.connected).toBe(true);
  expect([200, 201, 204, 409]).toContain(mockSetup.activation);

  await page.goto('/orders/new');
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await page.waitForTimeout(500);
    if (await page.getByText('Customer', { exact: true }).first().isVisible().catch(() => false)) break;
    await page.reload();
  }
  await expect(page.getByText('Customer', { exact: true }).first()).toBeVisible({ timeout: 20_000 });
  await page.locator('button[role="combobox"]').first().click();
  await page.getByPlaceholder('Type name or phone (min 2 chars)...').fill(demoCustomer);
  await page.getByRole('button', { name: new RegExp(demoCustomer) }).click();
  await page.getByRole('searchbox', { name: 'Search variants' }).fill(demoSku);
  const orderVariantSearch = await page.evaluate(async (sku) => {
    const response = await fetch(`/api/v1/variants?q=${encodeURIComponent(sku)}`);
    const envelope = await response.json() as { data?: Array<{ sku: string; productName: string }> };
    return { status: response.status, items: envelope.data ?? [] };
  }, demoSku);
  expect(orderVariantSearch.status).toBe(200);
  expect(orderVariantSearch.items.some((item) => item.productName === demoProduct), JSON.stringify(orderVariantSearch.items)).toBe(true);
  await page.getByRole('button', { name: new RegExp(demoProduct) }).click();
  const courierSelect = page.locator('select').filter({ has: page.locator('option', { hasText: 'Mock Courier' }) });
  await courierSelect.selectOption({ label: 'Mock Courier' });
  const codValue = await page.locator('#order-payment-method option').evaluateAll((options) => (
    options.find((option) => /COD|cash on delivery/i.test(option.textContent ?? '')) as HTMLOptionElement | undefined
  )?.value);
  expect(codValue).toBeTruthy();
  await page.locator('#order-payment-method').selectOption(codValue!);
  const orderSummary = page.getByRole('complementary').filter({ hasText: 'Order summary' });
  await expect(orderSummary).toContainText('Delivery Charge');
  await expect(orderSummary).toContainText('Rs. 450.00');
  await page.getByRole('button', { name: /Submit for Verification/i }).click();
  await expect(page).toHaveURL(/\/orders\/[0-9a-f-]{36}$/i);
  const orderId = new URL(page.url()).pathname.split('/').pop();
  if (!orderId) throw new Error('Submitted order route did not contain an order ID');
  const orderRecord = await page.evaluate(async (id) => {
    const response = await fetch(`/api/v1/orders/${encodeURIComponent(id)}`);
    const envelope = await response.json() as { data?: { orderNumber?: string } };
    return { status: response.status, orderNumber: envelope.data?.orderNumber };
  }, orderId);
  expect(orderRecord.status).toBe(200);
  expect(orderRecord.orderNumber).toBeTruthy();
  await page.getByRole('tab', { name: /verification/i }).click();
  await page.getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByText(/VERIFIED|Verified/).first()).toBeVisible();
  await page.getByRole('button', { name: /Confirmed/ }).click();
  await page.getByRole('tab', { name: /shipment/i }).click();
  const bookingRequestPromise = page.waitForRequest(
    (request) => request.url().includes('/shipments/book'),
    { timeout: 15_000 },
  );
  await page.getByRole('button', { name: 'Book courier' }).click();
  const bookingRequest = await bookingRequestPromise;
  const bookingResponse = await bookingRequest.response();
  if (!bookingResponse) throw new Error('Courier booking request did not receive a response');
  expect(
    bookingResponse.ok(),
    `Courier booking failed with HTTP ${bookingResponse.status()}: ${await bookingResponse.text()}`,
  ).toBe(true);
  await expect(page.getByText(/booking queued/i)).toBeVisible();
  await expect(page.getByText(/MOCK-\d{8}/).last()).toBeVisible({ timeout: 60_000 });
  const labelDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: /Print label/i }).click();
  expect((await labelDownload).suggestedFilename()).toMatch(/\.pdf$/i);
  const trackingSyncResponse = page.waitForResponse(
    (response) => response.url().includes('/sync-tracking') && response.request().method() === 'POST',
  );
  await page.getByRole('button', { name: /Sync tracking/i }).click();
  const trackingSync = await trackingSyncResponse;
  expect(trackingSync.ok(), `Tracking sync failed with HTTP ${trackingSync.status()}`).toBe(true);
  const trackingResult = await trackingSync.json() as { data?: { currentStatus?: string } };
  expect(trackingResult.data?.currentStatus).toBe('DELIVERED');

  await page.goto('/accounts/cod');
  await page.locator('#cod-search').fill(demoCustomer);
  const codRow = page.locator('tr').filter({ hasText: demoCustomer });
  await expect(codRow).toBeVisible({ timeout: 30_000 });
  await codRow.locator('input[type="checkbox"]').check();
  await page.getByRole('button', { name: 'Reconcile selected (1)' }).click();
  const settlementDialog = page.getByRole('dialog', { name: 'Reconcile courier settlement' });
  await expect(settlementDialog).toBeVisible();
  await settlementDialog.locator('#settlement-ref').fill(`E2E-COD-${runId}`);
  await settlementDialog.locator('#settlement-date').fill(businessDate);
  await settlementDialog.getByRole('button', { name: 'Commit settlement' }).click();
  await expect(settlementDialog).toBeHidden();
  await expect(codRow).toContainText('DISCREPANCY');

  await page.goto(`/returns/new?orderId=${encodeURIComponent(orderId)}`);
  const returnItemRow = page.locator('tbody tr').filter({ hasText: demoProduct }).first();
  const returnQuantity = returnItemRow.locator('input[type="number"]');
  await expect(returnQuantity).toBeVisible();
  await returnQuantity.fill('1');
  const reasonSelect = page.locator('#return-reason-new');
  await expect.poll(() => reasonSelect.locator('option').count()).toBeGreaterThan(1);
  await reasonSelect.selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Record return' }).click();
  await expect(page).toHaveURL(/\/returns\/[0-9a-f-]{36}$/i);
  const inspectedItemRow = page.locator('tbody tr').filter({ hasText: demoProduct }).first();
  await inspectedItemRow.locator('select').selectOption('RESELLABLE');
  await inspectedItemRow.locator('input[type="number"]').fill('1');
  await page.getByRole('button', { name: 'Complete inspection' }).click();
  await expect(page.getByRole('main').first()).toContainText('INSPECTED');
  const stockCheck = await page.evaluate(async (sku) => {
    const response = await fetch(`/api/v1/inventory/stock?q=${encodeURIComponent(sku)}&page=1&limit=20`);
    const envelope = await response.json() as { data?: { items?: Array<{ sku: string; currentStock: number }> } };
    return { status: response.status, items: envelope.data?.items ?? [] };
  }, demoSku);
  expect(stockCheck.status).toBe(200);
  expect(stockCheck.items.some((row) => row.sku === demoSku && Number(row.currentStock) === 52)).toBe(true);

  const profitLossAfter = await page.evaluate(async (date) => {
    const response = await fetch(`/api/v1/reports/profit_loss?from=${date}&to=${date}`);
    const envelope = await response.json() as { data?: { rows?: Array<{ line: string; amount: string }> } };
    return { status: response.status, rows: envelope.data?.rows ?? [] };
  }, businessDate);
  expect(profitLossAfter.status).toBe(200);
  const reportAmount = (rows: Array<{ line: string; amount: string }>, line: string) => {
    const amount = rows.find((row) => row.line === line)?.amount;
    if (!amount) throw new Error(`Profit & Loss report is missing the "${line}" row`);
    const numeric = amount.match(/-?[\d,]+(?:\.\d{2})?/);
    if (!numeric) throw new Error(`Profit & Loss amount for "${line}" is invalid: ${amount}`);
    return Number(numeric[0].replaceAll(',', ''));
  };
  expect(reportAmount(profitLossAfter.rows, 'Delivery Income') - reportAmount(profitLossBefore.rows, 'Delivery Income')).toBe(450);
  expect(reportAmount(profitLossAfter.rows, 'Less: Courier Costs') - reportAmount(profitLossBefore.rows, 'Less: Courier Costs')).toBe(-450);
  expect(reportAmount(profitLossAfter.rows, 'Delivery Margin') - reportAmount(profitLossBefore.rows, 'Delivery Margin')).toBe(0);

  const transferReference = `GT-E2E-${runId}`;
  await page.goto('/orders/new');
  if (!await page.getByRole('button', { name: 'Search customer by phone or name...' }).isVisible().catch(() => false)) {
    await page.reload();
  }
  await page.locator('button[role="combobox"]').first().click();
  await page.getByPlaceholder('Type name or phone (min 2 chars)...').fill(demoCustomer);
  await page.getByRole('button', { name: new RegExp(demoCustomer) }).click();
  await page.getByRole('searchbox', { name: 'Search variants' }).fill(demoSku);
  await page.getByRole('button', { name: new RegExp(demoProduct) }).click();
  await page.locator('select').filter({ has: page.locator('option', { hasText: 'Mock Courier' }) }).selectOption({ label: 'Mock Courier' });
  await page.locator('#order-payment-method').selectOption({ label: 'Bank Transfer' });
  await page.getByRole('button', { name: /Submit for Verification/i }).click();
  await expect(page).toHaveURL(/\/orders\/[^/]+$/);
  await page.getByRole('tab', { name: /verification/i }).click();
  await page.getByRole('button', { name: 'Approve' }).click();
  await page.getByRole('button', { name: /Confirmed/ }).click();
  await page.getByRole('button', { name: /Record payment/ }).click();
  const paymentDialog = page.getByRole('dialog');
  await paymentDialog.locator('select').selectOption({ label: 'Bank Transfer' });
  await paymentDialog.locator('input[type="number"]').fill('1000');
  await paymentDialog.locator('input').nth(1).fill(transferReference);
  await paymentDialog.locator('input[type="date"]').fill(businessDate);
  await paymentDialog.getByRole('button', { name: /Record payment/ }).click();
  await expect(paymentDialog).toBeHidden();

  await page.goto('/accounts/payments');
  await page.locator('#payment-search').fill(transferReference);
  const transferRow = page.locator('tr').filter({ hasText: transferReference });
  await expect(transferRow).toBeVisible();
  await expect(transferRow).toContainText('AWAITING_CONFIRMATION');
  await transferRow.getByRole('button', { name: 'Review' }).click();
  const paymentReviewDialog = page.getByRole('dialog', { name: 'Payment details' });
  await expect(paymentReviewDialog.getByRole('button', { name: 'Confirm transfer' })).toBeEnabled();
  await paymentReviewDialog.getByRole('button', { name: 'Confirm transfer' }).click();
  await expect(page.getByText('Bank transfer confirmed.')).toBeVisible();
  await page.getByRole('button', { name: 'All payments' }).click();
  await expect(transferRow).toContainText('CONFIRMED');

  expect(failedResponses, `Unexpected failed requests:\n${failedResponses.join('\n')}`).toEqual([]);
  expect(serverErrors, `Unexpected server errors:\n${serverErrors.join('\n')}`).toEqual([]);
  expect(pageErrors, `Unexpected browser errors:\n${pageErrors.join('\n')}`).toEqual([]);
});

test('offline customer and draft order sync without duplicates', async ({ page, context }) => {
  await openAuthenticatedApp(page);
  const offlineCustomer = `Offline customer ${runId}`;
  const offlinePhone = `078${runId}`;

  await page.goto('/customers/new');
  await page.waitForLoadState('domcontentloaded');
  await page.locator('#customer-name').fill(offlineCustomer);
  await page.locator('#customer-phone-primary').fill(offlinePhone);
  await context.setOffline(true);
  await page.waitForFunction(() => !navigator.onLine);
  await page.getByRole('button', { name: 'Create customer' }).click();
  await context.setOffline(false);
  await page.goto('/sync');

  const customerCount = async () => page.evaluate(async (query) => {
    const response = await fetch(`/api/v1/customers?q=${encodeURIComponent(query)}&page=1&limit=20`);
    const envelope = await response.json() as { data?: { items?: Array<{ fullName: string }> } };
    return response.ok ? (envelope.data?.items ?? []).filter((item) => item.fullName === query).length : -1;
  }, offlineCustomer);
  await expect.poll(customerCount, { timeout: 30_000 }).toBe(1);
  await expect.poll(() => queuedItemStatuses(page, 'CUSTOMER_CREATE', offlineCustomer), { timeout: 30_000 }).toEqual(['SUCCESS']);

  await page.goto('/orders/new');
  await expect(page.getByRole('heading', { name: 'New Order' })).toBeVisible({ timeout: 20_000 });
  await page.waitForLoadState('domcontentloaded');
  if (!await page.getByRole('button', { name: 'Search customer by phone or name...' }).isVisible().catch(() => false)) {
    await page.reload();
  }
  await page.locator('button[role="combobox"]').first().click();
  await page.getByPlaceholder('Type name or phone (min 2 chars)...').fill(offlineCustomer);
  await page.getByRole('button', { name: new RegExp(offlineCustomer) }).click();
  await page.getByRole('searchbox', { name: 'Search variants' }).fill(demoSku);
  await page.getByRole('button', { name: new RegExp(demoProduct) }).click();
  await context.setOffline(true);
  await page.waitForFunction(() => !navigator.onLine);
  await page.getByRole('button', { name: /Save draft/i }).click();
  await context.setOffline(false);
  await page.goto('/sync');

  const orderCount = async () => page.evaluate(async (query) => {
    const response = await fetch(`/api/v1/orders?q=${encodeURIComponent(query)}&page=1&limit=100`);
    const envelope = await response.json() as { data?: { items?: Array<{ customerName?: string }> } };
    return response.ok ? (envelope.data?.items ?? []).filter((item) => item.customerName === query).length : -1;
  }, offlineCustomer);
  await expect.poll(orderCount, { timeout: 30_000 }).toBe(1);
  await expect.poll(() => queuedItemStatuses(page, 'ORDER_CREATE', offlineCustomer), { timeout: 30_000 }).toEqual(['SUCCESS']);

  expect(failedResponses, `Unexpected failed requests:\n${failedResponses.join('\n')}`).toEqual([]);
  expect(serverErrors, `Unexpected server errors:\n${serverErrors.join('\n')}`).toEqual([]);
  expect(pageErrors, `Unexpected browser errors:\n${pageErrors.join('\n')}`).toEqual([]);
});

test('POS shift, cash sale, receipt, and offline sale queue', async ({ page, context }) => {
  await openAuthenticatedApp(page);
  await page.goto('/store-sales/new');
  await expect(page.getByRole('heading', { name: 'Point of sale' })).toBeVisible();

  if (await page.getByRole('dialog', { name: 'Open POS shift' }).isVisible().catch(() => false)) {
    const openShiftDialog = page.getByRole('dialog', { name: 'Open POS shift' });
    await openShiftDialog.locator('#opening-balance').fill('5000');
    await openShiftDialog.getByRole('button', { name: 'Open shift', exact: true }).click();
  } else if (await page.getByRole('button', { name: 'Open shift', exact: true }).isVisible().catch(() => false)) {
    await page.getByRole('button', { name: 'Open shift', exact: true }).click();
    const openShiftDialog = page.getByRole('dialog', { name: 'Open POS shift' });
    await openShiftDialog.locator('#opening-balance').fill('5000');
    await openShiftDialog.getByRole('button', { name: 'Open shift', exact: true }).click();
  }

  await page.getByRole('searchbox', { name: 'Search variants' }).fill(demoSku);
  const posVariantSearch = await page.evaluate(async (sku) => {
    const response = await fetch(`/api/v1/variants?q=${encodeURIComponent(sku)}`);
    const envelope = await response.json() as { data?: Array<{ sku: string; productName: string; availableStock: number }> };
    return { status: response.status, items: envelope.data ?? [] };
  }, demoSku);
  expect(posVariantSearch.status).toBe(200);
  expect(posVariantSearch.items.some((item) => item.productName === demoProduct), JSON.stringify(posVariantSearch.items)).toBe(true);
  const posVariant = page.getByRole('button', { name: new RegExp(demoProduct) });
  await expect(posVariant).toBeVisible({ timeout: 15_000 });
  await posVariant.click();
  await expect(page.getByText(new RegExp(`${demoSku} · Available`)).last()).toBeVisible();
  await page.locator('#order-discount').fill('100');
  await page.getByLabel('Payment amount').fill('2400');
  await page.getByRole('button', { name: /Pay & print/ }).click();
  await expect(page.getByRole('dialog')).toContainText('Sale recorded');
  await expect(page.getByRole('button', { name: 'Thermal receipt' })).toBeEnabled();
  await page.getByRole('button', { name: 'A4 receipt' }).click();

  await page.getByRole('button', { name: 'New sale' }).click();
  await page.getByRole('searchbox', { name: 'Search variants' }).fill(demoSku);
  await page.getByRole('button', { name: new RegExp(demoProduct) }).click();
  await page.getByLabel('Payment amount').fill('2500');
  await context.setOffline(true);
  await expect(page.getByText(/Offline sale — will sync automatically/)).toBeVisible();
  await page.getByRole('button', { name: /Pay & print/ }).click();
  await expect(page.getByRole('dialog')).toContainText('Sale queued for sync');
  await context.setOffline(false);
  await expect(page.getByText(/sale recorded/i)).toBeVisible({ timeout: 30_000 });

  await page.goto('/store-sales/shifts');
  const openShiftRow = page.locator('tr').filter({ hasText: 'OPEN' }).first();
  await expect(openShiftRow).toBeVisible();
  await openShiftRow.getByRole('link').click();
  await expect(page.getByRole('main').first()).toContainText('Expected cash');
  await page.getByRole('button', { name: 'Close shift', exact: true }).click();
  const closeDialog = page.getByRole('dialog', { name: 'Close POS shift' });
  const expectedText = await closeDialog.getByText(/Expected cash:/).innerText();
  const expectedAmount = expectedText.match(/Rs\.\s*([\d,]+(?:\.\d{2})?)/)?.[1]?.replaceAll(',', '');
  if (!expectedAmount) throw new Error(`Could not read the shift expected cash: ${expectedText}`);
  await closeDialog.locator('#counted-cash').fill(expectedAmount);
  await closeDialog.getByRole('button', { name: 'Close shift', exact: true }).click();
  await expect(page.getByRole('main').first()).toContainText('CLOSED');
  const zReportDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Z-report' }).click();
  expect((await zReportDownload).suggestedFilename()).toMatch(/\.pdf$/i);

  expect(failedResponses, `Unexpected failed requests:\n${failedResponses.join('\n')}`).toEqual([]);
  expect(serverErrors, `Unexpected server errors:\n${serverErrors.join('\n')}`).toEqual([]);
  expect(pageErrors, `Unexpected browser errors:\n${pageErrors.join('\n')}`).toEqual([]);
});

test('sales and profit-and-loss reports render and export', async ({ page }) => {
  await openAuthenticatedApp(page);
  await page.goto('/reports');
  await page.getByRole('link', { name: /Sales performance/i }).click();
  await expect(page.getByRole('heading', { name: 'Sales performance' })).toBeVisible();
  const salesCsv = page.waitForEvent('download');
  await page.getByRole('button', { name: 'CSV', exact: true }).click();
  expect((await salesCsv).suggestedFilename()).toMatch(/\.csv$/i);

  await page.goto('/reports/profit_loss');
  await expect(page.getByRole('heading', { name: /Profit and loss/i })).toBeVisible();
  const profitPdf = page.waitForEvent('download');
  await page.getByRole('button', { name: 'PDF', exact: true }).click();
  expect((await profitPdf).suggestedFilename()).toMatch(/\.pdf$/i);

  expect(failedResponses, `Unexpected failed requests:\n${failedResponses.join('\n')}`).toEqual([]);
  expect(serverErrors, `Unexpected server errors:\n${serverErrors.join('\n')}`).toEqual([]);
  expect(pageErrors, `Unexpected browser errors:\n${pageErrors.join('\n')}`).toEqual([]);
});

test('records and verifies a packaging expense', async ({ page }) => {
  await openAuthenticatedApp(page);
  await page.goto('/accounts/expenses');
  await page.getByRole('button', { name: 'New expense' }).click();

  const description = `Packaging audit ${runId}`;
  const expenseDialog = page.getByRole('dialog');
  await expenseDialog.locator('#expense-category').selectOption({ label: 'Packaging' });
  await expenseDialog.locator('#expense-description').fill(description);
  await expenseDialog.locator('#expense-amount').fill('850');
  await expenseDialog.locator('#expense-payment-method').selectOption({ label: 'Bank Transfer' });
  await expenseDialog.getByRole('button', { name: 'Record expense' }).click();
  await expect(expenseDialog).toBeHidden();

  await page.locator('#expense-search').fill(description);
  const expenseRow = page.locator('tr').filter({ hasText: description });
  await expect(expenseRow).toBeVisible();
  await expect(expenseRow).toContainText('850.00');
  await expect(expenseRow).toContainText(/APPROVED|NOT REQUIRED|PENDING/);
  await expect(page.getByText(/Showing\s+1\D+1\s+of\s+1/)).toBeVisible();

  expect(failedResponses, `Unexpected failed requests:\n${failedResponses.join('\n')}`).toEqual([]);
  expect(serverErrors, `Unexpected server errors:\n${serverErrors.join('\n')}`).toEqual([]);
  expect(pageErrors, `Unexpected browser errors:\n${pageErrors.join('\n')}`).toEqual([]);
});
