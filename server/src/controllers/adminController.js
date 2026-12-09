import { z } from 'zod';
import { ActivityLog } from '../models/ActivityLog.js';
import { Coupon } from '../models/Coupon.js';
import { DeliveryAssignment } from '../models/DeliveryAssignment.js';
import { Order } from '../models/Order.js';
import { Payment } from '../models/Payment.js';
import { PlatformSettings } from '../models/PlatformSettings.js';
import { Refund } from '../models/Refund.js';
import { Restaurant } from '../models/Restaurant.js';
import { Review } from '../models/Review.js';
import { SupportTicket } from '../models/SupportTicket.js';
import { Transaction } from '../models/Transaction.js';
import { User } from '../models/User.js';
import { ApiError } from '../utils/ApiError.js';
import { sendSuccess } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import {
  ACCOUNT_STATUS,
  APPROVAL_STATUS,
  ORDER_STATUS,
  PAYMENT_STATUS,
  ROLES,
  SOCKET_EVENTS,
} from '../utils/constants.js';
import { recordActivity } from '../services/activityLogService.js';
import {
  createNotification,
  resolveRestaurantOwnerRecipient,
  resolveUserRecipient,
} from '../services/notificationService.js';
import { getPlatformSettings } from '../services/pricingService.js';
import { runWithOptionalTransaction } from '../config/db.js';
import { disconnectUserSockets, syncDeliveryPartnerRoom } from '../sockets/index.js';
import {
  assertValidOrderTransition,
  emitCommittedOrderLifecycle,
} from '../services/orderLifecycleService.js';
import { hydrateSignedKycDocuments } from '../services/assetService.js';

export const updateAdminOrderStatusSchema = z.object({
  status: z.enum([
    ORDER_STATUS.CANCELLED,
    ORDER_STATUS.DELIVERY_FAILED,
    ORDER_STATUS.REFUND_PENDING,
  ]),
  reason: z.string().trim().min(3, 'Reason is required').max(300),
});

export const couponSchema = z.object({
  code: z.string().trim().min(2).max(30).toUpperCase(),
  description: z.string().trim().max(300).optional().default(''),
  discountType: z.enum(['PERCENTAGE', 'FLAT']),
  discountValue: z.number().positive(),
  minimumOrderAmount: z.number().min(0).optional().default(0),
  maximumDiscount: z.number().min(0).nullable().optional().default(null),
  usageLimit: z.number().int().min(1).optional().default(1000),
  perUserLimit: z.number().int().min(1).optional().default(1),
  validFrom: z.string().optional(),
  validUntil: z.string(),
  isActive: z.boolean().optional().default(true),
});

