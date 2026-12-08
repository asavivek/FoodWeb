import { z } from 'zod';
import mongoose from 'mongoose';
import { Restaurant } from '../models/Restaurant.js';
import { Category } from '../models/Category.js';
import { MenuItem } from '../models/MenuItem.js';
import { Review } from '../models/Review.js';
import { Order } from '../models/Order.js';
import { ApiError } from '../utils/ApiError.js';
import { sendSuccess } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { APPROVAL_STATUS, ORDER_STATUS, ROLES } from '../utils/constants.js';
import {
  bindAssetToEntity,
  safeDeleteAssetIfUnreferenced,
  verifyOwnedAssetForEntity,
} from '../services/assetService.js';

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function slugify(text) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 70);
}

async function generateUniqueSlug(name) {
  const base = slugify(name) || 'restaurant';
  let candidate = base;
  let suffix = 1;
  while (await Restaurant.exists({ slug: candidate })) {
    candidate = `${base}-${suffix}`;
    suffix += 1;
  }
  return candidate;
}

const VALID_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const TIME_24H_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;
const HTTP_IMAGE_URL_SCHEMA = z
  .string()
  .trim()
  .refine((val) => val === '' || /^https?:\/\/.+/i.test(val), {
    message: 'Image URL must start with http:// or https://',
  });

export const createRestaurantSchema = z.object({
  restaurantName: z.string().trim().min(2).max(120),
  description: z.string().trim().max(1000).optional().default(''),
  phone: z.string().trim().max(20).optional().default(''),
  email: z.string().trim().email().optional().or(z.literal('')),
  cuisineTypes: z.array(z.string().trim().min(1).max(40)).max(15).optional().default([]),
  address: z.object({
    addressLine: z.string().trim().min(3).max(250),
    landmark: z.string().trim().max(120).optional().default(''),
    city: z.string().trim().min(2).max(80),
    state: z.string().trim().min(2).max(80),
    postalCode: z.string().trim().min(4).max(20),
  }),
  location: z
    .object({
      coordinates: z.tuple([z.number(), z.number()]),
    })
    .optional(),
  minimumOrder: z.number().min(0).max(50000).optional(),
  estimatedDeliveryTime: z.number().int().min(5).max(180).optional(),
  priceForTwo: z.number().min(0).max(100000).optional(),
  isPureVeg: z.boolean().optional(),
});

export const updateRestaurantSchema = createRestaurantSchema.partial().extend({
  isOpen: z.boolean().optional(),
  isDeliveryAvailable: z.boolean().optional(),
  promoTag: z.string().trim().max(60).optional(),
  logo: z
    .object({ url: HTTP_IMAGE_URL_SCHEMA, publicId: z.string().optional().default('') })
    .optional(),
  banner: z
    .object({ url: HTTP_IMAGE_URL_SCHEMA, publicId: z.string().optional().default('') })
    .optional(),
  operatingHours: z
    .object({
      openTime: z.string().regex(TIME_24H_REGEX, 'Open time must be HH:MM').optional(),
      closeTime: z.string().regex(TIME_24H_REGEX, 'Close time must be HH:MM').optional(),
      daysOpen: z.array(z.enum(VALID_DAYS)).optional(),
    })
    .optional(),
  deliverySettings: z
    .object({
      baseFee: z.number().min(0).max(1000).optional(),
      freeDeliveryAbove: z.number().min(0).max(50000).optional(),
      deliveryRadiusKm: z.number().min(1).max(50).optional(),
    })
    .optional(),
});

