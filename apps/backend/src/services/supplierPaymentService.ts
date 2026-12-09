import { query, withTransaction } from '../db/pool.js';
import { roundMoney } from '../utils/pricing.js';
import { normalizeText } from '../utils/text.js';

/** One supplied item on a day, priced at what that day's order recorded. */
export interface SupplyLineInput {
  supplyItemId: number;
  displayName: string;
  orderedQty: number;
  /** Packets staff counted on arrival; null when the supply was not verified. */
  receivedQty: number | null;
  unitPrice: number;
}

/** Pieces thrown away at close for one item. */
export interface WastageLineInput {
  supplyItemId: number;
  displayName: string;
  wastagePieces: number;
  /** Packet price: the day's order price when the item was supplied that day, else the current price. */
  unitPrice: number;
  piecesPer: number;
}

export interface SupplyLine extends SupplyLineInput {
  /** Packets paid for: received when counted, otherwise ordered. */
  billedQty: number;
  lineTotal: number;
}

export interface WastageLine extends WastageLineInput {
  pricePerPiece: number;
  lineTotal: number;
}

export interface SupplierDayFigures {
  supplyCost: number;
  porter: number;
  wastage: number;
  /** supplyCost − porter − wastage. Negative when deductions exceed supply (a credit). */
  payable: number;
}

export interface SupplierDayPayment {
  paymentId: number;
  paidOn: string;
  /** Figures as they stood when the day was paid. */
  paid: SupplierDayFigures;
}

export interface SupplierDay extends SupplierDayFigures {
  orderDate: string;
  supplyLines: SupplyLine[];
  wastageLines: WastageLine[];
  payment: SupplierDayPayment | null;
  /** True for a paid day whose figures have changed since it was paid. */
  changedSincePaid: boolean;
}

export interface SupplierTotals extends SupplierDayFigures {
  paidAmount: number;
  pendingAmount: number;
  pendingDays: number;
  paidDays: number;
}

export interface SupplierPaymentsReport {
  from: string;
  to: string;
  days: SupplierDay[];
  totals: SupplierTotals;
  /** The latest day ever paid, to start the next statement from; null before the first payment. */
  lastPaidDate: string | null;
}

export interface SupplierPaymentSummary {
  id: number;
  paidOn: string;
  amount: number;
  note: string | null;
  fromDate: string;
  toDate: string;
  dayCount: number;
  hasReceipt: boolean;
  receiptFileName: string | null;
  createdByName: string;
  createdAt: string;
}

export interface ReceiptInput {
  fileName: string;
  mimeType: string;
  data: Buffer;
}

export interface Receipt {
  fileName: string;
  mimeType: string;
  dataBase64: string;
}

/**
 * The day's figures from its supply and wastage lines and the porter charge.
 *
 * Supply is billed on packets received when staff counted them, otherwise on
 * packets ordered. Wastage is priced per piece: the packet price divided by
 * the pieces in a packet (24 for momos, 1 for sauces).
 */
export function computeSupplierDay(
  supply: SupplyLineInput[],
  wastage: WastageLineInput[],
  porter: number,
): { figures: SupplierDayFigures; supplyLines: SupplyLine[]; wastageLines: WastageLine[] } {
  const supplyLines = supply.map((line) => {
    const billedQty = line.receivedQty ?? line.orderedQty;
    return { ...line, billedQty, lineTotal: roundMoney(billedQty * line.unitPrice) };
  });
  const wastageLines = wastage
    .filter((line) => line.wastagePieces > 0)
    .map((line) => {
      const piecesPer = line.piecesPer > 0 ? line.piecesPer : 1;
      const pricePerPiece = line.unitPrice / piecesPer;
      return {
        ...line,
        pricePerPiece: roundMoney(pricePerPiece),
        lineTotal: roundMoney(line.wastagePieces * pricePerPiece),
      };
    });

  const supplyCost = roundMoney(supplyLines.reduce((sum, l) => sum + l.lineTotal, 0));
  const wastageCost = roundMoney(wastageLines.reduce((sum, l) => sum + l.lineTotal, 0));
  const porterCost = roundMoney(porter);
  return {
    figures: {
      supplyCost,
      porter: porterCost,
      wastage: wastageCost,
      payable: roundMoney(supplyCost - porterCost - wastageCost),
    },
    supplyLines,
    wastageLines,
  };
}

