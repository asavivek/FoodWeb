import express from 'express';
import {
  addCartItem,
  addToCartSchema,
  applyCartCoupon,
  clearCart,
  getCart,
  removeCartCoupon,
  removeCartItem,
  updateCartItemQuantity,
  updateCartItemSchema,
} from '../controllers/cartController.js';
import { authenticateUser, authorizeRoles } from '../middleware/auth.js';
import { validateRequest } from '../middleware/validateRequest.js';
import { ROLES } from '../utils/constants.js';

const router = express.Router();

router.use(authenticateUser, authorizeRoles(ROLES.CUSTOMER));

router.get('/', getCart);
router.post('/items', validateRequest({ body: addToCartSchema }), addCartItem);
router.patch('/items/:id', validateRequest({ body: updateCartItemSchema }), updateCartItemQuantity);
router.delete('/items/:id', removeCartItem);
router.delete('/', clearCart);
router.post('/coupon', applyCartCoupon);
router.delete('/coupon', removeCartCoupon);

export default router;
