import express from 'express';
import {
  createPaymentOrder,
  createPaymentOrderSchema,
  getPaymentConfigStatus,
  handleRazorpayWebhook,
  processRefund,
  refundRequestSchema,
  refundSchema,
  requestCustomerRefund,
  verifyPayment,
  verifyPaymentSchema,
} from '../controllers/paymentController.js';
import { authenticateUser, authorizeRoles } from '../middleware/auth.js';
import { validateRequest } from '../middleware/validateRequest.js';
import { ROLES } from '../utils/constants.js';

const router = express.Router();

router.get('/config-status', getPaymentConfigStatus);
router.post('/webhook', handleRazorpayWebhook);

router.post(
  '/create-order',
  authenticateUser,
  authorizeRoles(ROLES.CUSTOMER),
  validateRequest({ body: createPaymentOrderSchema }),
  createPaymentOrder
);
router.post(
  '/verify',
  authenticateUser,
  authorizeRoles(ROLES.CUSTOMER),
  validateRequest({ body: verifyPaymentSchema }),
  verifyPayment
);
router.post(
  '/refund-request',
  authenticateUser,
  authorizeRoles(ROLES.CUSTOMER),
  validateRequest({ body: refundRequestSchema }),
  requestCustomerRefund
);
router.post(
  '/refund',
  authenticateUser,
  authorizeRoles(ROLES.ADMIN),
  validateRequest({ body: refundSchema }),
  processRefund
);

export default router;