function sameFigures(a: SupplierDayFigures, b: SupplierDayFigures): boolean {
  return a.supplyCost === b.supplyCost && a.porter === b.porter && a.wastage === b.wastage && a.payable === b.payable;
}

/**
 * Every day in [from, to] with something to settle — supply, porter or
 * wastage — or already paid, oldest first.
 */
/**
 * First day the statement covers. Millets Momo was paid in full up to
 * 30 Nov 2026; earlier days count as settled. Mirrors shared/src/supplier.ts.
 */
export const SUPPLIER_TRACKING_START = '2026-12-01';

export async function getSupplierDays(from: string, to: string): Promise<SupplierDay[]> {
  if (to < SUPPLIER_TRACKING_START) return [];
  if (from < SUPPLIER_TRACKING_START) from = SUPPLIER_TRACKING_START;
  const [supplyRows, verifyRows, wastageRows, porterRows, paidRows] = await Promise.all([
    query<{ order_date: string; supply_item_id: number; display_name: string; quantity: number; unit_price: number }>(
      `SELECT o.order_date, i.supply_item_id, si.display_name, i.quantity, i.unit_price
       FROM daily_supply_orders o
       JOIN daily_supply_order_items i ON i.order_id = o.id
       JOIN supply_items si ON si.id = i.supply_item_id
       WHERE o.order_date BETWEEN $1 AND $2
       ORDER BY o.order_date, CASE si.category WHEN 'momo_packet' THEN 1 WHEN 'sauce' THEN 2 ELSE 3 END, si.id`,
      [from, to],
    ),
    query<{ order_date: string; supply_item_id: number; actual_qty: number }>(
      `SELECT order_date, supply_item_id, actual_qty
       FROM supply_verifications WHERE order_date BETWEEN $1 AND $2`,
      [from, to],
    ),
    // The wasted item's price comes from that day's order when it was supplied
    // that day, so a later price change does not rewrite old days.
    query<{ order_date: string; supply_item_id: number; display_name: string; wastage_pieces: number; unit_price: number; pieces_per: number }>(
      `SELECT cs.order_date, cs.supply_item_id, si.display_name, cs.wastage_pieces,
              COALESCE(oi.unit_price, si.unit_price) AS unit_price, si.pieces_per
       FROM daily_closing_stock cs
       JOIN supply_items si ON si.id = cs.supply_item_id
       LEFT JOIN daily_supply_orders o ON o.order_date = cs.order_date
       LEFT JOIN daily_supply_order_items oi ON oi.order_id = o.id AND oi.supply_item_id = cs.supply_item_id
       WHERE cs.order_date BETWEEN $1 AND $2 AND cs.wastage_pieces > 0
       ORDER BY cs.order_date, CASE si.category WHEN 'momo_packet' THEN 1 WHEN 'sauce' THEN 2 ELSE 3 END, si.id`,
      [from, to],
    ),
    query<{ order_date: string; amount: number }>(
      'SELECT order_date, amount FROM supply_porter_charges WHERE order_date BETWEEN $1 AND $2',
      [from, to],
    ),
    query<{ order_date: string; payment_id: number; paid_on: string; supply_cost: number; porter: number; wastage: number; payable: number }>(
      `SELECT d.order_date, d.payment_id, p.paid_on, d.supply_cost, d.porter, d.wastage, d.payable
       FROM supplier_payment_days d JOIN supplier_payments p ON p.id = d.payment_id
       WHERE d.order_date BETWEEN $1 AND $2`,
      [from, to],
    ),
  ]);

  const received = new Map(verifyRows.map((r) => [`${r.order_date}|${r.supply_item_id}`, r.actual_qty]));
  const supplyByDate = new Map<string, SupplyLineInput[]>();
  for (const r of supplyRows) {
    const lines = supplyByDate.get(r.order_date) ?? [];
    lines.push({
      supplyItemId: r.supply_item_id,
      displayName: r.display_name,
      orderedQty: r.quantity,
      receivedQty: received.get(`${r.order_date}|${r.supply_item_id}`) ?? null,
      unitPrice: r.unit_price,
    });
    supplyByDate.set(r.order_date, lines);
  }
  const wastageByDate = new Map<string, WastageLineInput[]>();
  for (const r of wastageRows) {
    const lines = wastageByDate.get(r.order_date) ?? [];
    lines.push({
      supplyItemId: r.supply_item_id,
      displayName: r.display_name,
      wastagePieces: r.wastage_pieces,
      unitPrice: r.unit_price,
      piecesPer: r.pieces_per,
    });
    wastageByDate.set(r.order_date, lines);
  }
  const porterByDate = new Map(porterRows.map((r) => [r.order_date, r.amount]));
  const paidByDate = new Map(paidRows.map((r) => [r.order_date, r]));

  const dates = new Set<string>([
    ...supplyByDate.keys(),
    ...wastageByDate.keys(),
    ...porterByDate.keys(),
    ...paidByDate.keys(),
  ]);

  return [...dates].sort().map((orderDate) => {
    const { figures, supplyLines, wastageLines } = computeSupplierDay(
      supplyByDate.get(orderDate) ?? [],
      wastageByDate.get(orderDate) ?? [],
      porterByDate.get(orderDate) ?? 0,
    );
    const paidRow = paidByDate.get(orderDate);
    const payment: SupplierDayPayment | null = paidRow
      ? {
          paymentId: paidRow.payment_id,
          paidOn: paidRow.paid_on,
          paid: { supplyCost: paidRow.supply_cost, porter: paidRow.porter, wastage: paidRow.wastage, payable: paidRow.payable },
        }
      : null;
    return {
      orderDate,
      ...figures,
      supplyLines,
      wastageLines,
      payment,
      changedSincePaid: payment !== null && !sameFigures(payment.paid, figures),
    };
  });
}

