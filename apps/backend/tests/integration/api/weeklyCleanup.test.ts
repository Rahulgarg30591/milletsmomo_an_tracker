import { describe, it, expect, vi } from 'vitest';
import { app, request, authHeader } from './helpers.js';
import { query, withTransaction } from '../../../src/db/pool.js';
import { runWeeklyCleanup } from '../../../src/db/weeklyCleanup.js';

const VEG_PACKET = 1; // ₹138

async function supply(date: string) {
  const res = await request(app).post('/api/admin/supply/order').set(await authHeader('admin'))
    .send({ orderDate: date, items: [{ supplyItemId: VEG_PACKET, quantity: 10 }] });
  expect(res.status).toBe(201);
}

async function expenses(date: string, items: { description: string; amount: number }[]) {
  const res = await request(app).put('/api/expenses').set(await authHeader('staff')).send({ orderDate: date, items });
  expect(res.status).toBe(201);
}

describe('weekly cleanup and the supplier statement', () => {
  it('keeps unpaid supply and porter expenses, clears the rest', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    await supply('2026-12-01');
    await supply('2026-12-02');
    await expenses('2026-11-30', [{ description: 'Porter', amount: 150 }, { description: 'Water', amount: 40 }]);
    await expenses('2026-12-01', [{ description: 'Porter', amount: 170 }, { description: 'Water', amount: 40 }]);
    await expenses('2026-12-02', [{ description: 'Porter', amount: 200 }]);
    const paid = await request(app).post('/api/admin/supplier-payments').set(await authHeader('admin'))
      .send({ dates: ['2026-12-02'], paidOn: '2026-12-10' });
    expect(paid.status).toBe(201);

    await withTransaction(runWeeklyCleanup);

    const left = await query<{ order_date: string; description: string }>(
      'SELECT order_date, description FROM day_expenses ORDER BY order_date',
    );
    expect(left).toEqual([
      { order_date: '2026-12-01', description: 'Porter' },
      { order_date: '2026-12-02', description: 'Porter' },
    ]);
    const supplyDays = await query<{ order_date: string }>('SELECT order_date FROM daily_supply_orders');
    expect(supplyDays.map((r) => r.order_date)).toEqual(['2026-12-01']);

    // The unpaid day still reads the same, and the paid day keeps its frozen figures.
    const report = await request(app).get('/api/admin/supplier-payments/days?from=2026-12-01&to=2026-12-02')
      .set(await authHeader('admin'));
    const [d1, d2] = report.body.days;
    expect(d1).toMatchObject({ orderDate: '2026-12-01', supplyCost: 1380, porter: 170, payable: 1210, payment: null });
    expect(d2.payment.paid).toMatchObject({ supplyCost: 1380, porter: 200, payable: 1180 });
  });
});
