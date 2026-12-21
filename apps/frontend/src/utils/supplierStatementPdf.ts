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

/** How wastage appears on the statement: a deduction on each day, or one total per item for the period. */
export type WastageMode = 'daily' | 'cumulative';

export function statementFileName(from: string, to: string, mode: WastageMode = 'daily'): string {
  return `supplier-statement_${from}_to_${to}${mode === 'cumulative' ? '_wastage-totals' : ''}.pdf`;
}

/** One item's wastage over the period. */
export interface WastageTotal {
  supplyItemId: number;
  name: string;
  pieces: number;
  piecesPer: number;
  value: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** "Veg Momos (24 Pcs)" → "Veg Momos". */
function itemName(displayName: string): string {
  return displayName.replace(/\s*\(\d+\s*Pcs\)/i, '').trim();
}

/**
 * Wastage added up per item across the days, oldest item order kept. Value is
 * each day's pieces at that day's price, so a price change mid-period is right.
 */
export function summarizeWastage(days: SupplierDay[]): WastageTotal[] {
  const byItem = new Map<number, WastageTotal>();
  for (const day of days) {
    for (const l of day.wastageLines) {
      const t = byItem.get(l.supplyItemId) ?? {
        supplyItemId: l.supplyItemId,
        name: itemName(l.displayName),
        pieces: 0,
        piecesPer: l.piecesPer > 0 ? l.piecesPer : 1,
        value: 0,
      };
      t.pieces += l.wastagePieces;
      t.value = round2(t.value + l.lineTotal);
      byItem.set(l.supplyItemId, t);
    }
  }
  return [...byItem.values()];
}

/**
 * Wasted quantity in packets, as the supplier counts it: 36 momo pieces is
 * "1.5 pkt (36 pcs)"; an item sold by the packet is just "2 pkt".
 */
export function formatPackets(pieces: number, piecesPer: number): string {
  const packets = round2(pieces / (piecesPer > 0 ? piecesPer : 1));
  const pkt = `${packets.toLocaleString('en-IN', { maximumFractionDigits: 2 })} pkt`;
  return piecesPer > 1 ? `${pkt} (${pieces} pcs)` : pkt;
}

/**
 * Builds the supplier statement PDF for the given days. In 'daily' mode each
 * day row carries its own wastage; in 'cumulative' mode the day rows show
 * supply less porter, and wastage follows as one total per item in packets.
 * The amount payable is the same either way.
 * jsPDF is loaded only here, so it stays out of the main bundle.
 */
export async function buildSupplierStatementPdf(
  days: SupplierDay[],
  from: string,
  to: string,
  mode: WastageMode = 'daily',
): Promise<Blob> {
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

  if (mode === 'cumulative') {
    cumulativeBody(doc, days, { margin, right, pageH, y });
    return doc.output('blob');
  }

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

type Doc = InstanceType<typeof import('jspdf').jsPDF>;

/** Day rows of supply less porter, then the period's wastage per item, then the summary. */
function cumulativeBody(doc: Doc, days: SupplierDay[], at: { margin: number; right: number; pageH: number; y: number }) {
  const { margin, right, pageH } = at;
  let y = at.y;
  const rowH = 8;
  const cols = { date: margin + 2, supply: 105, porter: 145, net: right - 2 };
  const ensureRoom = (needed: number, onNewPage?: () => void) => {
    if (y > pageH - margin - needed) {
      doc.addPage();
      y = margin + 4;
      onNewPage?.();
    }
  };
  const band = (labels: [string, number, 'left' | 'right'][]) => {
    doc.setFillColor(240, 240, 240);
    doc.rect(margin, y - 5.5, right - margin, rowH, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    for (const [text, x, align] of labels) doc.text(text, x, y, { align });
    doc.setFont('helvetica', 'normal');
    y += rowH;
  };
  const dayHeader = () =>
    band([['Date', cols.date, 'left'], ['Supply', cols.supply, 'right'], ['Porter', cols.porter, 'right'], ['Supply - Porter', cols.net, 'right']]);
  dayHeader();

  const totals = { supplyCost: 0, porter: 0, wastage: 0, payable: 0 };
  for (const day of days) {
    ensureRoom(30, dayHeader);
    const f = statementFigures(day);
    totals.supplyCost += f.supplyCost;
    totals.porter += f.porter;
    totals.wastage += f.wastage;
    totals.payable += f.payable;
    doc.text(toDDMMMYYYY(day.orderDate), cols.date, y);
    doc.text(pdfMoney(f.supplyCost), cols.supply, y, { align: 'right' });
    doc.text(f.porter ? `- ${pdfMoney(f.porter)}` : '-', cols.porter, y, { align: 'right' });
    doc.text(pdfMoney(round2(f.supplyCost - f.porter)), cols.net, y, { align: 'right' });
    doc.setDrawColor(225);
    doc.line(margin, y + 2.5, right, y + 2.5);
    y += rowH;
  }
  doc.setDrawColor(0);
  doc.setLineWidth(0.4);
  doc.line(margin, y - 4, right, y - 4);
  doc.setFont('helvetica', 'bold');
  doc.text(`Total (${days.length} ${days.length === 1 ? 'day' : 'days'})`, cols.date, y + 1);
  doc.text(pdfMoney(round2(totals.supplyCost)), cols.supply, y + 1, { align: 'right' });
  doc.text(totals.porter ? `- ${pdfMoney(round2(totals.porter))}` : '-', cols.porter, y + 1, { align: 'right' });
  doc.text(pdfMoney(round2(totals.supplyCost - totals.porter)), cols.net, y + 1, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setLineWidth(0.2);
  y += 14;

  // Wastage for the whole period, per item.
  const items = summarizeWastage(days);
  const wCols = { item: margin + 2, qty: 140, value: right - 2 };
  const wasteHeader = () => band([['Wastage in this period', wCols.item, 'left'], ['Quantity', wCols.qty, 'right'], ['Value', wCols.value, 'right']]);
  ensureRoom(40);
  wasteHeader();
  if (items.length === 0) {
    doc.setTextColor(110);
    doc.text('No wastage', wCols.item, y);
    doc.setTextColor(0);
    y += rowH;
  }
  for (const item of items) {
    ensureRoom(30, wasteHeader);
    doc.text(item.name, wCols.item, y);
    doc.text(formatPackets(item.pieces, item.piecesPer), wCols.qty, y, { align: 'right' });
    doc.text(`- ${pdfMoney(item.value)}`, wCols.value, y, { align: 'right' });
    doc.setDrawColor(225);
    doc.line(margin, y + 2.5, right, y + 2.5);
    y += rowH;
  }
  // A paid day keeps the wastage it was paid at; if its count changed since,
  // the item lines no longer add up to it, so the difference is shown.
  const adjustment = round2(totals.wastage - items.reduce((s, i) => s + i.value, 0));
  if (Math.abs(adjustment) >= 0.01) {
    ensureRoom(30, wasteHeader);
    doc.text('Adjustment: paid days, at the wastage they were paid with', wCols.item, y);
    doc.text(`${adjustment > 0 ? '- ' : '+ '}${pdfMoney(Math.abs(adjustment))}`, wCols.value, y, { align: 'right' });
    y += rowH;
  }
  doc.setDrawColor(0);
  doc.setLineWidth(0.4);
  doc.line(margin, y - 4, right, y - 4);
  doc.setFont('helvetica', 'bold');
  doc.text('Total wastage', wCols.item, y + 1);
  doc.text(totals.wastage ? `- ${pdfMoney(round2(totals.wastage))}` : '-', wCols.value, y + 1, { align: 'right' });
  doc.setLineWidth(0.2);
  y += 14;

  // Summary.
  ensureRoom(45);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10.5);
  const line = (label: string, value: string) => {
    doc.text(label, margin + 3, y);
    doc.text(value, right - 3, y, { align: 'right' });
    y += 6.5;
  };
  line('Supply', pdfMoney(round2(totals.supplyCost)));
  line('Less porter (paid by the outlet)', `- ${pdfMoney(round2(totals.porter))}`);
  line('Less wastage', `- ${pdfMoney(round2(totals.wastage))}`);
  y += 4;
  doc.setFillColor(255, 243, 224);
  doc.rect(margin, y - 7, right - margin, 13, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('Amount payable', margin + 3, y + 1);
  doc.text(pdfMoney(round2(totals.payable)), right - 3, y + 1, { align: 'right' });
  y += 13;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(110);
  doc.text('Wastage is counted in pieces and shown in packets; its value is pieces at the packet price per piece.', margin, y);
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