/** Totals for a set of days. A paid day counts at the amount actually paid. */
export function totalSupplierDays(days: SupplierDay[]): SupplierTotals {
  const sum = (pick: (d: SupplierDay) => number) => roundMoney(days.reduce((s, d) => s + pick(d), 0));
  const paid = days.filter((d) => d.payment);
  const pending = days.filter((d) => !d.payment);
  return {
    supplyCost: sum((d) => d.supplyCost),
    porter: sum((d) => d.porter),
    wastage: sum((d) => d.wastage),
    payable: sum((d) => d.payable),
    paidAmount: roundMoney(paid.reduce((s, d) => s + d.payment!.paid.payable, 0)),
    pendingAmount: roundMoney(pending.reduce((s, d) => s + d.payable, 0)),
    paidDays: paid.length,
    pendingDays: pending.length,
  };
}

/** Days in a range with totals, for the admin page. */
export async function getReport(from: string, to: string): Promise<SupplierPaymentsReport> {
  const [days, last] = await Promise.all([
    getSupplierDays(from, to),
    query<{ last: string | null }>('SELECT MAX(order_date) AS last FROM supplier_payment_days'),
  ]);
  return { from, to, days, totals: totalSupplierDays(days), lastPaidDate: last[0]?.last ?? null };
}

export class SupplierPaymentError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

/**
 * Marks whole days as paid, freezing each day's figures. The amount is the sum
 * of the days' payable figures, so it always matches the statement.
 *
 * @throws SupplierPaymentError 400 for a day with nothing to settle, 409 for a day already paid.
 */
