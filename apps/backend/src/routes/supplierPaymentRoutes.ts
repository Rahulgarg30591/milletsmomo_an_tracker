import express, { Router } from 'express';
import { authMiddleware, requireRole } from '../middleware/authMiddleware.js';
import {
  getReport,
  listPayments,
  recordPayment,
  deletePayment,
  getReceipt,
  setReceipt,
} from '../controllers/supplierPaymentController.js';

const router = Router();

/** Receipts ride in the JSON body as base64; parsed only once the caller is a signed-in admin. */
const receiptJson = express.json({ limit: '3mb' });

router.get('/supplier-payments/days', authMiddleware, requireRole('admin'), getReport);
router.get('/supplier-payments', authMiddleware, requireRole('admin'), listPayments);
router.post('/supplier-payments', authMiddleware, requireRole('admin'), receiptJson, recordPayment);
router.delete('/supplier-payments/:id', authMiddleware, requireRole('admin'), deletePayment);
router.get('/supplier-payments/:id/receipt', authMiddleware, requireRole('admin'), getReceipt);
router.put('/supplier-payments/:id/receipt', authMiddleware, requireRole('admin'), receiptJson, setReceipt);

export default router;
