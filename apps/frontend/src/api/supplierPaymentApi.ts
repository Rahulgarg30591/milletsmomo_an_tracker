import { client } from './client';

export interface SupplierFigures {
  supplyCost: number;
  porter: number;
  wastage: number;
  /** supplyCost − porter − wastage. */
  payable: number;
}

export interface SupplierSupplyLine {
  supplyItemId: number;
  displayName: string;
  orderedQty: number;
  receivedQty: number | null;
  unitPrice: number;
  billedQty: number;
  lineTotal: number;
}

export interface SupplierWastageLine {
  supplyItemId: number;
  displayName: string;
  wastagePieces: number;
  unitPrice: number;
  piecesPer: number;
  pricePerPiece: number;
  lineTotal: number;
}

/** A porter expense counted against a supply day, as staff wrote it. */
export interface SupplierPorterLine {
  expenseId: number;
  description: string;
  amount: number;
  /** Day the expense was entered; differs for "Porter 29/11" entered on the 30th. */
  enteredOn: string;
}

export interface SupplierDay extends SupplierFigures {
  orderDate: string;
  porterLines: SupplierPorterLine[];
  supplyLines: SupplierSupplyLine[];
  wastageLines: SupplierWastageLine[];
  payment: { paymentId: number; paidOn: string; paid: SupplierFigures } | null;
  changedSincePaid: boolean;
}

export interface SupplierTotals extends SupplierFigures {
  paidAmount: number;
  pendingAmount: number;
  paidDays: number;
  pendingDays: number;
}

export interface SupplierReport {
  from: string;
  to: string;
  days: SupplierDay[];
  totals: SupplierTotals;
  lastPaidDate: string | null;
}

export interface SupplierPayment {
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

export interface ReceiptUpload {
  fileName: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';
  dataBase64: string;
}

export async function getSupplierReport(from: string, to: string): Promise<SupplierReport> {
  const res = await client.get<SupplierReport>('/admin/supplier-payments/days', { params: { from, to } });
  return res.data;
}

export async function listSupplierPayments(): Promise<SupplierPayment[]> {
  const res = await client.get<{ payments: SupplierPayment[] }>('/admin/supplier-payments');
  return res.data.payments;
}

export async function recordSupplierPayment(data: {
  dates: string[];
  paidOn: string;
  note: string | null;
  receipt: ReceiptUpload | null;
}): Promise<SupplierPayment> {
  const res = await client.post<SupplierPayment>('/admin/supplier-payments', data);
  return res.data;
}

export async function deleteSupplierPayment(id: number): Promise<SupplierPayment> {
  const res = await client.delete<SupplierPayment>(`/admin/supplier-payments/${id}`);
  return res.data;
}

export async function getSupplierReceipt(id: number): Promise<ReceiptUpload> {
  const res = await client.get<ReceiptUpload>(`/admin/supplier-payments/${id}/receipt`);
  return res.data;
}

export async function setSupplierReceipt(id: number, receipt: ReceiptUpload): Promise<SupplierPayment> {
  const res = await client.put<SupplierPayment>(`/admin/supplier-payments/${id}/receipt`, receipt);
  return res.data;
}