export async function recordPayment(
  dates: string[],
  paidOn: string,
  note: string | null,
  receipt: ReceiptInput | null,
  createdBy: number,
): Promise<SupplierPaymentSummary> {
  const unique = [...new Set(dates)].sort();
  const days = await getSupplierDays(unique[0], unique[unique.length - 1]);
  const byDate = new Map(days.map((d) => [d.orderDate, d]));

  const missing = unique.filter((d) => !byDate.has(d));
  if (missing.length > 0) {
    throw new SupplierPaymentError(`Nothing to pay on ${missing.join(', ')}`, 400);
  }
  const alreadyPaid = unique.filter((d) => byDate.get(d)!.payment);
  if (alreadyPaid.length > 0) {
    throw new SupplierPaymentError(`Already paid: ${alreadyPaid.join(', ')}`, 409);
  }

  const selected = unique.map((d) => byDate.get(d)!);
  const amount = roundMoney(selected.reduce((s, d) => s + d.payable, 0));

  try {
    const paymentId = await withTransaction(async (client) => {
      let receiptId: number | null = null;
      if (receipt) {
        const r = await client.query<{ id: number }>(
          `INSERT INTO supplier_payment_receipts (file_name, mime_type, size_bytes, data, created_by)
           VALUES ($1, $2, $3, $4, $5) RETURNING id`,
          [receipt.fileName, receipt.mimeType, receipt.data.length, receipt.data, createdBy],
        );
        receiptId = r.rows[0].id;
      }
      const p = await client.query<{ id: number }>(
        `INSERT INTO supplier_payments (paid_on, amount, note, receipt_id, created_by)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [paidOn, amount, normalizeText(note), receiptId, createdBy],
      );
      const id = p.rows[0].id;
      for (const d of selected) {
        await client.query(
          `INSERT INTO supplier_payment_days (order_date, payment_id, supply_cost, porter, wastage, payable)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [d.orderDate, id, d.supplyCost, d.porter, d.wastage, d.payable],
        );
      }
      return id;
    });
    return (await getPayment(paymentId))!;
  } catch (err: any) {
    // Another admin paid one of these days between the check and the insert.
    if (err?.code === '23505') throw new SupplierPaymentError('One of these days was just paid', 409);
    throw err;
  }
}

const SELECT_PAYMENTS = `
  SELECT p.id, p.paid_on, p.amount, p.note, p.created_at, u.display_name,
         r.file_name AS receipt_file_name,
         MIN(d.order_date) AS from_date, MAX(d.order_date) AS to_date, COUNT(d.order_date) AS day_count
  FROM supplier_payments p
  JOIN users u ON u.id = p.created_by
  LEFT JOIN supplier_payment_receipts r ON r.id = p.receipt_id
  LEFT JOIN supplier_payment_days d ON d.payment_id = p.id`;

const GROUP_PAYMENTS = 'GROUP BY p.id, p.paid_on, p.amount, p.note, p.created_at, u.display_name, r.file_name';

interface PaymentRow {
  id: number;
  paid_on: string;
  amount: number;
  note: string | null;
  created_at: Date;
  display_name: string;
  receipt_file_name: string | null;
  from_date: string;
  to_date: string;
  day_count: number;
}

