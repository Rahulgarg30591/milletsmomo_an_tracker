import { test, expect, APIRequestContext } from '@playwright/test';
import { signIn, resetData, today, PINS } from './helpers';

const VEG_PACKET = 1; // ₹138 a packet of 24

async function auth(request: APIRequestContext, role: 'staff' | 'admin') {
  const login = await request.post('/api/auth/login', { data: { role, pin: PINS[role] } });
  return { 'x-auth-token': (await login.json()).token };
}

test.describe('Supplier payments', () => {
  test.beforeEach(async () => {
    await resetData();
  });

  test('staff record porter as an expense; admin sees supply less porter and wastage, marks the day paid, and gets a PDF', async ({ page, request }) => {
    // 10 Veg packets = ₹1,380; 24 wasted pieces = one packet = ₹138.
    const admin = await auth(request, 'admin');
    expect((await request.post('/api/admin/supply/order', {
      headers: admin,
      data: { orderDate: today(), items: [{ supplyItemId: VEG_PACKET, quantity: 10 }] },
    })).status()).toBe(201);
    expect((await request.post('/api/supply/closing-stock', {
      headers: admin,
      data: { orderDate: today(), items: [{ supplyItemId: VEG_PACKET, packetsLeft: 0, piecesLeft: 0, wastagePieces: 24, hasConflict: false, conflictReason: null }] },
    })).status()).toBe(201);

    // Staff pay the porter and record it as an expense, as they always have.
    await signIn(page, 'staff');
    await page.goto(`/day/${today()}/expenses`);
    await expect(page.getByTestId('porter-hint')).toBeVisible();
    await page.getByRole('button', { name: 'Porter', exact: true }).click();
    await page.getByPlaceholder('0').last().fill('200');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('₹200.00')).toBeVisible();

    // Admin: ₹1,380 − ₹200 − ₹138 = ₹1,042 pending.
    await signIn(page, 'admin');
    await page.goto('/admin/supplier-payments');
    const row = page.locator(`[data-testid="supplier-day-row"][data-date="${today()}"]`);
    await expect(row).toHaveAttribute('data-paid', 'false');
    await expect(row.getByTestId('supplier-day-payable')).toHaveText('₹1,042');
    await expect(page.getByTestId('supplier-pending-total')).toHaveText('₹1,042');

    // The day's detail breaks the figure down.
    await row.getByRole('button', { name: 'Details' }).click();
    await expect(row).toContainText('10 × ₹138');
    await expect(row).toContainText('24 pcs × ₹5.75');
    await expect(row.getByTestId('supplier-porter-line')).toContainText('Porter (expense: “Porter”)');
    await expect(row.getByTestId('supplier-porter-line')).toContainText('−₹200');

    // PDF of what is shown: wastage per day, or totals per item.
    const download = page.waitForEvent('download');
    await page.getByTestId('supplier-pdf').click();
    await page.getByTestId('supplier-pdf-daily').click();
    expect((await download).suggestedFilename()).toBe(`supplier-statement_${today()}_to_${today()}.pdf`);
    const totals = page.waitForEvent('download');
    await page.getByTestId('supplier-pdf').click();
    await page.getByTestId('supplier-pdf-cumulative').click();
    expect((await totals).suggestedFilename()).toBe(`supplier-statement_${today()}_to_${today()}_wastage-totals.pdf`);

    // Mark paid.
    await row.getByRole('checkbox').check();
    await expect(page.getByTestId('supplier-selected-total')).toHaveText('₹1,042');
    await page.getByTestId('supplier-mark-paid').click();
    await expect(page.getByTestId('pay-dialog-total')).toHaveText('₹1,042');
    await page.getByLabel('Note (optional)').fill('UPI 4321');
    await page.getByTestId('pay-confirm').click();

    await expect(row).toHaveAttribute('data-paid', 'true');
    await expect(page.getByTestId('supplier-pending-total')).toHaveText('₹0');
    await expect(page.getByTestId('supplier-paid-total')).toHaveText('₹1,042');
    const payment = page.getByTestId('supplier-payment-row');
    await expect(payment).toContainText('₹1,042');
    await expect(payment).toContainText('UPI 4321');

    // Undo puts the day back to pending.
    await payment.getByRole('button', { name: 'Undo' }).click();
    await page.getByRole('button', { name: 'Undo payment' }).click();
    await expect(row).toHaveAttribute('data-paid', 'false');
    await expect(page.getByTestId('supplier-payment-row')).toHaveCount(0);
  });

  test('staff cannot open the supplier payments page', async ({ page }) => {
    await signIn(page, 'staff');
    await page.goto('/admin/supplier-payments');
    await expect(page.getByText('Access Denied')).toBeVisible();
    await expect(page.getByTestId('supplier-pending-total')).toHaveCount(0);
  });

  test('admin is warned about a supply day with no porter expense', async ({ page, request }) => {
    const admin = await auth(request, 'admin');
    expect((await request.post('/api/admin/supply/order', {
      headers: admin,
      data: { orderDate: today(), items: [{ supplyItemId: VEG_PACKET, quantity: 1 }] },
    })).status()).toBe(201);
    await signIn(page, 'admin');
    await page.goto('/admin/supplier-payments');
    const row = page.locator(`[data-testid="supplier-day-row"][data-date="${today()}"]`);
    await expect(row.getByTestId('supplier-day-warning')).toHaveText('No porter expense recorded');
  });

  test('a Porter expense without an amount is not saved silently', async ({ page }) => {
    await signIn(page, 'staff');
    await page.goto(`/day/${today()}/expenses`);
    await page.getByRole('button', { name: 'Porter', exact: true }).click();
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('Enter an amount for “Porter”')).toBeVisible();
    await expect(page).toHaveURL(/\/expenses$/);
  });
});
