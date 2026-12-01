import { z } from 'zod';
import { dateRegex } from './common.js';

/** Walk-in or Zomato; a Zomato order is paid by Zomato later, so its payment is 'zomato'. */
const sourceFields = {
  source: z.enum(['walk_in', 'zomato']).optional().default('walk_in'),
  zomatoRef: z.string().trim().max(20).nullable().optional(),
};

/** 'zomato' payment belongs to Zomato orders only. */
const zomatoPaymentOnlyForZomato = (d: { source: string; paymentMethod: string }) =>
  d.source === 'zomato' || d.paymentMethod !== 'zomato';

export const createOrderSchema = z.object({
  orderDate: z.string().regex(dateRegex, 'Invalid date format (YYYY-MM-DD)'),
  orderType: z.enum(['dine', 'pack']),
  paymentMethod: z.enum(['cash', 'upi', 'split', 'pending', 'zomato']),
  ...sourceFields,
  cashAmount: z.number().min(0).optional(),
  upiAmount: z.number().min(0).optional(),
  comment: z.string().max(500).nullable().optional(),
  items: z
    .array(
      z.object({
        menuItemId: z.number().int().positive(),
        quantity: z.number().int().positive(),
        isHalf: z.boolean().optional().default(false),
      }),
    )
    .min(1, 'At least one item is required'),
}).refine(zomatoPaymentOnlyForZomato, { message: 'Zomato payment is only for Zomato orders', path: ['paymentMethod'] });

export const completeOrderSchema = z.object({
  paymentMethod: z.enum(['cash', 'upi', 'split']).optional(),
  cashAmount: z.number().min(0).optional(),
  upiAmount: z.number().min(0).optional(),
});

export const updateOrderSchema = z.object({
  orderType: z.enum(['dine', 'pack']),
  paymentMethod: z.enum(['cash', 'upi', 'split', 'pending', 'zomato']),
  ...sourceFields,
  cashAmount: z.number().min(0).optional(),
  upiAmount: z.number().min(0).optional(),
  comment: z.string().max(500).nullable().optional(),
  items: z
    .array(
      z.object({
        menuItemId: z.number().int().positive(),
        quantity: z.number().int().positive(),
        isHalf: z.boolean().optional().default(false),
      }),
    )
    .min(1, 'At least one item is required'),
}).refine(zomatoPaymentOnlyForZomato, { message: 'Zomato payment is only for Zomato orders', path: ['paymentMethod'] });

export const dateQuerySchema = z.object({
  date: z.string().regex(dateRegex, 'Invalid date format (YYYY-MM-DD)'),
  endDate: z.string().regex(dateRegex, 'Invalid date format (YYYY-MM-DD)').optional(),
});
