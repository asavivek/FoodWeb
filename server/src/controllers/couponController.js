import { z } from 'zod';
import { Coupon } from '../models/Coupon.js';
import { sendSuccess } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { validateCouponForSubtotal } from '../services/pricingService.js';

export const validateCouponSchema = z.object({
  code: z.string().trim().min(2),
  subtotal: z.number().min(0),
});

export const listActiveCoupons = asyncHandler(async (req, res) => {
  const now = new Date();
  const coupons = await Coupon.find({
    isActive: true,
    validFrom: { $lte: now },
    validUntil: { $gte: now },
  })
    .select('code description discountType discountValue minimumOrderAmount maximumDiscount validUntil')
    .sort({ createdAt: -1 });

  return sendSuccess(res, {
    message: 'Active coupons fetched.',
    data: { coupons },
  });
});

export const validateCoupon = asyncHandler(async (req, res) => {
  const { code, subtotal } = req.body;
  const result = await validateCouponForSubtotal({
    code,
    subtotal,
    userId: req.user?._id,
  });

  return sendSuccess(res, {
    message: 'Coupon is valid.',
    data: {
      code: result.coupon.code,
      discount: result.discount,
      description: result.coupon.description,
    },
  });
});
