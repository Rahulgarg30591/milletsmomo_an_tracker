import { describe, it, expect } from 'vitest';
import { computeSupplierDay, totalSupplierDays, type SupplierDay } from '../../src/services/supplierPaymentService.js';

const veg = (orderedQty: number, receivedQty: number | null = null) => ({
  supplyItemId: 1, displayName: 'Veg Momos (24 Pcs)', orderedQty, receivedQty, unitPrice: 138,
});

describe('computeSupplierDay', () => {
  it('subtracts porter and wastage from the supply cost', () => {
    // The owner's example: ₹3,000 supply, ₹200 porter, ₹100 wastage → ₹2,700.
    const { figures } = computeSupplierDay(
      [{ supplyItemId: 9, displayName: 'Mixed', orderedQty: 1, receivedQty: null, unitPrice: 3000 }],
      [{ supplyItemId: 9, displayName: 'Mixed', wastagePieces: 1, unitPrice: 100, piecesPer: 1 }],
      200,
    );
    expect(figures).toEqual({ supplyCost: 3000, porter: 200, wastage: 100, payable: 2700 });
  });

  it('prices wasted pieces at packet price divided by pieces per packet', () => {
    const { figures, wastageLines } = computeSupplierDay(
      [],
      [
        { supplyItemId: 1, displayName: 'Veg', wastagePieces: 20, unitPrice: 138, piecesPer: 24 },
        { supplyItemId: 2, displayName: 'Paneer', wastagePieces: 50, unitPrice: 158, piecesPer: 24 },
      ],
      0,
    );
    // 20 × 5.75 = 115; 50 × 6.5833… = 329.17
    expect(wastageLines.map((l) => l.lineTotal)).toEqual([115, 329.17]);
    expect(figures.wastage).toBe(444.17);
    expect(figures.payable).toBe(-444.17);
  });

  it('bills received packets when counted, ordered packets otherwise', () => {
    expect(computeSupplierDay([veg(10, 8)], [], 0).figures.supplyCost).toBe(1104);
    expect(computeSupplierDay([veg(10)], [], 0).figures.supplyCost).toBe(1380);
    // Counted zero means nothing arrived: nothing to pay for that item.
    expect(computeSupplierDay([veg(10, 0)], [], 0).figures.supplyCost).toBe(0);
  });

  it('ignores items with no wastage', () => {
    const { wastageLines } = computeSupplierDay(
      [], [{ supplyItemId: 4, displayName: 'Red Sauce', wastagePieces: 0, unitPrice: 80, piecesPer: 1 }], 0,
    );
    expect(wastageLines).toEqual([]);
  });

  it('treats a missing pieces-per value as one piece', () => {
    const { figures } = computeSupplierDay(
      [], [{ supplyItemId: 4, displayName: 'Sauce', wastagePieces: 2, unitPrice: 80, piecesPer: 0 }], 0,
    );
    expect(figures.wastage).toBe(160);
  });
});

describe('totalSupplierDays', () => {
  const day = (orderDate: string, payable: number, paidPayable?: number): SupplierDay => ({
    orderDate, supplyCost: payable, porter: 0, wastage: 0, payable, supplyLines: [], wastageLines: [],
    payment: paidPayable === undefined ? null : {
      paymentId: 1, paidOn: '2026-12-10',
      paid: { supplyCost: paidPayable, porter: 0, wastage: 0, payable: paidPayable },
    },
    changedSincePaid: paidPayable !== undefined && paidPayable !== payable,
  });

  it('counts a paid day at the amount actually paid', () => {
    const totals = totalSupplierDays([day('2026-12-01', 2700, 2600), day('2026-12-02', 1500)]);
    expect(totals.paidAmount).toBe(2600);
    expect(totals.pendingAmount).toBe(1500);
    expect(totals.paidDays).toBe(1);
    expect(totals.pendingDays).toBe(1);
    expect(totals.payable).toBe(4200);
  });
});
