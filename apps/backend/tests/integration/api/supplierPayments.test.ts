import { describe, it, expect } from 'vitest';
import { app, request, authHeader } from './helpers.js';

const DAY_1 = '2026-12-01';
const DAY_2 = '2026-12-02';
const DAY_3 = '2026-12-03';
const VEG_PACKET = 1; // ₹138, 24 pieces
const CHIPOTLE = 5; // ₹220, 1 piece

/** Smallest valid PNG header; enough for the type check. */
const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const PNG = { fileName: 'receipt.png', mimeType: 'image/png', dataBase64: PNG_BYTES.toString('base64') };

async function supply(date: string, items: { supplyItemId: number; quantity: number }[]) {
  const res = await request(app).post('/api/admin/supply/order').set(await authHeader('admin')).send({ orderDate: date, items });
  expect(res.status).toBe(201);
}

async function porter(date: string, amount: number, role: 'admin' | 'staff' = 'staff') {
  return request(app).put('/api/supply/porter').set(await authHeader(role)).send({ orderDate: date, amount });
}

async function wastage(date: string, supplyItemId: number, wastagePieces: number) {
  const res = await request(app).post('/api/supply/closing-stock').set(await authHeader('staff')).send({
    orderDate: date,
    items: [{ supplyItemId, packetsLeft: 0, piecesLeft: 0, wastagePieces }],
  });
  expect(res.status).toBe(201);
}

async function report(from = DAY_1, to = DAY_3) {
  const res = await request(app).get(`/api/admin/supplier-payments/days?from=${from}&to=${to}`).set(await authHeader('admin'));
  expect(res.status).toBe(200);
  return res.body;
}

async function pay(dates: string[], extra: Record<string, unknown> = {}) {
  return request(app).post('/api/admin/supplier-payments').set(await authHeader('admin'))
    .send({ dates, paidOn: '2026-12-10', ...extra });
}

describe('porter charge API', () => {
  it('staff record a porter charge and read it back', async () => {
    const saved = await porter(DAY_1, 200);
    expect(saved.status).toBe(200);
    expect(saved.body.amount).toBe(200);

    const read = await request(app).get(`/api/supply/porter?date=${DAY_1}`).set(await authHeader('staff'));
    expect(read.body.amount).toBe(200);
    expect(read.body.recordedByName).toEqual(expect.any(String));
  });

  it('an amount of 0 clears it', async () => {
    await porter(DAY_1, 200);
    const cleared = await porter(DAY_1, 0);
    expect(cleared.body.amount).toBeNull();
  });

  it('refuses a negative or implausible amount', async () => {
    expect((await porter(DAY_1, -5)).status).toBe(400);
    expect((await porter(DAY_1, 50000)).status).toBe(400);
  });
});

describe('supplier payments report', () => {
  it('computes supply − porter − wastage per day', async () => {
    await supply(DAY_1, [{ supplyItemId: VEG_PACKET, quantity: 10 }, { supplyItemId: CHIPOTLE, quantity: 1 }]);
    await porter(DAY_1, 200);
    await wastage(DAY_1, VEG_PACKET, 20);

    const body = await report();
    expect(body.days).toHaveLength(1);
    // 10 × 138 + 220 = 1600; 20 veg pieces × 138/24 = 115
    expect(body.days[0]).toMatchObject({ orderDate: DAY_1, supplyCost: 1600, porter: 200, wastage: 115, payable: 1285, payment: null });
    expect(body.totals).toMatchObject({ payable: 1285, pendingAmount: 1285, paidAmount: 0, pendingDays: 1 });
    expect(body.lastPaidDate).toBeNull();
  });

  it('bills the packets staff counted on arrival', async () => {
    await supply(DAY_1, [{ supplyItemId: VEG_PACKET, quantity: 10 }]);
    const verified = await request(app).post('/api/supply/verification').set(await authHeader('staff')).send({
      orderDate: DAY_1, items: [{ supplyItemId: VEG_PACKET, expectedQty: 10, actualQty: 8 }],
    });
    expect(verified.status).toBe(201);

    const body = await report();
    expect(body.days[0].supplyCost).toBe(1104);
    expect(body.days[0].supplyLines[0]).toMatchObject({ orderedQty: 10, receivedQty: 8, billedQty: 8 });
  });

  it('lists a day with wastage but no supply, as a credit', async () => {
    await wastage(DAY_2, VEG_PACKET, 24);
    const body = await report();
    expect(body.days[0]).toMatchObject({ orderDate: DAY_2, supplyCost: 0, wastage: 138, payable: -138 });
  });

  it('refuses a reversed or over-long range', async () => {
    const auth = await authHeader('admin');
    expect((await request(app).get(`/api/admin/supplier-payments/days?from=${DAY_3}&to=${DAY_1}`).set(auth)).status).toBe(400);
    expect((await request(app).get('/api/admin/supplier-payments/days?from=2026-01-01&to=2026-12-31').set(auth)).status).toBe(400);
  });

  it('is admin only', async () => {
    const res = await request(app).get(`/api/admin/supplier-payments/days?from=${DAY_1}&to=${DAY_3}`).set(await authHeader('staff'));
    expect(res.status).toBe(403);
  });
});

