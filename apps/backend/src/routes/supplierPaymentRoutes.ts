import { Router } from 'express';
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

router.get('/supplier-payments/days', authMiddleware, requireRole('admin'), getReport);
router.get('/supplier-payments', authMiddleware, requireRole('admin'), listPayments);
router.post('/supplier-payments', authMiddleware, requireRole('admin'), recordPayment);
router.delete('/supplier-payments/:id', authMiddleware, requireRole('admin'), deletePayment);
router.get('/supplier-payments/:id/receipt', authMiddleware, requireRole('admin'), getReceipt);
router.put('/supplier-payments/:id/receipt', authMiddleware, requireRole('admin'), setReceipt);

export default router;