export const getDashboardAndAnalytics = asyncHandler(async (req, res) => {
  const last30Days = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

  const [
    totalCustomers,
    totalRestaurants,
    totalDeliveryPartners,
    orderStatsAgg,
    commissionAgg,
    dailyRevenueTrends,
    monthlyRevenueTrends,
    customerGrowth,
    topRestaurants,
    popularCategories,
    orderStatusDist,
    paymentMethodDist,
  ] = await Promise.all([
    User.countDocuments({ role: ROLES.CUSTOMER }),
    Restaurant.countDocuments(),
    User.countDocuments({ role: ROLES.DELIVERY }),
    Order.aggregate([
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
              $cond: [{ $eq: ['$orderStatus', ORDER_STATUS.DELIVERED] }, '$total', 0],
            },
          },
        },
      },
    ]),
    Transaction.aggregate([
      { $match: { type: 'PLATFORM_COMMISSION' } },
      { $group: { _id: null, totalCommission: { $sum: '$amount' } } },
    ]),
    Order.aggregate([
      { $match: { createdAt: { $gte: last30Days } } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
          orders: { $sum: 1 },
          revenue: {
            $sum: {
              $cond: [{ $eq: ['$orderStatus', ORDER_STATUS.DELIVERED] }, '$total', 0],
            },
          },
        },
      },
      { $sort: { _id: 1 } },
    ]),
    Order.aggregate([
      { $match: { orderStatus: ORDER_STATUS.DELIVERED } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m', date: '$createdAt' } },
          orders: { $sum: 1 },
          revenue: { $sum: '$total' },
        },
      },
      { $sort: { _id: 1 } },
      { $limit: 12 },
    ]),
    User.aggregate([
      { $match: { role: ROLES.CUSTOMER, createdAt: { $gte: last30Days } } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
          newCustomers: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
    ]),
    Order.aggregate([
      { $match: { orderStatus: ORDER_STATUS.DELIVERED } },
      {
        $group: {
          _id: '$restaurantId',
          orders: { $sum: 1 },
          revenue: { $sum: '$total' },
        },
      },
      { $sort: { revenue: -1 } },
      { $limit: 5 },
      {
        $lookup: {
          from: 'restaurants',
          localField: '_id',
          foreignField: '_id',
          as: 'restaurant',
        },
      },
      { $unwind: '$restaurant' },
      {
        $project: {
          restaurantName: '$restaurant.restaurantName',
          orders: 1,
          revenue: 1,
        },
      },
    ]),
    Restaurant.aggregate([
      { $match: { approvalStatus: APPROVAL_STATUS.APPROVED } },
      { $unwind: '$cuisineTypes' },
      { $group: { _id: '$cuisineTypes', count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 8 },
    ]),
    Order.aggregate([{ $group: { _id: '$orderStatus', count: { $sum: 1 } } }]),
    Order.aggregate([{ $group: { _id: '$paymentMethod', count: { $sum: 1 } } }]),
  ]);

  const orderStats = orderStatsAgg[0] || {
    totalOrders: 0,
    completedOrders: 0,
    cancelledOrders: 0,
    totalRevenue: 0,
  };

  return sendSuccess(res, {
    message: 'Admin analytics fetched.',
    data: {
      overview: {
        totalCustomers,
        totalRestaurants,
        totalDeliveryPartners,
        ...orderStats,
        totalCommission: commissionAgg[0]?.totalCommission || 0,
      },
      charts: {
        dailyRevenueTrends,
        monthlyRevenueTrends,
        customerGrowth,
        topRestaurants,
        popularCategories,
        orderStatusDist,
        paymentMethodDist,
      },
    },
  });
});

export const listUsers = asyncHandler(async (req, res) => {
  const { role = '', q = '', page = 1, limit = 20 } = req.query;
  const filter = {};
  if (role) filter.role = role;
  if (q) {
    const regex = new RegExp(q.trim(), 'i');
    filter.$or = [{ name: regex }, { email: regex }, { phone: regex }];
  }

  const pageNum = Math.max(1, Number(page) || 1);
  const limitNum = Math.min(50, Math.max(1, Number(limit) || 20));
  const [users, total] = await Promise.all([
    User.find(filter)
      .select('-deliveryProfile.documents')
      .sort({ createdAt: -1 })
      .skip((pageNum - 1) * limitNum)
      .limit(limitNum),
    User.countDocuments(filter),
  ]);

  return sendSuccess(res, {
    message: 'Users fetched.',
    data: { users },
    meta: { page: pageNum, limit: limitNum, total, totalPages: Math.ceil(total / limitNum) },
  });
});

export const updateUserStatus = asyncHandler(async (req, res) => {
  const { accountStatus } = req.body;
  if (!Object.values(ACCOUNT_STATUS).includes(accountStatus)) {
    throw new ApiError(400, 'Invalid account status.');
  }

  const user = await User.findOneAndUpdate(
    { _id: req.params.id, accountStatus: { $ne: accountStatus } },
    { $set: { accountStatus } },
    { new: true }
  );
  if (!user) {
    const existing = await User.findById(req.params.id);
    if (!existing) throw new ApiError(404, 'User not found.');
    if (accountStatus === ACCOUNT_STATUS.SUSPENDED) {
      disconnectUserSockets(existing._id);
    }
    return sendSuccess(res, {
      message: `User account marked as ${accountStatus}.`,
      data: { user: existing.toSafeJSON() },
    });
  }

  if (accountStatus === ACCOUNT_STATUS.SUSPENDED) {
    disconnectUserSockets(user._id);
  }

  await createNotification({
    userId: user._id,
    title: `Account Status Updated: ${accountStatus}`,
    message:
      accountStatus === ACCOUNT_STATUS.SUSPENDED
        ? 'Your FoodWeb account has been suspended by an administrator.'
        : `Your FoodWeb account status is now ${accountStatus}.`,
    category: 'SYSTEM',
    relatedUrl: '/login',
    emailTo: user.email,
    recipientName: user.name,
    dedupeKey: `account_security:status:${user._id.toString()}:${accountStatus}:${new Date(
      user.updatedAt || Date.now()
    ).getTime()}`,
    templateKey: 'ACCOUNT_SECURITY',
    templateData: {
      eventType: `USER_STATUS_${accountStatus}`,
      accountStatus,
      reason: req.body?.reason || '',
    },
  });

  await recordActivity({
    actorId: req.user._id,
    actorRole: ROLES.ADMIN,
    action: `USER_STATUS_${accountStatus}`,
    targetType: 'User',
    targetId: user._id,
    req,
  });

  return sendSuccess(res, {
    message: `User account marked as ${accountStatus}.`,
    data: { user: user.toSafeJSON() },
  });
});

