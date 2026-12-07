import express from 'express';
import {
  acceptOrder,
  listRestaurantOrders,
  rejectOrder,
  rejectOrderSchema,
  updateRestaurantOrderStatus,
  updateRestaurantOrderStatusSchema,
} from '../controllers/restaurantOrderController.js';
import { authenticateUser, authorizeRoles } from '../middleware/auth.js';
import { validateRequest } from '../middleware/validateRequest.js';
import { ROLES } from '../utils/constants.js';

const router = express.Router();

router.use(authenticateUser, authorizeRoles(ROLES.RESTAURANT));

router.get('/', listRestaurantOrders);
router.patch('/:id/accept', acceptOrder);
router.patch('/:id/reject', validateRequest({ body: rejectOrderSchema }), rejectOrder);
router.patch(
  '/:id/status',
  validateRequest({ body: updateRestaurantOrderStatusSchema }),
  updateRestaurantOrderStatus
);

export default router;
