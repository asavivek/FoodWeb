import { z } from 'zod';
import { DeliveryAssignment } from '../models/DeliveryAssignment.js';
import { Order } from '../models/Order.js';
import { Payment } from '../models/Payment.js';
import { Restaurant } from '../models/Restaurant.js';
import { Transaction } from '../models/Transaction.js';
import { User } from '../models/User.js';
import { ApiError } from '../utils/ApiError.js';
import { sendSuccess } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import {
  APPROVAL_STATUS,
  ORDER_STATUS,
  PAYMENT_METHOD,
  PAYMENT_STATUS,
  SOCKET_EVENTS,
} from '../utils/constants.js';
import { createNotification } from '../services/notificationService.js';
import { emitToOrder } from '../sockets/index.js';
import { runWithOptionalTransaction } from '../config/db.js';

export const updateAvailabilitySchema = z.object({
  isOnline: z.boolean(),
});

export const updateLocationSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

export const updateDeliveryOrderStatusSchema = z.object({
  status: z.enum([
    ORDER_STATUS.PICKED_UP,
    ORDER_STATUS.OUT_FOR_DELIVERY,
    ORDER_STATUS.DELIVERED,
  ]),
});

export const updateDeliveryProfileSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  phone: z.string().trim().min(10).max(16).optional(),
  vehicleType: z.enum(['BIKE', 'SCOOTER', 'BICYCLE', 'CAR']).optional(),
  vehicleNumber: z.string().trim().optional(),
  licenseNumber: z.string().trim().optional(),
});

function ensureApprovedPartner(user) {
  if (user.deliveryProfile?.approvalStatus !== APPROVAL_STATUS.APPROVED) {
    throw new ApiError(
      403,
      `Your delivery partner profile is ${
        user.deliveryProfile?.approvalStatus || 'PENDING_APPROVAL'
      }. Admin approval is required.`
    );
  }
}

export const toggleAvailability = asyncHandler(async (req, res) => {
  ensureApprovedPartner(req.user);
  const user = await User.findByIdAndUpdate(
    req.user._id,
    { $set: { 'deliveryProfile.isOnline': req.body.isOnline } },
    { new: true }
  );

  return sendSuccess(res, {
    message: `You are now ${req.body.isOnline ? 'Online' : 'Offline'}.`,
    data: { isOnline: user.deliveryProfile.isOnline },
  });
});

export const updateLocation = asyncHandler(async (req, res) => {
  ensureApprovedPartner(req.user);
  const { lat, lng } = req.body;

  await User.findByIdAndUpdate(req.user._id, {
    $set: {
      'deliveryProfile.currentLocation': { lat, lng, updatedAt: new Date() },
    },
  });

  // Share location ONLY with active delivery order room
  const activeOrder = await Order.findOne({
    deliveryPartnerId: req.user._id,
    orderStatus: { $in: [ORDER_STATUS.PICKED_UP, ORDER_STATUS.OUT_FOR_DELIVERY] },
  });

  if (activeOrder) {
    emitToOrder(activeOrder, SOCKET_EVENTS.DELIVERY_LOCATION, {
      orderId: activeOrder._id,
      location: { lat, lng, updatedAt: new Date().toISOString() },
    });
  }

  return sendSuccess(res, {
    message: 'Location updated.',
    data: { lat, lng, sharedWithOrder: Boolean(activeOrder) },
  });
});

export const getAssignments = asyncHandler(async (req, res) => {
  ensureApprovedPartner(req.user);

  const [activeAssignment, openAssignments] = await Promise.all([
    DeliveryAssignment.findOne({
      deliveryPartnerId: req.user._id,
      assignmentStatus: { $in: ['ACCEPTED', 'PICKED_UP', 'OUT_FOR_DELIVERY'] },
    }).populate({
      path: 'orderId',
      populate: [
        { path: 'restaurantId', select: 'restaurantName address phone location' },
        { path: 'customerId', select: 'name phone' },
      ],
    }),
    DeliveryAssignment.find({
      assignmentStatus: 'OPEN',
      declinedBy: { $ne: req.user._id },
    })
      .populate({
        path: 'orderId',
        populate: { path: 'restaurantId', select: 'restaurantName address phone' },
      })
      .sort({ createdAt: -1 })
      .limit(20),
  ]);

  return sendSuccess(res, {
    message: 'Delivery assignments fetched.',
    data: {
      activeAssignment,
      openAssignments,
    },
  });
});