export const listAdminRestaurants = asyncHandler(async (req, res) => {
  const filter = {};
  if (req.query.status) filter.approvalStatus = req.query.status;
  if (req.query.q) filter.restaurantName = new RegExp(req.query.q.trim(), 'i');

  const restaurants = await Restaurant.find(filter)
    .populate('ownerId', 'name email phone')
    .sort({ createdAt: -1 });

  return sendSuccess(res, { message: 'Restaurants fetched.', data: { restaurants } });
});

export const approveRestaurant = asyncHandler(async (req, res) => {
  const status = req.body?.status || APPROVAL_STATUS.APPROVED;
  if (![APPROVAL_STATUS.APPROVED, APPROVAL_STATUS.REJECTED].includes(status)) {
    throw new ApiError(400, 'Invalid approval status.');
  }

  const restaurant = await Restaurant.findOneAndUpdate(
    { _id: req.params.id, approvalStatus: { $ne: status } },
    {
      $set: {
        approvalStatus: status,
        rejectionReason: req.body?.reason || '',
      },
    },
    { new: true }
  );
  if (!restaurant) {
    const existing = await Restaurant.findById(req.params.id);
    if (!existing) throw new ApiError(404, 'Restaurant not found.');
    return sendSuccess(res, {
      message: `Restaurant ${status.toLowerCase()}.`,
      data: { restaurant: existing },
    });
  }

  const ownerRecipient = await resolveRestaurantOwnerRecipient(restaurant);
  await createNotification({
    userId: restaurant.ownerId,
    title: `Restaurant ${status === APPROVAL_STATUS.APPROVED ? 'Approved' : 'Rejected'}`,
    message:
      status === APPROVAL_STATUS.APPROVED
        ? `${restaurant.restaurantName} is now live on FoodWeb!`
        : `${restaurant.restaurantName} approval was declined: ${req.body?.reason || 'Contact support'}`,
    category: 'SYSTEM',
    relatedUrl: '/restaurant/dashboard',
    emailTo: ownerRecipient.email,
    recipientName: ownerRecipient.name,
    dedupeKey: `partner_status:restaurant:${restaurant._id.toString()}:${status}:${new Date(
      restaurant.updatedAt || Date.now()
    ).getTime()}`,
    templateKey: 'PARTNER_APPROVAL',
    templateData: {
      restaurantName: restaurant.restaurantName,
      approvalStatus: status,
      reason: req.body?.reason || '',
    },
  });

  await recordActivity({
    actorId: req.user._id,
    actorRole: ROLES.ADMIN,
    action: `RESTAURANT_${status}`,
    targetType: 'Restaurant',
    targetId: restaurant._id,
    req,
  });

  return sendSuccess(res, {
    message: `Restaurant ${status.toLowerCase()}.`,
    data: { restaurant },
  });
});