export const listRestaurants = asyncHandler(async (req, res) => {
  const {
    q = '',
    cuisine = '',
    foodType = '',
    pureVeg = '',
    minRating = '',
    maxPrice = '',
    maxDeliveryTime = '',
    city = '',
    sort = 'rating',
    page = 1,
    limit = 12,
  } = req.query;

  const filter = { approvalStatus: APPROVAL_STATUS.APPROVED };

  if (city && city.trim()) {
    filter['address.city'] = new RegExp(escapeRegex(city.trim()), 'i');
  }
  if (cuisine && cuisine.trim()) {
    const cuisines = cuisine
      .split(',')
      .map((c) => c.trim())
      .filter(Boolean)
      .map((c) => new RegExp(escapeRegex(c), 'i'));
    if (cuisines.length > 0) {
      filter.cuisineTypes = { $in: cuisines };
    }
  }
  if (pureVeg === 'true') {
    filter.isPureVeg = true;
  }
  if (minRating && Number.isFinite(Number(minRating))) {
    filter.averageRating = { $gte: Number(minRating) };
  }
  if (maxPrice && Number.isFinite(Number(maxPrice))) {
    filter.priceForTwo = { $lte: Number(maxPrice) };
  }
  if (maxDeliveryTime && Number.isFinite(Number(maxDeliveryTime))) {
    filter.estimatedDeliveryTime = { $lte: Number(maxDeliveryTime) };
  }

  // If filtering by foodType (VEG/NON_VEG) or searching dishes + restaurants
  if (q.trim() || (foodType && ['VEG', 'NON_VEG', 'VEGAN', 'EGG'].includes(foodType))) {
    const matchingMenuQuery = {};
    if (q.trim()) {
      matchingMenuQuery.name = new RegExp(escapeRegex(q.trim()), 'i');
    }
    if (foodType && ['VEG', 'NON_VEG', 'VEGAN', 'EGG'].includes(foodType)) {
      matchingMenuQuery.foodType = foodType;
    }

    const menuRestaurantIds = await MenuItem.distinct('restaurantId', matchingMenuQuery);

    if (q.trim()) {
      const regex = new RegExp(escapeRegex(q.trim()), 'i');
      filter.$or = [
        { restaurantName: regex },
        { description: regex },
        { cuisineTypes: regex },
        { _id: { $in: menuRestaurantIds } },
      ];
    } else if (foodType) {
      filter._id = { $in: menuRestaurantIds };
    }
  }

  let sortOption = { averageRating: -1, totalReviews: -1 };
  if (sort === 'deliveryTime') sortOption = { estimatedDeliveryTime: 1 };
  if (sort === 'priceLow') sortOption = { priceForTwo: 1 };
  if (sort === 'priceHigh') sortOption = { priceForTwo: -1 };
  if (sort === 'newest') sortOption = { createdAt: -1 };

  const pageNum = Math.max(1, Number(page) || 1);
  const limitNum = Math.min(50, Math.max(1, Number(limit) || 12));
  const skip = (pageNum - 1) * limitNum;

  const [restaurants, total] = await Promise.all([
    Restaurant.find(filter).sort(sortOption).skip(skip).limit(limitNum),
    Restaurant.countDocuments(filter),
  ]);

  return sendSuccess(res, {
    message: 'Restaurants fetched.',
    data: { restaurants },
    meta: {
      page: pageNum,
      limit: limitNum,
      total,
      totalPages: Math.ceil(total / limitNum),
    },
  });
});

export const getTrendingItems = asyncHandler(async (req, res) => {
  const approvedRestaurants = await Restaurant.find({
    approvalStatus: APPROVAL_STATUS.APPROVED,
    isOpen: true,
  }).select('_id restaurantName slug estimatedDeliveryTime');

  const restaurantIds = approvedRestaurants.map((r) => r._id);
  const items = await MenuItem.find({
    restaurantId: { $in: restaurantIds },
    availability: true,
  })
    .sort({ isBestseller: -1, orderCount: -1, createdAt: -1 })
    .limit(12)
    .populate('restaurantId', 'restaurantName slug estimatedDeliveryTime averageRating');

  return sendSuccess(res, {
    message: 'Trending dishes fetched.',
    data: { items },
  });
});

export const searchCatalog = asyncHandler(async (req, res) => {
  const q = String(req.query.q || '').trim();
  const foodType = String(req.query.foodType || '').trim();

  if (!q) {
    return sendSuccess(res, {
      message: 'Empty search query.',
      data: { restaurants: [], menuItems: [] },
    });
  }

  const regex = new RegExp(escapeRegex(q), 'i');
  const restaurants = await Restaurant.find({
    approvalStatus: APPROVAL_STATUS.APPROVED,
    $or: [{ restaurantName: regex }, { cuisineTypes: regex }, { description: regex }],
  }).limit(12);

  const approvedIds = await Restaurant.distinct('_id', {
    approvalStatus: APPROVAL_STATUS.APPROVED,
  });

  const itemFilter = {
    restaurantId: { $in: approvedIds },
    $or: [{ name: regex }, { description: regex }],
  };
  if (foodType && ['VEG', 'NON_VEG', 'VEGAN', 'EGG'].includes(foodType)) {
    itemFilter.foodType = foodType;
  }

  const menuItems = await MenuItem.find(itemFilter)
    .limit(24)
    .populate('restaurantId', 'restaurantName slug estimatedDeliveryTime averageRating isOpen');

  return sendSuccess(res, {
    message: 'Search results fetched.',
    data: { restaurants, menuItems },
  });
});

