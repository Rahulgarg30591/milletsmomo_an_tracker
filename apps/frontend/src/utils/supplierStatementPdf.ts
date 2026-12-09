import type { SupplierDay } from '../api/supplierPaymentApi';
import { toDDMMMYYYY } from './dayDetails';

/** One row of the statement: the frozen figures for a paid day, live ones otherwise. */
export function statementFigures(day: SupplierDay) {
  return day.payment ? day.payment.paid : day;
}

/**
 * Money for the PDF. The built-in PDF fonts have no ₹ glyph, so amounts are
 * written as "Rs. 2,700" there.
 */
export function pdfMoney(n: number): string {
  const sign = n < 0 ? '-' : '';
  return `${sign}Rs. ${Math.abs(n).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

export function statementFileName(from: string, to: string): string {
  return `supplier-statement_${from}_to_${to}.pdf`;
}

/**
 * Builds the supplier statement PDF for the given days: one row per day with
 * supply, porter, wastage and payable, and the totals at the bottom.
 * jsPDF is loaded only here, so it stays out of the main bundle.
 */
export async function buildSupplierStatementPdf(days: SupplierDay[], from: string, to: string): Promise<Blob> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 15;
  const right = pageW - margin;

  // Column right edges for the numbers; the date column is left-aligned.
  const cols = { date: margin + 2, supply: 95, porter: 125, wastage: 155, payable: right - 2 };
  const rowH = 8;

  let y = margin + 4;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.text('Supplier Statement', margin, y);
  y += 7;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(90);
  doc.text('Millets Momo franchise outlet  ·  payable to Millets Momo', margin, y);
  y += 5;
  doc.text(`Period: ${toDDMMMYYYY(from)} to ${toDDMMMYYYY(to)}`, margin, y);
  doc.text(`Generated: ${toDDMMMYYYY(new Date().toISOString().slice(0, 10))}`, right, y, { align: 'right' });
  doc.setTextColor(0);
  y += 8;

  const header = () => {
    doc.setFillColor(240, 240, 240);
    doc.rect(margin, y - 5.5, right - margin, rowH, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.text('Date', cols.date, y);
    doc.text('Supply', cols.supply, y, { align: 'right' });
    doc.text('Porter', cols.porter, y, { align: 'right' });
    doc.text('Wastage', cols.wastage, y, { align: 'right' });
    doc.text('Payable', cols.payable, y, { align: 'right' });
    doc.setFont('helvetica', 'normal');
    y += rowH;
  };
  header();

  const totals = { supplyCost: 0, porter: 0, wastage: 0, payable: 0 };
  for (const day of days) {
    if (y > pageH - margin - 30) {
      doc.addPage();
      y = margin + 4;
      header();
    }
    const f = statementFigures(day);
    totals.supplyCost += f.supplyCost;
    totals.porter += f.porter;
    totals.wastage += f.wastage;
    totals.payable += f.payable;

    doc.text(toDDMMMYYYY(day.orderDate), cols.date, y);
    doc.text(pdfMoney(f.supplyCost), cols.supply, y, { align: 'right' });
    doc.text(f.porter ? `- ${pdfMoney(f.porter)}` : '-', cols.porter, y, { align: 'right' });
    doc.text(f.wastage ? `- ${pdfMoney(f.wastage)}` : '-', cols.wastage, y, { align: 'right' });
    doc.text(pdfMoney(f.payable), cols.payable, y, { align: 'right' });
    doc.setDrawColor(225);
    doc.line(margin, y + 2.5, right, y + 2.5);
    y += rowH;
  }

  const round = (n: number) => Math.round(n * 100) / 100;
  doc.setDrawColor(0);
  doc.setLineWidth(0.4);
  doc.line(margin, y - 4, right, y - 4);
  doc.setFont('helvetica', 'bold');
  doc.text(`Total (${days.length} ${days.length === 1 ? 'day' : 'days'})`, cols.date, y + 1);
  doc.text(pdfMoney(round(totals.supplyCost)), cols.supply, y + 1, { align: 'right' });
  doc.text(totals.porter ? `- ${pdfMoney(round(totals.porter))}` : '-', cols.porter, y + 1, { align: 'right' });
  doc.text(totals.wastage ? `- ${pdfMoney(round(totals.wastage))}` : '-', cols.wastage, y + 1, { align: 'right' });
  doc.text(pdfMoney(round(totals.payable)), cols.payable, y + 1, { align: 'right' });
  y += 14;

  doc.setFillColor(255, 243, 224);
  doc.rect(margin, y - 7, right - margin, 13, 'F');
  doc.setFontSize(13);
  doc.text('Amount payable', margin + 3, y + 1);
  doc.text(pdfMoney(round(totals.payable)), right - 3, y + 1, { align: 'right' });
  y += 13;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(110);
  doc.text(
    'Payable = supply cost - porter (paid by the outlet, reimbursed) - wastage (wasted pieces at packet price / 24).',
    margin,
    y,
  );
  return doc.output('blob');
}

/**
 * Hands the PDF to Android's share sheet (WhatsApp and the rest) when the
 * browser can share files, and downloads it otherwise.
 *
 * @returns 'shared', 'downloaded', or 'cancelled' when the share sheet was dismissed.
 */
export async function shareOrDownloadPdf(blob: Blob, fileName: string): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const file = new File([blob], fileName, { type: 'application/pdf' });
  if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: 'Supplier statement' });
      return 'shared';
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return 'cancelled';
      // Fall through to a download if sharing failed for another reason.
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return 'downloaded';
}