export const suspendRestaurant = asyncHandler(async (req, res) => {
  const restaurant = await Restaurant.findOneAndUpdate(
    { _id: req.params.id, approvalStatus: { $ne: APPROVAL_STATUS.SUSPENDED } },
    { $set: { approvalStatus: APPROVAL_STATUS.SUSPENDED, isOpen: false } },
    { new: true }
  );
  if (!restaurant) {
    const existing = await Restaurant.findById(req.params.id);
    if (!existing) throw new ApiError(404, 'Restaurant not found.');
    disconnectUserSockets(existing.ownerId);
    return sendSuccess(res, { message: 'Restaurant suspended.', data: { restaurant: existing } });
  }

  disconnectUserSockets(restaurant.ownerId);

  const ownerRecipient = await resolveRestaurantOwnerRecipient(restaurant);
  await createNotification({
    userId: restaurant.ownerId,
    title: 'Restaurant Suspended',
    message: `${restaurant.restaurantName} has been suspended from live orders.`,
    category: 'SYSTEM',
    relatedUrl: '/restaurant/dashboard',
    emailTo: ownerRecipient.email,
    recipientName: ownerRecipient.name,
    dedupeKey: `partner_status:restaurant:${restaurant._id.toString()}:SUSPENDED:${new Date(
      restaurant.updatedAt || Date.now()
    ).getTime()}`,
    templateKey: 'PARTNER_APPROVAL',
    templateData: {
      restaurantName: restaurant.restaurantName,
      approvalStatus: APPROVAL_STATUS.SUSPENDED,
      reason: req.body?.reason || 'Restaurant suspended by administrator.',
    },
  });

  await recordActivity({
    actorId: req.user._id,
    actorRole: ROLES.ADMIN,
    action: 'RESTAURANT_SUSPENDED',
    targetType: 'Restaurant',
    targetId: restaurant._id,
    req,
  });

  return sendSuccess(res, { message: 'Restaurant suspended.', data: { restaurant } });
});

export const listDeliveryPartners = asyncHandler(async (req, res) => {
  const filter = { role: ROLES.DELIVERY };
  if (req.query.status) {
    filter['deliveryProfile.approvalStatus'] = req.query.status;
  }
  const partnerDocs = await User.find(filter).sort({ createdAt: -1 });
  const partners = await Promise.all(
    partnerDocs.map(async (p) => {
      const safe = p.toSafeJSON();
      if (safe.deliveryProfile?.documents?.length) {
        safe.deliveryProfile.documents = await hydrateSignedKycDocuments(
          safe.deliveryProfile.documents
        );
      }
      return safe;
    })
  );
  return sendSuccess(res, { message: 'Delivery partners fetched.', data: { partners } });
});

export const updateDeliveryPartnerApproval = asyncHandler(async (req, res) => {
  const { status, reason = '' } = req.body;
  if (!Object.values(APPROVAL_STATUS).includes(status)) {
    throw new ApiError(400, 'Invalid delivery partner status.');
  }

  const partner = await User.findOneAndUpdate(
    {
      _id: req.params.id,
      role: ROLES.DELIVERY,
      'deliveryProfile.approvalStatus': { $ne: status },
    },
    {
      $set: {
        'deliveryProfile.approvalStatus': status,
        'deliveryProfile.rejectionReason': reason,
        ...(status !== APPROVAL_STATUS.APPROVED ? { 'deliveryProfile.isOnline': false } : {}),
      },
    },
    { new: true }
  );
  if (!partner) {
    const existing = await User.findOne({ _id: req.params.id, role: ROLES.DELIVERY });
    if (!existing) throw new ApiError(404, 'Delivery partner not found.');
    await syncDeliveryPartnerRoom(existing._id, status);
    if (status === APPROVAL_STATUS.SUSPENDED) {
      disconnectUserSockets(existing._id);
    }
    return sendSuccess(res, {
      message: `Delivery partner marked as ${status}.`,
      data: { partner: existing.toSafeJSON() },
    });
  }

  await syncDeliveryPartnerRoom(partner._id, status);
  if (status === APPROVAL_STATUS.SUSPENDED) {
    disconnectUserSockets(partner._id);
  }

  await createNotification({
    userId: partner._id,
    title: `Delivery Partner Status: ${status}`,
    message:
      status === APPROVAL_STATUS.APPROVED
        ? 'Your delivery partner profile is approved! You can now go online.'
        : `Your delivery partner status was updated to ${status}.`,
    category: 'SYSTEM',
    relatedUrl: '/delivery/dashboard',
    emailTo: partner.email,
    recipientName: partner.name,
    dedupeKey: `partner_status:delivery:${partner._id.toString()}:${status}:${new Date(
      partner.updatedAt || Date.now()
    ).getTime()}`,
    templateKey: 'PARTNER_APPROVAL',
    templateData: {
      approvalStatus: status,
      reason: reason || '',
    },
  });

  await recordActivity({
    actorId: req.user._id,
    actorRole: ROLES.ADMIN,
    action: `DELIVERY_PARTNER_${status}`,
    targetType: 'User',
    targetId: partner._id,
    req,
  });

  return sendSuccess(res, {
    message: `Delivery partner marked as ${status}.`,
    data: { partner: partner.toSafeJSON() },
  });
});