export const getRestaurantBySlug = asyncHandler(async (req, res) => {
  const { slug } = req.params;
  const query = mongoose.isValidObjectId(slug)
    ? { _id: slug }
    : { slug: slug.toLowerCase() };

  const restaurant = await Restaurant.findOne(query);
  if (!restaurant) {
    throw new ApiError(404, 'Restaurant not found.');
  }

  const isOwnerOrAdmin =
    req.user &&
    (req.user.role === ROLES.ADMIN ||
      restaurant.ownerId.toString() === req.user._id.toString());

  if (restaurant.approvalStatus !== APPROVAL_STATUS.APPROVED && !isOwnerOrAdmin) {
    throw new ApiError(404, 'Restaurant is not available.');
  }

  const [categories, menuItems, reviews] = await Promise.all([
    Category.find({ restaurantId: restaurant._id, isActive: true }).sort({ displayOrder: 1 }),
    MenuItem.find({ restaurantId: restaurant._id }).sort({ isBestseller: -1, name: 1 }),
    Review.find({ restaurantId: restaurant._id, isVisible: true })
      .populate('customerId', 'name profileImage')
      .sort({ createdAt: -1 })
      .limit(10),
  ]);

  return sendSuccess(res, {
    message: 'Restaurant details fetched.',
    data: { restaurant, categories, menuItems, reviews },
  });
});

export const getRestaurantMenu = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const restaurant = await Restaurant.findById(id);
  if (!restaurant) throw new ApiError(404, 'Restaurant not found.');

  const isOwnerOrAdmin =
    req.user &&
    (req.user.role === ROLES.ADMIN ||
      restaurant.ownerId.toString() === req.user._id.toString());

  if (restaurant.approvalStatus !== APPROVAL_STATUS.APPROVED && !isOwnerOrAdmin) {
    throw new ApiError(404, 'Restaurant is not available.');
  }

  const [categories, menuItems] = await Promise.all([
    Category.find({ restaurantId: id, isActive: true }).sort({ displayOrder: 1 }),
    MenuItem.find({ restaurantId: id }).sort({ isBestseller: -1, name: 1 }),
  ]);

  return sendSuccess(res, {
    message: 'Menu fetched.',
    data: { categories, menuItems },
  });
});

export const getMyRestaurant = asyncHandler(async (req, res) => {
  const restaurant = await Restaurant.findOne({ ownerId: req.user._id });
  return sendSuccess(res, {
    message: 'Partner restaurant profile fetched.',
    data: { restaurant },
  });
});

export const createRestaurant = asyncHandler(async (req, res) => {
  const existing = await Restaurant.findOne({ ownerId: req.user._id });
  if (existing) {
    throw new ApiError(409, 'You already have a registered restaurant profile.');
  }

  const slug = await generateUniqueSlug(req.body.restaurantName);
  const restaurant = await Restaurant.create({
    ...req.body,
    ownerId: req.user._id,
    slug,
    phone: req.body.phone || req.user.phone,
    email: req.body.email || req.user.email,
    approvalStatus: APPROVAL_STATUS.PENDING_APPROVAL,
    isOpen: false,
  });

  return sendSuccess(res, {
    statusCode: 201,
    message: 'Restaurant submitted for admin approval.',
    data: { restaurant },
  });
});

export const updateRestaurant = asyncHandler(async (req, res) => {
  const restaurant = await Restaurant.findById(req.params.id);
  if (!restaurant) throw new ApiError(404, 'Restaurant not found.');

  const isAdmin = req.user.role === ROLES.ADMIN;
  if (!isAdmin && restaurant.ownerId.toString() !== req.user._id.toString()) {
    throw new ApiError(403, 'You do not have permission to update this restaurant.');
  }

  if (
    !isAdmin &&
    [APPROVAL_STATUS.SUSPENDED, APPROVAL_STATUS.REJECTED].includes(restaurant.approvalStatus)
  ) {
    throw new ApiError(
      403,
      `Restaurant status is ${restaurant.approvalStatus}. Store updates are disabled.`
    );
  }

  // Pending restaurants can prepare profile details, but cannot open for live orders until approved
  if (
    !isAdmin &&
    restaurant.approvalStatus !== APPROVAL_STATUS.APPROVED &&
    req.body.isOpen === true
  ) {
    throw new ApiError(
      403,
      'Your restaurant must be approved by an administrator before opening for orders.'
    );
  }

  // Prevent owner from overriding approvalStatus, ratings, or commissionRate
  const updates = { ...req.body };
  delete updates.approvalStatus;
  delete updates.commissionRate;
  delete updates.ownerId;
  delete updates.averageRating;
  delete updates.totalReviews;
  delete updates.slug;

  const oldLogoPublicId = restaurant.logo?.publicId || '';
  const oldBannerPublicId = restaurant.banner?.publicId || '';

  if (updates.logo?.publicId) {
    await verifyOwnedAssetForEntity({
      publicId: updates.logo.publicId,
      currentPublicId: oldLogoPublicId,
      user: req.user,
      restaurantId: restaurant._id,
      allowedFolders: ['foodweb/logos'],
    });
  }
  if (updates.banner?.publicId) {
    await verifyOwnedAssetForEntity({
      publicId: updates.banner.publicId,
      currentPublicId: oldBannerPublicId,
      user: req.user,
      restaurantId: restaurant._id,
      allowedFolders: ['foodweb/banners'],
    });
  }

  Object.assign(restaurant, updates);
  await restaurant.save();

  if (updates.logo !== undefined && oldLogoPublicId && updates.logo.publicId !== oldLogoPublicId) {
    await safeDeleteAssetIfUnreferenced(oldLogoPublicId, {
      excludeModel: 'Restaurant',
      excludeId: restaurant._id,
      actorUser: req.user,
    });
  }
  if (
    updates.banner !== undefined &&
    oldBannerPublicId &&
    updates.banner.publicId !== oldBannerPublicId
  ) {
    await safeDeleteAssetIfUnreferenced(oldBannerPublicId, {
      excludeModel: 'Restaurant',
      excludeId: restaurant._id,
      actorUser: req.user,
    });
  }

  if (restaurant.logo?.publicId) {
    await bindAssetToEntity(restaurant.logo.publicId, 'Restaurant', restaurant._id);
  }
  if (restaurant.banner?.publicId) {
    await bindAssetToEntity(restaurant.banner.publicId, 'Restaurant', restaurant._id);
  }

  return sendSuccess(res, {
    message: 'Restaurant updated successfully.',
    data: { restaurant },
  });
});

