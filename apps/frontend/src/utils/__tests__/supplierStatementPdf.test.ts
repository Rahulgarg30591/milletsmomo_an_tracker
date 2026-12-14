import { describe, it, expect } from 'vitest';
import type { SupplierDay } from '../../api/supplierPaymentApi';
import { buildSupplierStatementPdf, pdfMoney, statementFigures, statementFileName } from '../supplierStatementPdf';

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
