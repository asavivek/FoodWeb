import express from 'express';
import { listActiveCoupons, validateCoupon, validateCouponSchema } from '../controllers/couponController.js';
import { optionalAuth } from '../middleware/auth.js';
import { validateRequest } from '../middleware/validateRequest.js';

const router = express.Router();

router.get('/active', listActiveCoupons);
router.post('/validate', optionalAuth, validateRequest({ body: validateCouponSchema }), validateCoupon);

export default router;