export const getRestaurantAnalytics = asyncHandler(async (req, res) => {
  const restaurant = await Restaurant.findOne({ ownerId: req.user._id });
  if (!restaurant) throw new ApiError(404, 'Restaurant profile not found.');

  const now = new Date();
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  const last30Days = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

  const [summaryAgg, dailyRevenue, popularItems, statusBreakdown] = await Promise.all([
    Order.aggregate([
      { $match: { restaurantId: restaurant._id } },
      {
        $group: {
          _id: null,
          totalOrders: { $sum: 1 },
          completedOrders: {
            $sum: { $cond: [{ $eq: ['$orderStatus', ORDER_STATUS.DELIVERED] }, 1, 0] },
          },
          cancelledOrders: {
            $sum: {
              $cond: [
                {
                  $in: [
                    '$orderStatus',
                    [ORDER_STATUS.CANCELLED, ORDER_STATUS.RESTAURANT_REJECTED],
                  ],
                },
                1,
                0,
              ],
            },
          },
          totalRevenue: {
            $sum: {
              $cond: [{ $eq: ['$orderStatus', ORDER_STATUS.DELIVERED] }, '$subtotal', 0],
            },
          },
          todayRevenue: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: ['$orderStatus', ORDER_STATUS.DELIVERED] },
                    { $gte: ['$createdAt', startOfDay] },
                  ],
                },
                '$subtotal',
                0,
              ],
            },
          },
          monthRevenue: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: ['$orderStatus', ORDER_STATUS.DELIVERED] },
                    { $gte: ['$createdAt', startOfMonth] },
                  ],
                },
                '$subtotal',
                0,
              ],
            },
          },
        },
      },
    ]),
    Order.aggregate([
      {
        $match: {
          restaurantId: restaurant._id,
          orderStatus: ORDER_STATUS.DELIVERED,
          createdAt: { $gte: last30Days },
        },
      },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
          revenue: { $sum: '$subtotal' },
          orders: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
    ]),
    Order.aggregate([
      { $match: { restaurantId: restaurant._id, orderStatus: ORDER_STATUS.DELIVERED } },
      { $unwind: '$items' },
      {
        $group: {
          _id: '$items.name',
          quantitySold: { $sum: '$items.quantity' },
          revenue: { $sum: '$items.lineTotal' },
        },
      },
      { $sort: { quantitySold: -1 } },
      { $limit: 8 },
    ]),
    Order.aggregate([
      { $match: { restaurantId: restaurant._id } },
      { $group: { _id: '$orderStatus', count: { $sum: 1 } } },
    ]),
  ]);

  const summary = summaryAgg[0] || {
    totalOrders: 0,
    completedOrders: 0,
    cancelledOrders: 0,
    totalRevenue: 0,
    todayRevenue: 0,
    monthRevenue: 0,
  };

  const commissionRate = restaurant.commissionRate ?? 15;
  const grossRevenue = Number(summary.totalRevenue || 0);
  const netEarnings =
    Math.round((grossRevenue * (1 - commissionRate / 100) + Number.EPSILON) * 100) / 100;
  const averageOrderValue =
    summary.completedOrders > 0
      ? Math.round((grossRevenue / summary.completedOrders + Number.EPSILON) * 100) / 100
      : 0;

  return sendSuccess(res, {
    message: 'Restaurant analytics fetched.',
    data: {
      restaurant,
      summary: {
        ...summary,
        commissionRate,
        netEarnings,
        averageOrderValue,
      },
      dailyRevenue,
      popularItems,
      statusBreakdown,
    },
  });
});
