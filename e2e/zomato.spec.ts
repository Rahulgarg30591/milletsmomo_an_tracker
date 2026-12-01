import { test, expect, Page } from '@playwright/test';
import { signIn, resetData, today, PINS } from './helpers';

async function openNewOrder(page: Page) {
  await page.getByRole('button', { name: 'New Order' }).click();
  await expect(page).toHaveURL(/\/new$/);
  await expect(page.getByRole('button', { name: 'Add Veg Steam' })).toBeVisible();
}

test.describe('Zomato orders', () => {
  test.beforeEach(async () => {
    await resetData();
  });

  test('staff mark an order as Zomato; it skips type and payment, shows on the day, and uses stock', async ({ page, request }) => {
    // One Veg packet (24 momos) left yesterday, so stock use can be seen.
    const admin = { 'x-auth-token': (await (await request.post('/api/auth/login', { data: { role: 'admin', pin: PINS.admin } })).json()).token };
    const yesterday = new Date(`${today()}T00:00:00Z`);
    yesterday.setUTCDate(yesterday.getUTCDate() - 1);
    await request.post('/api/supply/closing-stock', {
      headers: admin,
      data: { orderDate: yesterday.toISOString().slice(0, 10), items: [{ supplyItemId: 1, packetsLeft: 1, piecesLeft: 0, wastagePieces: 0, hasConflict: false, conflictReason: null }] },
    });

    await signIn(page, 'staff');
    await openNewOrder(page);
    await page.getByRole('button', { name: 'Add Veg Steam' }).click();
    await page.getByRole('button', { name: 'Zomato', exact: true }).click();
    // Packed and paid by Zomato: no type or payment to pick.
    await expect(page.getByRole('button', { name: 'Dine', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Cash', exact: true })).toHaveCount(0);
    await page.getByLabel('Zomato order ID (optional)').fill('4821');
    await page.getByRole('button', { name: /place/i }).click();

    await expect(page).toHaveURL(/\/day\/\d{4}-\d{2}-\d{2}$/);
    await expect(page.getByTestId('day-source-split')).toContainText('Walk-in: 0 orders');
    await expect(page.getByTestId('day-source-split')).toContainText('Zomato: 1 order');
    const card = page.locator('[data-source="zomato"]');
    await expect(card).toContainText('Zomato #4821');

    // A walk-in order alongside it.
    await openNewOrder(page);
    await page.getByRole('button', { name: 'Add Veg Steam' }).click();
    await page.getByRole('button', { name: 'Dine', exact: true }).click();
    await page.getByRole('button', { name: 'Cash', exact: true }).click();
    await page.getByRole('button', { name: /place/i }).click();
    await expect(page.getByTestId('day-source-split')).toContainText('Walk-in: 1 order');

    // Zomato completes without a payment prompt.
    await card.getByRole('button', { name: 'Complete order' }).click();
    await expect(page.locator('[data-source="zomato"]').getByRole('button', { name: 'Complete order' })).toHaveCount(0);

    // Both plates left stock: 24 - 6 - 6 = 12.
    await page.goto(`/day/${today()}/closing`);
    await expect(page.getByText('12 momos')).toBeVisible();
  });

  test('admin sees walk-in and Zomato separately', async ({ page, request }) => {
    const staff = { 'x-auth-token': (await (await request.post('/api/auth/login', { data: { role: 'staff', pin: PINS.staff } })).json()).token };
    const order = (extra: object) => request.post('/api/orders', {
      headers: staff,
      data: { orderDate: today(), orderType: 'dine', paymentMethod: 'cash', items: [{ menuItemId: 1, quantity: 6, isHalf: false }], ...extra },
    });
    await order({});
    await order({ source: 'zomato', paymentMethod: 'zomato', orderType: 'pack' });
    await order({ source: 'zomato', paymentMethod: 'zomato', orderType: 'pack' });

    await signIn(page, 'admin');
    await expect(page.getByTestId('source-walk_in')).toContainText('1 order');
    await expect(page.getByTestId('source-walk_in')).toContainText('₹89 · 33%');
    await expect(page.getByTestId('source-zomato')).toContainText('2 orders');
    await expect(page.getByTestId('source-zomato')).toContainText('₹178 · 67%');
  });
});
