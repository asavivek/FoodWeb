import express from 'express';
import {
  cancelOrder,
  cancelOrderSchema,
  createOrder,
  createOrderSchema,
  getOrderById,
  listMyOrders,
  reorderPastOrder,
} from '../controllers/orderController.js';
import { authenticateUser, authorizeRoles } from '../middleware/auth.js';
import { validateRequest } from '../middleware/validateRequest.js';
import { ROLES } from '../utils/constants.js';

const router = express.Router();

router.use(authenticateUser);

router.post(
  '/',
  authorizeRoles(ROLES.CUSTOMER),
  validateRequest({ body: createOrderSchema }),
  createOrder
);
router.get('/', authorizeRoles(ROLES.CUSTOMER), listMyOrders);
router.get('/:id', getOrderById);
router.post('/:id/reorder', authorizeRoles(ROLES.CUSTOMER), reorderPastOrder);
router.patch(
  '/:id/cancel',
  authorizeRoles(ROLES.CUSTOMER),
  validateRequest({ body: cancelOrderSchema }),
  cancelOrder
);

export default router;