export const listAdminOrders = asyncHandler(async (req, res) => {
  const filter = {};
  if (req.query.status) filter.orderStatus = req.query.status;
  const orders = await Order.find(filter)
    .populate('customerId', 'name email')
    .populate('restaurantId', 'restaurantName')
    .populate('deliveryPartnerId', 'name')
    .sort({ createdAt: -1 })
    .limit(100);
  return sendSuccess(res, { message: 'Orders fetched.', data: { orders } });
});

export const updateAdminOrderStatus = asyncHandler(async (req, res) => {
  const { status, reason } = req.body;
  let createdRefund = null;

  const order = await runWithOptionalTransaction(async (session) => {
    const sessionOpts = session ? { session } : {};
    const existing = await Order.findById(req.params.id, null, sessionOpts);
    if (!existing) throw new ApiError(404, 'Order not found.');

    assertValidOrderTransition(existing.orderStatus, status, 'admin');

    const shouldCreateRefund =
      [ORDER_STATUS.CANCELLED, ORDER_STATUS.DELIVERY_FAILED, ORDER_STATUS.REFUND_PENDING].includes(
        status
      ) && existing.paymentStatus === PAYMENT_STATUS.PAID;

    const updatedOrder = await Order.findOneAndUpdate(
      { _id: existing._id, orderStatus: existing.orderStatus },
      {
        $set: {
          orderStatus: status,
          cancellationReason: reason,
          cancelledBy: req.user._id,
          ...(shouldCreateRefund ? { paymentStatus: PAYMENT_STATUS.REFUND_PENDING } : {}),
        },
        $push: {
          statusHistory: {
            status,
            updatedBy: req.user._id,
            note: `Admin update: ${reason}`,
          },
        },
      },
      { new: true, ...sessionOpts }
    );

    if (!updatedOrder) {
      throw new ApiError(409, 'Order status changed concurrently. Please refresh and try again.');
    }

    if ([ORDER_STATUS.CANCELLED, ORDER_STATUS.DELIVERY_FAILED].includes(status)) {
      await DeliveryAssignment.updateMany(
        {
          orderId: updatedOrder._id,
          assignmentStatus: { $in: ['OPEN', 'ACCEPTED', 'PICKED_UP', 'OUT_FOR_DELIVERY'] },
        },
        {
          $set: {
            assignmentStatus: status === ORDER_STATUS.DELIVERY_FAILED ? 'FAILED' : 'CANCELLED',
            deliveryPartnerId: null,
          },
        },
        sessionOpts
      );
    }

    if (shouldCreateRefund) {
      const existingRefund = await Refund.findOne({ orderId: updatedOrder._id }, null, sessionOpts);
      if (!existingRefund) {
        const payment = await Payment.findOne(
          { orderId: updatedOrder._id, paymentStatus: 'CAPTURED' },
          null,
          sessionOpts
        );
        const [refundDoc] = await Refund.create(
          [
            {
              orderId: updatedOrder._id,
              paymentId: payment?._id || null,
              customerId: updatedOrder.customerId,
              amount: updatedOrder.total,
              reason: `Admin ${status.toLowerCase()}: ${reason}`,
              status: 'PENDING',
            },
          ],
          sessionOpts
        );
        createdRefund = refundDoc;
      }
    }

    return updatedOrder;
  });

  const customerRecipient = await resolveUserRecipient(order.customerId);
  await createNotification({
    userId: order.customerId,
    title: 'Order Status Updated',
    message: `Order ${order.orderNumber} updated to ${status.replace(/_/g, ' ')}: ${reason}`,
    category: 'SYSTEM',
    relatedOrderId: order._id,
    relatedUrl: `/account/orders/${order._id}`,
    emailTo: customerRecipient.email,
    recipientName: customerRecipient.name,
    dedupeKey: `order_status:${order._id.toString()}:${status}:admin`,
    templateKey: 'ORDER_STATUS_UPDATE',
    templateData: {
      orderNumber: order.orderNumber,
      orderStatus: status,
      total: order.total,
      reason: createdRefund ? `${reason} (Refund of ₹${order.total} queued)` : reason,
    },
  });

  await recordActivity({
    actorId: req.user._id,
    actorRole: ROLES.ADMIN,
    action: `ADMIN_ORDER_${status}`,
    targetType: 'Order',
    targetId: order._id,
    metadata: { reason, orderNumber: order.orderNumber },
    req,
  });

  emitCommittedOrderLifecycle(
    order,
    status === ORDER_STATUS.CANCELLED ? SOCKET_EVENTS.ORDER_CANCELLED : SOCKET_EVENTS.ORDER_STATUS,
    { reason }
  );

  return sendSuccess(res, {
    message: `Order updated to ${status.replace(/_/g, ' ')}.`,
    data: { order, refund: createdRefund },
  });
});

