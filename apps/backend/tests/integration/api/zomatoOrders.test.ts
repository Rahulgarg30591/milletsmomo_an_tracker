import { describe, it, expect } from 'vitest';
import { app, request, authHeader } from './helpers.js';
import { query } from '../../../src/db/pool.js';

const DATE = '2026-12-01';
const plate = (n = 1) => [{ menuItemId: 1, quantity: 6 * n, isHalf: false }];

describe('Zomato orders', () => {
  it('stores a Zomato order as packed and paid by Zomato, whatever the client sent', async () => {
    const res = await request(app).post('/api/orders').set(await authHeader('staff')).send({
      orderDate: DATE, orderType: 'dine', paymentMethod: 'cash', source: 'zomato', zomatoRef: ' 4821 ', items: plate(),
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ source: 'zomato', zomatoRef: '4821', orderType: 'pack', paymentMethod: 'zomato', cashAmount: 0, upiAmount: 0, totalAmount: 89 });

    const day = await request(app).get(`/api/orders?date=${DATE}`).set(await authHeader('staff'));
    expect(day.body.orders[0]).toMatchObject({ source: 'zomato', zomatoRef: '4821', paymentMethod: 'zomato' });
  });

  it('defaults to walk-in, and refuses Zomato payment on a walk-in order', async () => {
    const staff = await authHeader('staff');
    const walkIn = await request(app).post('/api/orders').set(staff).send({ orderDate: DATE, orderType: 'dine', paymentMethod: 'upi', items: plate() });
    expect(walkIn.body).toMatchObject({ source: 'walk_in', zomatoRef: null });

    const bad = await request(app).post('/api/orders').set(staff).send({ orderDate: DATE, orderType: 'pack', paymentMethod: 'zomato', items: plate() });
    expect(bad.status).toBe(400);
  });

  it('keeps Zomato money out of cash and UPI, and splits the admin summary by source', async () => {
    const staff = await authHeader('staff');
    await request(app).post('/api/orders').set(staff).send({ orderDate: DATE, orderType: 'dine', paymentMethod: 'cash', items: plate() });
    await request(app).post('/api/orders').set(staff).send({ orderDate: DATE, orderType: 'pack', paymentMethod: 'zomato', source: 'zomato', items: plate(2) });

    const summary = await request(app).get(`/api/admin/summary?date=${DATE}`).set(await authHeader('admin'));
    expect(summary.body).toMatchObject({ totalOrders: 2, totalRevenue: 267, cashTotal: 89, upiTotal: 0, zomatoOrders: 1, zomatoRevenue: 178 });

    const cash = await request(app).get(`/api/supply/closing-cash?date=${DATE}`).set(await authHeader('admin'));
    expect(cash.body.cashSales).toBe(89);
  });

  it('an order can be switched between walk-in and Zomato while open', async () => {
    const staff = await authHeader('staff');
    const created = await request(app).post('/api/orders').set(staff).send({ orderDate: DATE, orderType: 'dine', paymentMethod: 'cash', items: plate() });
    const toZomato = await request(app).put(`/api/orders/${created.body.id}`).set(staff)
      .send({ orderType: 'dine', paymentMethod: 'cash', source: 'zomato', items: plate() });
    expect(toZomato.body).toMatchObject({ source: 'zomato', paymentMethod: 'zomato', orderType: 'pack', cashAmount: 0 });

    const back = await request(app).put(`/api/orders/${created.body.id}`).set(staff)
      .send({ orderType: 'dine', paymentMethod: 'upi', source: 'walk_in', zomatoRef: '99', items: plate() });
    expect(back.body).toMatchObject({ source: 'walk_in', zomatoRef: null, paymentMethod: 'upi', upiAmount: 89 });
    const rows = await query('SELECT source, zomato_ref FROM orders');
    expect(rows).toEqual([{ source: 'walk_in', zomato_ref: null }]);
  });

  it('a Zomato order is completed without asking for payment', async () => {
    const staff = await authHeader('staff');
    const created = await request(app).post('/api/orders').set(staff).send({ orderDate: DATE, orderType: 'pack', paymentMethod: 'zomato', source: 'zomato', items: plate() });
    const done = await request(app).patch(`/api/orders/${created.body.id}/complete`).set(staff).send({});
    expect(done.status).toBe(200);
    expect(done.body).toMatchObject({ paymentMethod: 'zomato', cashAmount: 0, upiAmount: 0 });
  });
});