describe('recording a supplier payment', () => {
  it('marks whole days paid for the sum of their payable amounts', async () => {
    await supply(DAY_1, [{ supplyItemId: VEG_PACKET, quantity: 10 }]);
    await supply(DAY_2, [{ supplyItemId: CHIPOTLE, quantity: 2 }]);
    await porter(DAY_2, 40);

    const res = await pay([DAY_1, DAY_2], { note: ' cleared  till 2nd ' });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ amount: 1380 + 440 - 40, fromDate: DAY_1, toDate: DAY_2, dayCount: 2, note: 'cleared till 2nd', hasReceipt: false });

    const body = await report();
    expect(body.days.every((d: any) => d.payment?.paymentId === res.body.id)).toBe(true);
    expect(body.totals).toMatchObject({ paidAmount: 1780, pendingAmount: 0, paidDays: 2 });
    expect(body.lastPaidDate).toBe(DAY_2);

    const history = await request(app).get('/api/admin/supplier-payments').set(await authHeader('admin'));
    expect(history.body.payments).toHaveLength(1);
  });

  it('refuses to pay a day twice', async () => {
    await supply(DAY_1, [{ supplyItemId: VEG_PACKET, quantity: 1 }]);
    expect((await pay([DAY_1])).status).toBe(201);
    const again = await pay([DAY_1]);
    expect(again.status).toBe(409);
    expect(again.body.error).toMatch(/Already paid/);
  });

  it('refuses a day with nothing to settle', async () => {
    const res = await pay([DAY_3]);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/Nothing to pay/);
  });

  it('keeps the paid amount and flags the day when its figures change afterwards', async () => {
    await supply(DAY_1, [{ supplyItemId: VEG_PACKET, quantity: 10 }]);
    await pay([DAY_1]);
    await wastage(DAY_1, VEG_PACKET, 24);

    const [day] = (await report()).days;
    expect(day.payable).toBe(1380 - 138);
    expect(day.payment.paid.payable).toBe(1380);
    expect(day.changedSincePaid).toBe(true);
  });

  it('undoing a payment returns its days to pending', async () => {
    await supply(DAY_1, [{ supplyItemId: VEG_PACKET, quantity: 1 }]);
    const paid = await pay([DAY_1], { receipt: PNG });
    const undone = await request(app).delete(`/api/admin/supplier-payments/${paid.body.id}`).set(await authHeader('admin'));
    expect(undone.status).toBe(200);

    const body = await report();
    expect(body.days[0].payment).toBeNull();
    expect(body.lastPaidDate).toBeNull();
    expect((await request(app).delete(`/api/admin/supplier-payments/${paid.body.id}`).set(await authHeader('admin'))).status).toBe(404);
  });
});

describe('payment receipts', () => {
  it('stores a receipt with the payment and returns it as base64', async () => {
    await supply(DAY_1, [{ supplyItemId: VEG_PACKET, quantity: 1 }]);
    const paid = await pay([DAY_1], { receipt: PNG });
    expect(paid.body).toMatchObject({ hasReceipt: true, receiptFileName: 'receipt.png' });

    const receipt = await request(app).get(`/api/admin/supplier-payments/${paid.body.id}/receipt`).set(await authHeader('admin'));
    expect(receipt.status).toBe(200);
    expect(receipt.body).toEqual({ fileName: 'receipt.png', mimeType: 'image/png', dataBase64: PNG.dataBase64 });
  });

  it('attaches a receipt later, above the 50kb limit other routes keep', async () => {
    await supply(DAY_1, [{ supplyItemId: VEG_PACKET, quantity: 1 }]);
    const paid = await pay([DAY_1]);
    const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(300 * 1024, 0x20)]);
    const res = await request(app).put(`/api/admin/supplier-payments/${paid.body.id}/receipt`).set(await authHeader('admin'))
      .send({ fileName: 'upi.pdf', mimeType: 'application/pdf', dataBase64: pdf.toString('base64') });
    expect(res.status).toBe(200);
    expect(res.body.receiptFileName).toBe('upi.pdf');
  });

  it('refuses a file whose bytes do not match its type', async () => {
    await supply(DAY_1, [{ supplyItemId: VEG_PACKET, quantity: 1 }]);
    const res = await pay([DAY_1], { receipt: { ...PNG, mimeType: 'application/pdf' } });
    expect(res.status).toBe(400);
    expect((await report()).days[0].payment).toBeNull();
  });

  it('returns 404 for a payment without a receipt', async () => {
    await supply(DAY_1, [{ supplyItemId: VEG_PACKET, quantity: 1 }]);
    const paid = await pay([DAY_1]);
    const res = await request(app).get(`/api/admin/supplier-payments/${paid.body.id}/receipt`).set(await authHeader('admin'));
    expect(res.status).toBe(404);
  });
});

describe('tracking start (paid outside the app up to 30 Nov 2026)', () => {
  it('days before 1 Dec 2026 are never listed or payable', async () => {
    await supply('2026-11-30', [{ supplyItemId: VEG_PACKET, quantity: 10 }]);
    await supply(DAY_1, [{ supplyItemId: VEG_PACKET, quantity: 1 }]);

    const body = await report('2026-11-25', DAY_1);
    expect(body.days.map((d: { orderDate: string }) => d.orderDate)).toEqual([DAY_1]);
    expect(body.totals.pendingAmount).toBe(138);

    const res = await pay(['2026-11-30']);
    expect(res.status).toBe(400);
  });

  it('a range wholly before the start is empty', async () => {
    await supply('2026-11-30', [{ supplyItemId: VEG_PACKET, quantity: 10 }]);
    const body = await report('2026-11-01', '2026-11-30');
    expect(body.days).toEqual([]);
    expect(body.totals.pendingAmount).toBe(0);
  });
});