export const listAdminPayments = asyncHandler(async (req, res) => {
  const payments = await Payment.find()
    .populate('orderId', 'orderNumber orderStatus')
    .populate('customerId', 'name email')
    .sort({ createdAt: -1 })
    .limit(100);
  return sendSuccess(res, { message: 'Payments fetched.', data: { payments } });
});

export const listAdminRefunds = asyncHandler(async (req, res) => {
  const refunds = await Refund.find()
    .populate('orderId', 'orderNumber total')
    .populate('customerId', 'name email')
    .sort({ createdAt: -1 });
  return sendSuccess(res, { message: 'Refunds fetched.', data: { refunds } });
});

export const listAdminCoupons = asyncHandler(async (req, res) => {
  const coupons = await Coupon.find().sort({ createdAt: -1 });
  return sendSuccess(res, { message: 'Coupons fetched.', data: { coupons } });
});

export const createAdminCoupon = asyncHandler(async (req, res) => {
  const coupon = await Coupon.create({
    ...req.body,
    validFrom: req.body.validFrom ? new Date(req.body.validFrom) : new Date(),
    validUntil: new Date(req.body.validUntil),
    createdBy: req.user._id,
  });

  await recordActivity({
    actorId: req.user._id,
    actorRole: ROLES.ADMIN,
    action: 'COUPON_CREATED',
    targetType: 'Coupon',
    targetId: coupon._id,
    req,
  });

  return sendSuccess(res, { statusCode: 201, message: 'Coupon created.', data: { coupon } });
});

export const toggleAdminCoupon = asyncHandler(async (req, res) => {
  const coupon = await Coupon.findById(req.params.id);
  if (!coupon) throw new ApiError(404, 'Coupon not found.');
  coupon.isActive = !coupon.isActive;
  await coupon.save();
  return sendSuccess(res, { message: 'Coupon updated.', data: { coupon } });
});

export const deleteAdminCoupon = asyncHandler(async (req, res) => {
  const deleted = await Coupon.findByIdAndDelete(req.params.id);
  if (!deleted) throw new ApiError(404, 'Coupon not found.');
  return sendSuccess(res, { message: 'Coupon deleted.' });
});

export const listAdminReviews = asyncHandler(async (req, res) => {
  const reviews = await Review.find()
    .populate('customerId', 'name email')
    .populate('restaurantId', 'restaurantName')
    .sort({ createdAt: -1 })
    .limit(100);
  return sendSuccess(res, { message: 'Reviews fetched.', data: { reviews } });
});

export const toggleReviewVisibility = asyncHandler(async (req, res) => {
  const review = await Review.findById(req.params.id);
  if (!review) throw new ApiError(404, 'Review not found.');
  review.isVisible = !review.isVisible;
  await review.save();
  return sendSuccess(res, { message: 'Review visibility updated.', data: { review } });
});

export const listAdminTickets = asyncHandler(async (req, res) => {
  const filter = {};
  if (req.query.status) filter.status = req.query.status;
  const tickets = await SupportTicket.find(filter)
    .populate('userId', 'name email role')
    .sort({ createdAt: -1 });
  return sendSuccess(res, { message: 'Support tickets fetched.', data: { tickets } });
});

