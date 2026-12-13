import { expect, test, type Page } from '@playwright/test';

const runId = Date.now().toString();
const productName = `POS visibility check ${runId}`;
const baseSku = `GT-POS-${runId}`;

async function openAuthenticatedApp(page: Page) {
  await page.goto('/');
  await expect(page).not.toHaveURL(/\/login/);
  await expect(page.getByRole('main').first()).toBeVisible();
}

test('POS visibility is enforced by product settings and variant search', async ({ page }) => {
  await openAuthenticatedApp(page);
  await page.goto('/products/new');
  await page.locator('#product-name').fill(productName);
  await page.locator('#product-base-sku').fill(baseSku);
  await page.getByRole('button', { name: 'Add single variant' }).click();

  const variantRow = page.getByText('Default variant', { exact: true }).locator('xpath=../..');
  const numberInputs = variantRow.locator('input[type="number"]');
  await numberInputs.nth(0).fill('1200');
  await numberInputs.nth(1).fill('2500');
  await numberInputs.nth(3).fill('5');
  await page.getByRole('button', { name: 'Save product' }).click();
  await expect(page).toHaveURL(/\/products\/[0-9a-f-]{36}$/i);

  await page.getByRole('tab', { name: 'Settings' }).click();
  const posVisibility = page.getByRole('checkbox', { name: 'Available in point of sale' });
  await expect(posVisibility).toBeChecked();
  await posVisibility.uncheck();
  await expect(posVisibility).not.toBeChecked();
  const hideResponsePromise = page.waitForResponse((response) =>
    response.url().includes('/api/v1/products/') && response.request().method() === 'PATCH',
  );
  await page.getByRole('button', { name: 'Save product settings' }).click();
  const hideResponse = await hideResponsePromise;
  expect(hideResponse.status(), await hideResponse.text()).toBe(200);
  await expect(posVisibility).not.toBeChecked();

  const hiddenSearch = await page.evaluate(async (sku) => {
    const response = await fetch(`/api/v1/variants?q=${encodeURIComponent(sku)}&forPos=true`);
    const envelope = await response.json() as { data?: Array<{ sku: string }> };
    return { status: response.status, matches: envelope.data?.some((variant) => variant.sku === sku) };
  }, baseSku);
  expect(hiddenSearch).toEqual({ status: 200, matches: false });

  await posVisibility.check();
  await expect(posVisibility).toBeChecked();
  const showResponsePromise = page.waitForResponse((response) =>
    response.url().includes('/api/v1/products/') && response.request().method() === 'PATCH',
  );
  await page.getByRole('button', { name: 'Save product settings' }).click();
  const showResponse = await showResponsePromise;
  expect(showResponse.status(), await showResponse.text()).toBe(200);
  await expect(posVisibility).toBeChecked();
  const visibleSearch = await page.evaluate(async (sku) => {
    const response = await fetch(`/api/v1/variants?q=${encodeURIComponent(sku)}&forPos=true`);
    const envelope = await response.json() as { data?: Array<{ sku: string }> };
    return { status: response.status, matches: envelope.data?.some((variant) => variant.sku === sku) };
  }, baseSku);
  expect(visibleSearch).toEqual({ status: 200, matches: true });
});

test('courier sync opens an internal thermal label and records its sticker number', async ({ page }) => {
  await openAuthenticatedApp(page);
  await page.goto('/deliveries/sync');
  const bookedShipments = page.locator('section[aria-labelledby="sync-booked-title"]');
  await expect(bookedShipments.getByRole('button', { name: 'Print 4x6 label' }).first()).toBeVisible();
  const firstBookedCard = bookedShipments.getByRole('button', { name: 'Print 4x6 label' }).first().locator('xpath=../..');
  const popupPromise = page.waitForEvent('popup');
  await bookedShipments.getByRole('button', { name: 'Print 4x6 label' }).first().click();
  await popupPromise;
  await expect(page.getByText(/Shipping label opened for .*\(\d+\)/)).toBeVisible();
  await expect(firstBookedCard).toContainText(/Sticker \d+/);
  await expect(firstBookedCard).toContainText('Label opened');

  const orderNumber = (await firstBookedCard.locator('p').first().innerText())
    .split(' · ')[0]
    .trim();
  const cardText = await firstBookedCard.innerText();
  const stickerNumber = cardText.match(/Sticker (\d+)/)?.[1];
  const waybillNumber = cardText.match(/Waybill ([^\s]+)/)?.[1];
  expect(stickerNumber).toBeTruthy();
  expect(waybillNumber).toBeTruthy();

  const orderLookup = await page.evaluate(async (number) => {
    const response = await fetch(`/api/v1/deliveries?q=${encodeURIComponent(number)}&limit=1`);
    const envelope = await response.json() as {
      data?: { items?: Array<{ phonePrimary?: string | null }> };
    };
    return { status: response.status, phone: envelope.data?.items?.[0]?.phonePrimary };
  }, orderNumber);
  expect(orderLookup.status).toBe(200);
  expect(orderLookup.phone).toBeTruthy();

  await page.goto('/deliveries');
  const search = page.locator('#delivery-search');
  for (const term of [orderLookup.phone!, waybillNumber!, stickerNumber!]) {
    const resultPromise = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname.endsWith('/api/v1/deliveries') && url.searchParams.get('q') === term;
    });
    await search.fill(term);
    const result = await resultPromise;
    expect(result.status()).toBe(200);
    await expect(page.getByRole('link', { name: orderNumber, exact: true })).toBeVisible();
  }
});