export const acceptAssignment = asyncHandler(async (req, res) => {
  ensureApprovedPartner(req.user);

  const existingActive = await DeliveryAssignment.findOne({
    deliveryPartnerId: req.user._id,
    assignmentStatus: { $in: ['ACCEPTED', 'PICKED_UP', 'OUT_FOR_DELIVERY'] },
  });

  if (existingActive) {
    throw new ApiError(
      409,
      'You already have an active delivery assignment. Complete it before accepting another.'
    );
  }

  const assignment = await DeliveryAssignment.findOneAndUpdate(
    { _id: req.params.id, assignmentStatus: 'OPEN' },
    {
      $set: {
        deliveryPartnerId: req.user._id,
        assignmentStatus: 'ACCEPTED',
        acceptedAt: new Date(),
      },
    },
    { new: true }
  );

  if (!assignment) {
    throw new ApiError(409, 'This assignment is no longer available.');
  }

  const order = await Order.findByIdAndUpdate(
    assignment.orderId,
    { $set: { deliveryPartnerId: req.user._id } },
    { new: true }
  );

  if (order) {
    await createNotification({
      userId: order.customerId,
      title: 'Delivery Partner Assigned',
      message: `${req.user.name} has accepted your delivery for order ${order.orderNumber}.`,
      category: 'DELIVERY_ASSIGNMENT',
      relatedOrderId: order._id,
      relatedUrl: `/account/orders/${order._id}`,
    });

    emitToOrder(order, SOCKET_EVENTS.DELIVERY_ACCEPTED, {
      orderId: order._id,
      deliveryPartner: {
        _id: req.user._id,
        name: req.user.name,
        phone: req.user.phone,
        vehicleType: req.user.deliveryProfile?.vehicleType,
      },
    });
  }

  return sendSuccess(res, {
    message: 'Delivery assignment accepted.',
    data: { assignment },
  });
});

export const declineAssignment = asyncHandler(async (req, res) => {
  ensureApprovedPartner(req.user);
  const assignment = await DeliveryAssignment.findOneAndUpdate(
    { _id: req.params.id, assignmentStatus: 'OPEN' },
    { $addToSet: { declinedBy: req.user._id } },
    { new: true }
  );
  if (!assignment) {
    throw new ApiError(404, 'Open delivery assignment not found.');
  }
  return sendSuccess(res, { message: 'Assignment declined.' });
});

