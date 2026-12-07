import { z } from 'zod';
import { Order } from '../models/Order.js';
import { Restaurant } from '../models/Restaurant.js';
import { Review } from '../models/Review.js';
import { ApiError } from '../utils/ApiError.js';
import { sendSuccess } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { APPROVAL_STATUS, ORDER_STATUS, ROLES } from '../utils/constants.js';

export const createReviewSchema = z.object({
  orderId: z.string().min(1),
  rating: z.number().int().min(1).max(5),
  comment: z.string().trim().max(1000).optional().default(''),
  images: z
    .array(z.object({ url: z.string().url(), publicId: z.string().optional().default('') }))
    .optional()
    .default([]),
});

export const createReview = asyncHandler(async (req, res) => {
  const { orderId, rating, comment, images } = req.body;

  const order = await Order.findOne({ _id: orderId, customerId: req.user._id });
  if (!order) throw new ApiError(404, 'Order not found.');

  if (order.orderStatus !== ORDER_STATUS.DELIVERED) {
    throw new ApiError(400, 'You can only review delivered orders.');
  }

  const existing = await Review.findOne({ orderId: order._id });
  if (existing) {
    throw new ApiError(409, 'You have already reviewed this order.');
  }

  const review = await Review.create({
    customerId: req.user._id,
    restaurantId: order.restaurantId,
    orderId: order._id,
    rating,
    comment,
    images,
  });

  order.isReviewed = true;
  await order.save();

  // Recompute restaurant average rating
  const stats = await Review.aggregate([
    { $match: { restaurantId: order.restaurantId, isVisible: true } },
    {
      $group: {
        _id: '$restaurantId',
        avgRating: { $avg: '$rating' },
        count: { $sum: 1 },
      },
    },
  ]);

  if (stats[0]) {
    await Restaurant.findByIdAndUpdate(order.restaurantId, {
      $set: {
        averageRating: Math.round(stats[0].avgRating * 10) / 10,
        totalReviews: stats[0].count,
      },
    });
  }

  return sendSuccess(res, {
    statusCode: 201,
    message: 'Review submitted successfully.',
    data: { review },
  });
});

export const getMyReviews = asyncHandler(async (req, res) => {
  const reviews = await Review.find({ customerId: req.user._id })
    .populate('restaurantId', 'restaurantName slug logo')
    .sort({ createdAt: -1 });
  return sendSuccess(res, { message: 'My reviews fetched.', data: { reviews } });
});

export const getRestaurantReviews = asyncHandler(async (req, res) => {
  const restaurant = await Restaurant.findById(req.params.restaurantId);
  if (!restaurant) throw new ApiError(404, 'Restaurant not found.');

  const isOwnerOrAdmin =
    req.user &&
    (req.user.role === ROLES.ADMIN ||
      restaurant.ownerId.toString() === req.user._id.toString());

  if (restaurant.approvalStatus !== APPROVAL_STATUS.APPROVED && !isOwnerOrAdmin) {
    throw new ApiError(404, 'Restaurant is not available.');
  }

  const reviews = await Review.find({
    restaurantId: req.params.restaurantId,
    isVisible: true,
  })
    .populate('customerId', 'name profileImage')
    .sort({ createdAt: -1 })
    .limit(50);

  return sendSuccess(res, { message: 'Restaurant reviews fetched.', data: { reviews } });
});
