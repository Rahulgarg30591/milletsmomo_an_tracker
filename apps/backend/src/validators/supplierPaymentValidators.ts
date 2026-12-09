import { z } from 'zod';
import { dateRegex } from './common.js';

/** Longest range the page can ask for, to keep one request bounded. */
export const MAX_RANGE_DAYS = 120;

/** Largest receipt accepted, after decoding. The page shrinks photos well below this. */
export const MAX_RECEIPT_BYTES = 2 * 1024 * 1024;

export const RECEIPT_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'] as const;

const date = z.string().regex(dateRegex, 'Invalid date format (YYYY-MM-DD)');

function daysBetween(from: string, to: string): number {
  return (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
}

export const getSupplierReportSchema = z
  .object({ from: date, to: date })
  .refine((r) => r.from <= r.to, 'From must be on or before To')
  .refine((r) => daysBetween(r.from, r.to) < MAX_RANGE_DAYS, `Choose a range of at most ${MAX_RANGE_DAYS} days`);

export const receiptSchema = z.object({
  fileName: z.string().trim().min(1).max(200),
  mimeType: z.enum(RECEIPT_MIME_TYPES),
  // base64 of MAX_RECEIPT_BYTES is 4/3 as long, plus padding.
  dataBase64: z.string().min(1).max(Math.ceil((MAX_RECEIPT_BYTES * 4) / 3) + 4),
});

export const recordPaymentSchema = z.object({
  dates: z.array(date).min(1, 'Select at least one day').max(MAX_RANGE_DAYS),
  paidOn: date,
  note: z.string().max(500, 'Note is too long').nullable().default(null),
  receipt: receiptSchema.nullable().default(null),
});

export const paymentIdSchema = z.object({
  id: z.coerce.number().int().positive(),
});

export const getPorterSchema = z.object({ date });

export const savePorterSchema = z.object({
  orderDate: date,
  // A porter trip costs a few hundred rupees; the ceiling catches a slipped digit.
  amount: z.number().min(0, 'Enter ₹0 or more').max(5000, 'Porter charge looks too high'),
});

const SIGNATURES: Record<(typeof RECEIPT_MIME_TYPES)[number], (b: Buffer) => boolean> = {
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/png': (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/webp': (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP',
  'application/pdf': (b) => b.subarray(0, 5).toString('latin1') === '%PDF-',
};

/**
 * Decodes a receipt and checks its size and that its bytes really are the
 * declared type, so a renamed file is refused.
 *
 * @returns the decoded bytes, or an error message for the user.
 */
export function decodeReceipt(receipt: z.infer<typeof receiptSchema>): { data: Buffer } | { error: string } {
  const data = Buffer.from(receipt.dataBase64, 'base64');
  if (data.length === 0) return { error: 'Receipt file is empty' };
  if (data.length > MAX_RECEIPT_BYTES) return { error: 'Receipt must be 2 MB or smaller' };
  if (!SIGNATURES[receipt.mimeType](data)) return { error: 'Receipt must be a JPG, PNG, WebP image or a PDF' };
  return { data };
}