export const updateDeliveryOrderStatus = asyncHandler(async (req, res) => {
  ensureApprovedPartner(req.user);
  const { status } = req.body;

  const expectedPrevStatus =
    status === ORDER_STATUS.PICKED_UP
      ? ORDER_STATUS.READY_FOR_PICKUP
      : status === ORDER_STATUS.OUT_FOR_DELIVERY
        ? ORDER_STATUS.PICKED_UP
        : status === ORDER_STATUS.DELIVERED
          ? ORDER_STATUS.OUT_FOR_DELIVERY
          : null;

  const order = await runWithOptionalTransaction(async (session) => {
    const sessionOpts = session ? { session } : {};
    const existing = await Order.findOne(
      {
        _id: req.params.id,
        deliveryPartnerId: req.user._id,
      },
      null,
      sessionOpts
    );
    if (!existing) throw new ApiError(404, 'Assigned order not found.');

    if (!expectedPrevStatus || existing.orderStatus !== expectedPrevStatus) {
      throw new ApiError(
        400,
        `Invalid delivery status transition from ${existing.orderStatus} to ${status}.`
      );
    }

    const markCodPaid =
      status === ORDER_STATUS.DELIVERED && existing.paymentMethod === PAYMENT_METHOD.COD;

    const updatedOrder = await Order.findOneAndUpdate(
      {
        _id: existing._id,
        deliveryPartnerId: req.user._id,
        orderStatus: expectedPrevStatus,
      },
      {
        $set: {
          orderStatus: status,
          ...(markCodPaid ? { paymentStatus: PAYMENT_STATUS.PAID } : {}),
        },
        $push: {
          statusHistory: {
            status,
            updatedBy: req.user._id,
            note: `Delivery partner marked ${status.replace(/_/g, ' ')}`,
          },
        },
      },
      { new: true, ...sessionOpts }
    );

    if (!updatedOrder) {
      throw new ApiError(409, 'Order status changed concurrently. Please refresh and try again.');
    }

    const assignment = await DeliveryAssignment.findOne(
      {
        orderId: updatedOrder._id,
        deliveryPartnerId: req.user._id,
      },
      null,
      sessionOpts
    );

    if (status === ORDER_STATUS.PICKED_UP && assignment) {
      await DeliveryAssignment.findByIdAndUpdate(
        assignment._id,
        { $set: { assignmentStatus: 'PICKED_UP', pickedUpAt: new Date() } },
        sessionOpts
      );
    } else if (status === ORDER_STATUS.OUT_FOR_DELIVERY && assignment) {
      await DeliveryAssignment.findByIdAndUpdate(
        assignment._id,
        { $set: { assignmentStatus: 'OUT_FOR_DELIVERY' } },
        sessionOpts
      );
    } else if (status === ORDER_STATUS.DELIVERED) {
      if (markCodPaid) {
        await Payment.findOneAndUpdate(
          { orderId: updatedOrder._id },
          {
            $set: {
              paymentStatus: 'CAPTURED',
              transactionReference: `COD-${updatedOrder.orderNumber}`,
            },
          },
          sessionOpts
        );
      }

      const earning = assignment?.deliveryEarning || 40;
      if (assignment) {
        await DeliveryAssignment.findByIdAndUpdate(
          assignment._id,
          { $set: { assignmentStatus: 'DELIVERED', deliveredAt: new Date() } },
          sessionOpts
        );
      }

      await User.findByIdAndUpdate(
        req.user._id,
        {
          $inc: {
            'deliveryProfile.totalDeliveries': 1,
            'deliveryProfile.totalEarnings': earning,
          },
        },
        sessionOpts
      );

      const restaurant = await Restaurant.findById(updatedOrder.restaurantId, null, sessionOpts);
      const commissionRate = restaurant?.commissionRate ?? 15;
      const commissionAmount =
        Math.round(((updatedOrder.subtotal * commissionRate) / 100) * 100) / 100;
      const restaurantPayout =
        Math.round((updatedOrder.subtotal - commissionAmount) * 100) / 100;

      await Transaction.insertMany(
        [
          {
            orderId: updatedOrder._id,
            deliveryPartnerId: req.user._id,
            type: 'DELIVERY_PAYOUT',
            amount: earning,
            description: `Delivery payout for ${updatedOrder.orderNumber}`,
          },
          {
            orderId: updatedOrder._id,
            restaurantId: updatedOrder.restaurantId,
            type: 'PLATFORM_COMMISSION',
            amount: commissionAmount,
            description: `Platform commission (${commissionRate}%) for ${updatedOrder.orderNumber}`,
          },
          {
            orderId: updatedOrder._id,
            restaurantId: updatedOrder.restaurantId,
            type: 'RESTAURANT_PAYOUT',
            amount: restaurantPayout,
            description: `Restaurant net payout for ${updatedOrder.orderNumber}`,
          },
        ],
        sessionOpts
      );
    }

    return updatedOrder;
  });

  if (status === ORDER_STATUS.PICKED_UP) {
    emitToOrder(order, SOCKET_EVENTS.DELIVERY_PICKEDUP, {
      orderId: order._id,
      orderStatus: status,
    });
    await createNotification({
      userId: order.customerId,
      title: 'Order Picked Up',
      message: `${req.user.name} picked up your order ${order.orderNumber}.`,
      category: 'PICKUP_CONFIRMATION',
      relatedOrderId: order._id,
      relatedUrl: `/account/orders/${order._id}`,
    });
  } else if (status === ORDER_STATUS.OUT_FOR_DELIVERY) {
    emitToOrder(order, SOCKET_EVENTS.DELIVERY_OUT_FOR_DELIVERY, {
      orderId: order._id,
      orderStatus: status,
    });
    await createNotification({
      userId: order.customerId,
      title: 'Out for Delivery',
      message: `Your order ${order.orderNumber} is on the way!`,
      category: 'OUT_FOR_DELIVERY',
      relatedOrderId: order._id,
      relatedUrl: `/account/orders/${order._id}`,
    });
  } else if (status === ORDER_STATUS.DELIVERED) {
    emitToOrder(order, SOCKET_EVENTS.DELIVERY_DELIVERED, {
      orderId: order._id,
      orderStatus: status,
    });

    await createNotification({
      userId: order.customerId,
      title: 'Order Delivered!',
      message: `Your order ${order.orderNumber} has been delivered. Enjoy your meal!`,
      category: 'DELIVERY_COMPLETION',
      relatedOrderId: order._id,
      relatedUrl: `/account/orders/${order._id}`,
    });
  }

  return sendSuccess(res, {
    message: `Order marked as ${status.replace(/_/g, ' ')}.`,
    data: { order },
  });
});