function toSummary(row: PaymentRow): SupplierPaymentSummary {
  return {
    id: row.id,
    paidOn: row.paid_on,
    amount: row.amount,
    note: row.note,
    fromDate: row.from_date,
    toDate: row.to_date,
    dayCount: Number(row.day_count),
    hasReceipt: row.receipt_file_name !== null,
    receiptFileName: row.receipt_file_name,
    createdByName: row.display_name,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

export async function getPayment(id: number): Promise<SupplierPaymentSummary | null> {
  const rows = await query<PaymentRow>(`${SELECT_PAYMENTS} WHERE p.id = $1 ${GROUP_PAYMENTS}`, [id]);
  return rows[0] ? toSummary(rows[0]) : null;
}

/** Recent payments, newest first. */
export async function listPayments(limit = 30): Promise<SupplierPaymentSummary[]> {
  const rows = await query<PaymentRow>(
    `${SELECT_PAYMENTS} ${GROUP_PAYMENTS} ORDER BY p.paid_on DESC, p.id DESC LIMIT $1`,
    [limit],
  );
  return rows.map(toSummary);
}

/**
 * Undoes a payment recorded by mistake: its days return to pending and its
 * receipt is removed.
 *
 * @returns the deleted payment, or null if it did not exist.
 */
export async function deletePayment(id: number): Promise<SupplierPaymentSummary | null> {
  const payment = await getPayment(id);
  if (!payment) return null;
  await withTransaction(async (client) => {
    const r = await client.query<{ receipt_id: number | null }>(
      'DELETE FROM supplier_payments WHERE id = $1 RETURNING receipt_id',
      [id],
    );
    const receiptId = r.rows[0]?.receipt_id;
    if (receiptId) await client.query('DELETE FROM supplier_payment_receipts WHERE id = $1', [receiptId]);
  });
  return payment;
}

/** Attaches or replaces a payment's receipt. Returns null if the payment does not exist. */
export async function setReceipt(id: number, receipt: ReceiptInput, createdBy: number): Promise<SupplierPaymentSummary | null> {
  const found = await withTransaction(async (client) => {
    const p = await client.query<{ receipt_id: number | null }>(
      'SELECT receipt_id FROM supplier_payments WHERE id = $1 FOR UPDATE',
      [id],
    );
    if (p.rows.length === 0) return false;
    const r = await client.query<{ id: number }>(
      `INSERT INTO supplier_payment_receipts (file_name, mime_type, size_bytes, data, created_by)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [receipt.fileName, receipt.mimeType, receipt.data.length, receipt.data, createdBy],
    );
    await client.query('UPDATE supplier_payments SET receipt_id = $2 WHERE id = $1', [id, r.rows[0].id]);
    const old = p.rows[0].receipt_id;
    if (old) await client.query('DELETE FROM supplier_payment_receipts WHERE id = $1', [old]);
    return true;
  });
  return found ? getPayment(id) : null;
}

/**
 * A payment's receipt as base64. Sent inside JSON because the Functions
 * adapter returns every response body as UTF-8 text.
 */
export async function getReceipt(paymentId: number): Promise<Receipt | null> {
  const rows = await query<{ file_name: string; mime_type: string; data: Buffer }>(
    `SELECT r.file_name, r.mime_type, r.data
     FROM supplier_payments p JOIN supplier_payment_receipts r ON r.id = p.receipt_id
     WHERE p.id = $1`,
    [paymentId],
  );
  const row = rows[0];
  return row ? { fileName: row.file_name, mimeType: row.mime_type, dataBase64: row.data.toString('base64') } : null;
}

export interface PorterCharge {
  orderDate: string;
  amount: number | null;
  recordedByName: string | null;
  recordedAt: string | null;
}

/** The porter charge recorded for a day, or nulls when none. */
export async function getPorterCharge(date: string): Promise<PorterCharge> {
  const rows = await query<{ amount: number; display_name: string; recorded_at: Date }>(
    `SELECT c.amount, u.display_name, c.recorded_at
     FROM supply_porter_charges c JOIN users u ON u.id = c.recorded_by
     WHERE c.order_date = $1`,
    [date],
  );
  const row = rows[0];
  return {
    orderDate: date,
    amount: row ? row.amount : null,
    recordedByName: row ? row.display_name : null,
    recordedAt: row ? new Date(row.recorded_at).toISOString() : null,
  };
}

/** Records or replaces the day's porter charge; an amount of 0 clears it. */
export async function savePorterCharge(date: string, amount: number, userId: number): Promise<PorterCharge> {
  if (amount === 0) {
    await query('DELETE FROM supply_porter_charges WHERE order_date = $1', [date]);
  } else {
    await query(
      `INSERT INTO supply_porter_charges (order_date, amount, recorded_by)
       VALUES ($1, $2, $3)
       ON CONFLICT (order_date) DO UPDATE
         SET amount = EXCLUDED.amount, recorded_by = EXCLUDED.recorded_by, recorded_at = NOW()`,
      [date, amount, userId],
    );
  }
  return getPorterCharge(date);
}
