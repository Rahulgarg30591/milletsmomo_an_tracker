import { describe, it, expect } from 'vitest';
import type { SupplierDay } from '../../api/supplierPaymentApi';
import type { SupplierWastageLine } from '../../api/supplierPaymentApi';
import {
  buildSupplierStatementPdf,
  formatPackets,
  pdfMoney,
  statementFigures,
  statementFileName,
  summarizeWastage,
} from '../supplierStatementPdf';

function day(orderDate: string, supplyCost: number, porter: number, wastage: number, paid?: number): SupplierDay {
  return {
    orderDate,
    supplyCost,
    porter,
    wastage,
    payable: supplyCost - porter - wastage,
    supplyLines: [],
    wastageLines: [],
    porterLines: [],
    payment: paid === undefined ? null : { paymentId: 1, paidOn: '2026-12-10', paid: { supplyCost, porter, wastage, payable: paid } },
    changedSincePaid: false,
  };
}

describe('pdfMoney', () => {
  it('writes rupees as Rs. with Indian digit grouping', () => {
    expect(pdfMoney(2700)).toBe('Rs. 2,700');
    expect(pdfMoney(123456.5)).toBe('Rs. 1,23,456.5');
  });

  it('puts the sign before Rs. for a credit', () => {
    expect(pdfMoney(-50)).toBe('-Rs. 50');
  });
});

describe('statementFigures', () => {
  it('uses the frozen figures for a paid day', () => {
    const d = day('2026-12-01', 3000, 200, 100, 2650);
    expect(statementFigures(d).payable).toBe(2650);
  });

  it('uses the live figures for a pending day', () => {
    expect(statementFigures(day('2026-12-01', 3000, 200, 100)).payable).toBe(2700);
  });
});

describe('statementFileName', () => {
  it('names the file by its date range', () => {
    expect(statementFileName('2026-12-01', '2026-12-10')).toBe('supplier-statement_2026-12-01_to_2026-12-10.pdf');
  });

  it('marks the wastage-totals version in the name', () => {
    expect(statementFileName('2026-12-01', '2026-12-10', 'cumulative')).toBe(
      'supplier-statement_2026-12-01_to_2026-12-10_wastage-totals.pdf',
    );
  });
});

describe('buildSupplierStatementPdf', () => {
  it('produces a PDF', async () => {
    const blob = await buildSupplierStatementPdf([day('2026-12-01', 3000, 200, 100), day('2026-12-02', 1380, 0, 0)], '2026-12-01', '2026-12-02');
    expect(blob.type).toBe('application/pdf');
    const head = new TextDecoder().decode(new Uint8Array(await blob.arrayBuffer()).slice(0, 5));
    expect(head).toBe('%PDF-');
  });

  it('spans pages for a long range without failing', async () => {
    const days = Array.from({ length: 60 }, (_, i) => day(`2026-12-${String((i % 28) + 1).padStart(2, '0')}`, 1000, 0, 0));
    const blob = await buildSupplierStatementPdf(days, '2026-12-01', '2027-01-29');
    expect(blob.size).toBeGreaterThan(1000);
  });
});

function waste(supplyItemId: number, displayName: string, pieces: number, unitPrice: number, piecesPer = 24): SupplierWastageLine {
  const pricePerPiece = unitPrice / piecesPer;
  return {
    supplyItemId,
    displayName,
    wastagePieces: pieces,
    unitPrice,
    piecesPer,
    pricePerPiece,
    lineTotal: Math.round(pieces * pricePerPiece * 100) / 100,
  };
}

function wasteDay(orderDate: string, lines: SupplierWastageLine[]): SupplierDay {
  const w = lines.reduce((s, l) => s + l.lineTotal, 0);
  return { ...day(orderDate, 3000, 200, w), wastageLines: lines };
}

describe('formatPackets', () => {
  it('shows momo wastage in packets of 24', () => {
    expect(formatPackets(24, 24)).toBe('1 packet');
    expect(formatPackets(36, 24)).toBe('1.5 packets');
    expect(formatPackets(10, 24)).toBe('0.42 packets');
  });

  it('counts an item sold by the packet as is', () => {
    expect(formatPackets(2, 1)).toBe('2 packets');
  });
});

describe('summarizeWastage', () => {
  it('adds each item up across the days', () => {
    const days = [
      wasteDay('2026-12-01', [waste(1, 'Veg Momos (24 Pcs)', 20, 138), waste(2, 'Paneer Momos (24 Pcs)', 12, 192)]),
      wasteDay('2026-12-02', [waste(1, 'Veg Momos (24 Pcs)', 16, 138)]),
      wasteDay('2026-12-03', []),
    ];
    const totals = summarizeWastage(days);
    expect(totals.map((t) => [t.name, t.pieces])).toEqual([
      ['Veg Momos', 36],
      ['Paneer Momos', 12],
    ]);
    expect(formatPackets(totals[0].pieces, totals[0].piecesPer)).toBe('1.5 packets');
  });

  it('is empty when nothing was wasted', () => {
    expect(summarizeWastage([wasteDay('2026-12-01', [])])).toEqual([]);
  });
});

describe('buildSupplierStatementPdf, wastage totals', () => {
  const days = [
    wasteDay('2026-12-01', [waste(1, 'Veg Momos (24 Pcs)', 20, 138)]),
    wasteDay('2026-12-02', [waste(2, 'Cheese Corn Momos (24 Pcs)', 30, 216)]),
  ];

  async function text(blob: Blob) {
    return new TextDecoder('latin1').decode(new Uint8Array(await blob.arrayBuffer()));
  }

  it('lists the period wastage per item in packets', async () => {
    const pdf = await text(await buildSupplierStatementPdf(days, '2026-12-01', '2026-12-02', 'cumulative'));
    expect(pdf).toContain('Wastage in this period');
    expect(pdf).toContain('Veg Momos');
    expect(pdf).toContain('0.83 packets');
    expect(pdf).toContain('1.25 packets');
  });

  it('comes to the same amount payable as the per-day statement', async () => {
    const payable = pdfMoney(days.reduce((s, d) => s + d.payable, 0));
    const cumulative = await text(await buildSupplierStatementPdf(days, '2026-12-01', '2026-12-02', 'cumulative'));
    const daily = await text(await buildSupplierStatementPdf(days, '2026-12-01', '2026-12-02', 'daily'));
    expect(cumulative).toContain(payable);
    expect(daily).toContain(payable);
  });

  it('shows wastage money only in the summary, without pieces', async () => {
    const pdf = await text(await buildSupplierStatementPdf(days, '2026-12-01', '2026-12-02', 'cumulative'));
    expect(pdf).toContain('Less wastage');
    expect(pdf).not.toContain('pcs');
    expect(pdf).not.toContain('Total wastage');
    expect(pdf).not.toMatch(/\(Value\)/);
  });

  it('deducts what a paid day was paid with, even if its count changed since', async () => {
    const paid = { ...days[0], payment: { paymentId: 1, paidOn: '2026-12-03', paid: { supplyCost: 3000, porter: 200, wastage: 50, payable: 2750 } } };
    const pdf = await text(await buildSupplierStatementPdf([paid], '2026-12-01', '2026-12-01', 'cumulative'));
    expect(pdf).toContain('- Rs. 50)');
    expect(pdf).toContain('Rs. 2,750');
  });
});