export const getDeliveryHistory = asyncHandler(async (req, res) => {
  const assignments = await DeliveryAssignment.find({
    deliveryPartnerId: req.user._id,
    assignmentStatus: 'DELIVERED',
  })
    .populate({
      path: 'orderId',
      select: 'orderNumber total deliveryAddress createdAt',
      populate: { path: 'restaurantId', select: 'restaurantName address' },
    })
    .sort({ deliveredAt: -1 })
    .limit(50);

  return sendSuccess(res, {
    message: 'Delivery history fetched.',
    data: { history: assignments },
  });
});

export const getDeliveryEarnings = asyncHandler(async (req, res) => {
  const now = new Date();
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

  const [summaryAgg, dailyBreakdown] = await Promise.all([
    DeliveryAssignment.aggregate([
      {
        $match: {
          deliveryPartnerId: req.user._id,
          assignmentStatus: 'DELIVERED',
        },
      },
      {
        $group: {
          _id: null,
          totalDeliveries: { $sum: 1 },
          totalEarnings: { $sum: '$deliveryEarning' },
          todayEarnings: {
            $sum: {
              $cond: [{ $gte: ['$deliveredAt', startOfDay] }, '$deliveryEarning', 0],
            },
          },
          monthEarnings: {
            $sum: {
              $cond: [{ $gte: ['$deliveredAt', startOfMonth] }, '$deliveryEarning', 0],
            },
          },
        },
      },
    ]),
    DeliveryAssignment.aggregate([
      {
        $match: {
          deliveryPartnerId: req.user._id,
          assignmentStatus: 'DELIVERED',
        },
      },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$deliveredAt' } },
          earnings: { $sum: '$deliveryEarning' },
          deliveries: { $sum: 1 },
        },
      },
      { $sort: { _id: -1 } },
      { $limit: 14 },
    ]),
  ]);

  return sendSuccess(res, {
    message: 'Earnings summary fetched.',
    data: {
      summary: summaryAgg[0] || {
        totalDeliveries: 0,
        totalEarnings: 0,
        todayEarnings: 0,
        monthEarnings: 0,
      },
      dailyBreakdown,
    },
  });
});

export const updateDeliveryProfile = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id);
  if (req.body.name) user.name = req.body.name;
  if (req.body.phone) user.phone = req.body.phone;
  if (req.body.vehicleType) user.deliveryProfile.vehicleType = req.body.vehicleType;
  if (req.body.vehicleNumber !== undefined) {
    user.deliveryProfile.vehicleNumber = req.body.vehicleNumber;
  }
  if (req.body.licenseNumber !== undefined) {
    user.deliveryProfile.licenseNumber = req.body.licenseNumber;
  }
  await user.save();

  return sendSuccess(res, {
    message: 'Delivery profile updated.',
    data: { user: user.toSafeJSON() },
  });
});
