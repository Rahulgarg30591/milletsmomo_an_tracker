import { Request, Response, NextFunction } from 'express';
import type { z } from 'zod';
import {
  getSupplierReportSchema,
  recordPaymentSchema,
  paymentIdSchema,
  receiptSchema,
  getPorterSchema,
  savePorterSchema,
  decodeReceipt,
} from '../validators/supplierPaymentValidators.js';
import * as supplierPaymentService from '../services/supplierPaymentService.js';
import type { ReceiptInput, SupplierPaymentSummary } from '../services/supplierPaymentService.js';
import * as staffLogService from '../services/staffLogService.js';
import { notifyAdmins, isStaffActor } from '../services/notificationService.js';

function badRequest(res: Response, err: any): void {
  res.status(400).json({ error: err.errors?.[0]?.message ?? 'Invalid input', details: err.errors });
}

function toReceiptInput(raw: z.infer<typeof receiptSchema>): ReceiptInput | string {
  const decoded = decodeReceipt(raw);
  if ('error' in decoded) return decoded.error;
  return { fileName: raw.fileName, mimeType: raw.mimeType, data: decoded.data };
}

async function logPayment(
  payment: SupplierPaymentSummary,
  action: 'pay' | 'undo' | 'receipt',
  userId: number,
): Promise<void> {
  const range = payment.fromDate === payment.toDate ? payment.fromDate : `${payment.fromDate} to ${payment.toDate}`;
  const details = {
    pay: `Supplier paid ₹${payment.amount.toFixed(2)} for ${range}`,
    undo: `Supplier payment undone: ₹${payment.amount.toFixed(2)} for ${range}`,
    receipt: `Supplier payment receipt attached for ${range}`,
  }[action];
  try {
    await staffLogService.createLog(payment.paidOn, 'supplier_payment', userId, details, {
      action,
      paymentId: payment.id,
      amount: payment.amount,
      fromDate: payment.fromDate,
      toDate: payment.toDate,
    });
  } catch {
    // Log failure should not block the payment itself
  }
}

/** Days in a range with their figures and paid status, plus totals. */
export async function getReport(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { from, to } = getSupplierReportSchema.parse(req.query);
    res.json(await supplierPaymentService.getReport(from, to));
  } catch (err: any) {
    if (err.name === 'ZodError') return badRequest(res, err);
    next(err);
  }
}

export async function listPayments(_req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    res.json({ payments: await supplierPaymentService.listPayments() });
  } catch (err) {
    next(err);
  }
}

/** Marks whole days as paid, with an optional receipt. */
export async function recordPayment(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { dates, paidOn, note, receipt } = recordPaymentSchema.parse(req.body);
    let receiptInput: ReceiptInput | null = null;
    if (receipt) {
      const decoded = toReceiptInput(receipt);
      if (typeof decoded === 'string') {
        res.status(400).json({ error: decoded });
        return;
      }
      receiptInput = decoded;
    }
    const userId = req.user!.id;
    const payment = await supplierPaymentService.recordPayment(dates, paidOn, note, receiptInput, userId);
    await logPayment(payment, 'pay', userId);
    res.status(201).json(payment);
  } catch (err: any) {
    if (err.name === 'ZodError') return badRequest(res, err);
    next(err);
  }
}

export async function deletePayment(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { id } = paymentIdSchema.parse(req.params);
    const payment = await supplierPaymentService.deletePayment(id);
    if (!payment) {
      res.status(404).json({ error: 'Payment not found' });
      return;
    }
    await logPayment(payment, 'undo', req.user!.id);
    res.json(payment);
  } catch (err: any) {
    if (err.name === 'ZodError') return badRequest(res, err);
    next(err);
  }
}

export async function getReceipt(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { id } = paymentIdSchema.parse(req.params);
    const receipt = await supplierPaymentService.getReceipt(id);
    if (!receipt) {
      res.status(404).json({ error: 'No receipt for this payment' });
      return;
    }
    res.json(receipt);
  } catch (err: any) {
    if (err.name === 'ZodError') return badRequest(res, err);
    next(err);
  }
}

export async function setReceipt(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { id } = paymentIdSchema.parse(req.params);
    const decoded = toReceiptInput(receiptSchema.parse(req.body));
    if (typeof decoded === 'string') {
      res.status(400).json({ error: decoded });
      return;
    }
    const userId = req.user!.id;
    const payment = await supplierPaymentService.setReceipt(id, decoded, userId);
    if (!payment) {
      res.status(404).json({ error: 'Payment not found' });
      return;
    }
    await logPayment(payment, 'receipt', userId);
    res.json(payment);
  } catch (err: any) {
    if (err.name === 'ZodError') return badRequest(res, err);
    next(err);
  }
}

/** Staff and admin: the porter charge for a day. */
export async function getPorter(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { date } = getPorterSchema.parse(req.query);
    res.json(await supplierPaymentService.getPorterCharge(date));
  } catch (err: any) {
    if (err.name === 'ZodError') return badRequest(res, err);
    next(err);
  }
}

/** Staff and admin: record the porter paid to bring the day's supply. */
export async function savePorter(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { orderDate, amount } = savePorterSchema.parse(req.body);
    const user = req.user!;
    const result = await supplierPaymentService.savePorterCharge(orderDate, amount, user.id);
    const details = amount === 0 ? 'Cleared porter charge' : `Recorded porter charge ₹${amount}`;
    try {
      await staffLogService.createLog(orderDate, 'porter_charge', user.id, details, { orderDate, amount });
    } catch {
      // Log failure should not block the save
    }
    if (isStaffActor(user.role)) {
      await notifyAdmins({
        title: 'Porter charge saved',
        body: `${user.displayName}: ${details.toLowerCase()} for ${orderDate}`,
        url: '/admin/supplier-payments',
        tag: `porter-${orderDate}`,
      });
    }
    res.json(result);
  } catch (err: any) {
    if (err.name === 'ZodError') return badRequest(res, err);
    next(err);
  }
}