export const updateAdminTicket = asyncHandler(async (req, res) => {
  const ticket = await SupportTicket.findById(req.params.id);
  if (!ticket) throw new ApiError(404, 'Ticket not found.');

  const previousStatus = ticket.status;
  if (req.body.status) {
    ticket.status = req.body.status;
    if (req.body.status === 'RESOLVED' || req.body.status === 'CLOSED') {
      ticket.resolvedAt = new Date();
    }
  }
  if (req.body.priority) ticket.priority = req.body.priority;
  if (req.body.reply) {
    ticket.messages.push({
      senderId: req.user._id,
      senderRole: ROLES.ADMIN,
      message: req.body.reply,
    });
  }
  ticket.assignedAdminId = req.user._id;
  await ticket.save();

  const statusChanged = Boolean(req.body.status && req.body.status !== previousStatus);
  const hasReply = Boolean(req.body.reply);
  if (hasReply || statusChanged) {
    const [ownerRecipient, orderDoc] = await Promise.all([
      resolveUserRecipient(ticket.userId),
      ticket.orderId ? Order.findById(ticket.orderId).select('orderNumber').catch(() => null) : null,
    ]);
    const latestMsg = hasReply ? ticket.messages[ticket.messages.length - 1] : null;
    const ticketDedupeKey = latestMsg?._id
      ? `support_reply:${ticket._id.toString()}:${latestMsg._id.toString()}`
      : `support_status:${ticket._id.toString()}:${ticket.status}:${new Date(
          ticket.updatedAt || Date.now()
        ).getTime()}`;

    await createNotification({
      userId: ticket.userId,
      title: `Support Ticket ${ticket.ticketNumber} Updated`,
      message: hasReply
        ? `Support team replied on ticket ${ticket.ticketNumber}.`
        : `Ticket ${ticket.ticketNumber} status is now ${ticket.status.replace(/_/g, ' ')}.`,
      category: 'SYSTEM',
      relatedOrderId: ticket.orderId || null,
      relatedUrl: '/contact',
      emailTo: ownerRecipient.email,
      recipientName: ownerRecipient.name,
      dedupeKey: ticketDedupeKey,
      templateKey: 'SUPPORT_UPDATE',
      templateData: {
        ticketNumber: ticket.ticketNumber,
        ticketStatus: ticket.status,
        ...(orderDoc?.orderNumber ? { orderNumber: orderDoc.orderNumber } : {}),
        reason: req.body.reply || `Status updated to ${ticket.status.replace(/_/g, ' ')}`,
      },
    });
  }

  return sendSuccess(res, { message: 'Support ticket updated.', data: { ticket } });
});

export const getAdminSettings = asyncHandler(async (req, res) => {
  const settings = await getPlatformSettings();
  return sendSuccess(res, { message: 'Platform settings fetched.', data: { settings } });
});

export const updateAdminSettings = asyncHandler(async (req, res) => {
  const settings = await PlatformSettings.findOneAndUpdate(
    { key: 'GLOBAL' },
    { $set: { ...req.body, updatedBy: req.user._id } },
    { new: true, upsert: true }
  );
  await recordActivity({
    actorId: req.user._id,
    actorRole: ROLES.ADMIN,
    action: 'PLATFORM_SETTINGS_UPDATED',
    targetType: 'PlatformSettings',
    targetId: settings._id,
    req,
  });
  return sendSuccess(res, { message: 'Platform settings updated.', data: { settings } });
});

export const listActivityLogs = asyncHandler(async (req, res) => {
  const logs = await ActivityLog.find()
    .populate('actorId', 'name email role')
    .sort({ createdAt: -1 })
    .limit(100);
  return sendSuccess(res, { message: 'Activity logs fetched.', data: { logs } });
});

export const exportOrdersReport = asyncHandler(async (req, res) => {
  const orders = await Order.find()
    .populate('customerId', 'name email')
    .populate('restaurantId', 'restaurantName')
    .sort({ createdAt: -1 })
    .limit(500);

  const header = 'OrderNumber,Customer,Restaurant,Subtotal,Discount,Tax,DeliveryFee,Total,PaymentMethod,PaymentStatus,OrderStatus,CreatedAt';
  const rows = orders.map((o) =>
    [
      o.orderNumber,
      `"${o.customerId?.name || ''}"`,
      `"${o.restaurantId?.restaurantName || ''}"`,
      o.subtotal,
      o.discount,
      o.tax,
      o.deliveryFee,
      o.total,
      o.paymentMethod,
      o.paymentStatus,
      o.orderStatus,
      o.createdAt.toISOString(),
    ].join(',')
  );

  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', 'attachment; filename="foodweb-orders-report.csv"');
  return res.status(200).send([header, ...rows].join('\n'));
});
