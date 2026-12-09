import { z } from 'zod';
import { DeliveryAssignment } from '../models/DeliveryAssignment.js';
import { Order } from '../models/Order.js';
import { Payment } from '../models/Payment.js';
import { Refund } from '../models/Refund.js';
import { Restaurant } from '../models/Restaurant.js';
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
import { createNotification, resolveUserRecipient } from '../services/notificationService.js';
import { emitDeliveryAssignmentOffer } from '../sockets/index.js';
import { getPlatformSettings } from '../services/pricingService.js';
import { runWithOptionalTransaction } from '../config/db.js';
import { assertValidOrderTransition, emitCommittedOrderLifecycle } from '../services/orderLifecycleService.js';

export const rejectOrderSchema = z.object({
  reason: z.string().trim().min(3, 'Rejection reason is required').max(300),
});

export const updateRestaurantOrderStatusSchema = z.object({
  status: z.enum([ORDER_STATUS.PREPARING, ORDER_STATUS.READY_FOR_PICKUP]),
});

async function getOwnedApprovedRestaurant(userId) {
  const restaurant = await Restaurant.findOne({ ownerId: userId });
  if (!restaurant) throw new ApiError(404, 'Restaurant profile not found.');
  if (restaurant.approvalStatus !== APPROVAL_STATUS.APPROVED) {
    throw new ApiError(
      403,
      `Restaurant status is ${restaurant.approvalStatus}. Only approved restaurants can manage live orders.`
    );
  }
  return restaurant;
}

export const listRestaurantOrders = asyncHandler(async (req, res) => {
  const restaurant = await Restaurant.findOne({ ownerId: req.user._id });
  if (!restaurant) throw new ApiError(404, 'Restaurant profile not found.');

  if ([APPROVAL_STATUS.SUSPENDED, APPROVAL_STATUS.REJECTED].includes(restaurant.approvalStatus)) {
    throw new ApiError(
      403,
      `Restaurant status is ${restaurant.approvalStatus}. Live order operations are suspended.`
    );
  }

  const filter = { restaurantId: restaurant._id };
  if (req.query.status && Object.values(ORDER_STATUS).includes(req.query.status)) {
    filter.orderStatus = req.query.status;
  }

  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));
  const skip = (page - 1) * limit;

  const [orders, total] = await Promise.all([
    Order.find(filter)
      .populate('customerId', 'name phone')
      .populate('deliveryPartnerId', 'name phone deliveryProfile.vehicleType')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit),
    Order.countDocuments(filter),
  ]);

  return sendSuccess(res, {
    message: 'Restaurant orders fetched.',
    data: { orders, approvalStatus: restaurant.approvalStatus },
    meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
  });
});

export const acceptOrder = asyncHandler(async (req, res) => {
  const restaurant = await getOwnedApprovedRestaurant(req.user._id);
  const order = await runWithOptionalTransaction(async (session) => {
    const sessionOpts = session ? { session } : {};
    const existing = await Order.findOne(
      { _id: req.params.id, restaurantId: restaurant._id },
      null,
      sessionOpts
    );
    if (!existing) throw new ApiError(404, 'Order not found.');

    assertValidOrderTransition(
      existing.orderStatus,
      ORDER_STATUS.RESTAURANT_ACCEPTED,
      'restaurant'
    );

    if (
      existing.paymentMethod === PAYMENT_METHOD.RAZORPAY &&
      existing.paymentStatus === PAYMENT_STATUS.FAILED
    ) {
      throw new ApiError(400, 'Cannot accept an order whose online payment failed.');
    }

    const updatedOrder = await Order.findOneAndUpdate(
      {
        _id: existing._id,
        restaurantId: restaurant._id,
        orderStatus: ORDER_STATUS.ORDER_PLACED,
      },
      {
        $set: { orderStatus: ORDER_STATUS.RESTAURANT_ACCEPTED },
        $push: {
          statusHistory: {
            status: ORDER_STATUS.RESTAURANT_ACCEPTED,
            updatedBy: req.user._id,
            note: 'Order accepted by restaurant',
          },
        },
      },
      { new: true, ...sessionOpts }
    );

    if (!updatedOrder) {
      throw new ApiError(409, 'Order status changed concurrently. Please refresh and try again.');
    }

    return updatedOrder;
  });

  await createNotification({
    userId: order.customerId,
    title: 'Order Accepted!',
    message: `${restaurant.restaurantName} accepted your order ${order.orderNumber}.`,
    category: 'ORDER_ACCEPTED',
    relatedOrderId: order._id,
    relatedUrl: `/account/orders/${order._id}`,
  });

  emitCommittedOrderLifecycle(order, SOCKET_EVENTS.ORDER_ACCEPTED);

  return sendSuccess(res, {
    message: 'Order accepted.',
    data: { order },
  });
});

export const rejectOrder = asyncHandler(async (req, res) => {
  const restaurant = await getOwnedApprovedRestaurant(req.user._id);
  const order = await runWithOptionalTransaction(async (session) => {
    const sessionOpts = session ? { session } : {};
    const existing = await Order.findOne(
      { _id: req.params.id, restaurantId: restaurant._id },
      null,
      sessionOpts
    );
    if (!existing) throw new ApiError(404, 'Order not found.');

    assertValidOrderTransition(
      existing.orderStatus,
      ORDER_STATUS.RESTAURANT_REJECTED,
      'restaurant'
    );

    const needsRefund = existing.paymentStatus === PAYMENT_STATUS.PAID;
    const updatedOrder = await Order.findOneAndUpdate(
      {
        _id: existing._id,
        restaurantId: restaurant._id,
        orderStatus: ORDER_STATUS.ORDER_PLACED,
      },
      {
        $set: {
          orderStatus: ORDER_STATUS.RESTAURANT_REJECTED,
          rejectionReason: req.body.reason,
          ...(needsRefund ? { paymentStatus: PAYMENT_STATUS.REFUND_PENDING } : {}),
        },
        $push: {
          statusHistory: {
            status: ORDER_STATUS.RESTAURANT_REJECTED,
            updatedBy: req.user._id,
            note: `Rejected: ${req.body.reason}`,
          },
        },
      },
      { new: true, ...sessionOpts }
    );

    if (!updatedOrder) {
      throw new ApiError(409, 'Order status changed concurrently. Please refresh and try again.');
    }

    if (needsRefund) {
      const payment = await Payment.findOne(
        { orderId: updatedOrder._id, paymentStatus: 'CAPTURED' },
        null,
        sessionOpts
      );
      await Refund.create(
        [
          {
            orderId: updatedOrder._id,
            paymentId: payment?._id || null,
            customerId: updatedOrder.customerId,
            amount: updatedOrder.total,
            reason: `Restaurant rejected: ${req.body.reason}`,
            status: 'PENDING',
          },
        ],
        sessionOpts
      );
    }

    return updatedOrder;
  });

  const customerRecipient = await resolveUserRecipient(order.customerId);
  const refundNote =
    order.paymentStatus === PAYMENT_STATUS.REFUND_PENDING
      ? `${req.body.reason} (Refund of ₹${order.total} queued)`
      : req.body.reason;

  await createNotification({
    userId: order.customerId,
    title: 'Order Rejected',
    message: `${restaurant.restaurantName} could not fulfill ${order.orderNumber}: ${req.body.reason}`,
    category: 'ORDER_REJECTED',
    relatedOrderId: order._id,
    relatedUrl: `/account/orders/${order._id}`,
    emailTo: customerRecipient.email,
    recipientName: customerRecipient.name,
    dedupeKey: `order_status:${order._id.toString()}:RESTAURANT_REJECTED`,
    templateKey: 'ORDER_STATUS_UPDATE',
    templateData: {
      orderNumber: order.orderNumber,
      restaurantName: restaurant.restaurantName,
      orderStatus: ORDER_STATUS.RESTAURANT_REJECTED,
      total: order.total,
      reason: refundNote,
    },
  });

  emitCommittedOrderLifecycle(order, SOCKET_EVENTS.ORDER_REJECTED, {
    reason: req.body.reason,
  });

  return sendSuccess(res, {
    message: 'Order rejected.',
    data: { order },
  });
});

export const updateRestaurantOrderStatus = asyncHandler(async (req, res) => {
  const restaurant = await getOwnedApprovedRestaurant(req.user._id);
  const { status } = req.body;
  const expectedPrevStatus =
    status === ORDER_STATUS.PREPARING
      ? ORDER_STATUS.RESTAURANT_ACCEPTED
      : status === ORDER_STATUS.READY_FOR_PICKUP
        ? ORDER_STATUS.PREPARING
        : null;

  let createdAssignment = null;
  const settings = status === ORDER_STATUS.READY_FOR_PICKUP ? await getPlatformSettings() : null;

  const order = await runWithOptionalTransaction(async (session) => {
    const sessionOpts = session ? { session } : {};
    const existing = await Order.findOne(
      { _id: req.params.id, restaurantId: restaurant._id },
      null,
      sessionOpts
    );
    if (!existing) throw new ApiError(404, 'Order not found.');

    if (!expectedPrevStatus) {
      throw new ApiError(400, `Invalid restaurant order status ${status}.`);
    }
    assertValidOrderTransition(existing.orderStatus, status, 'restaurant');
    if (existing.orderStatus !== expectedPrevStatus) {
      throw new ApiError(
        400,
        `Invalid status transition from ${existing.orderStatus} to ${status} for restaurant.`
      );
    }

    const updatedOrder = await Order.findOneAndUpdate(
      {
        _id: existing._id,
        restaurantId: restaurant._id,
        orderStatus: expectedPrevStatus,
      },
      {
        $set: { orderStatus: status },
        $push: {
          statusHistory: {
            status,
            updatedBy: req.user._id,
            note: `Updated to ${status.replace(/_/g, ' ')}`,
          },
        },
      },
      { new: true, ...sessionOpts }
    );

    if (!updatedOrder) {
      throw new ApiError(409, 'Order status changed concurrently. Please refresh and try again.');
    }

    if (status === ORDER_STATUS.READY_FOR_PICKUP) {
      const existingAssignment = await DeliveryAssignment.findOne(
        { orderId: updatedOrder._id },
        null,
        sessionOpts
      );
      if (!existingAssignment) {
        const [assignment] = await DeliveryAssignment.create(
          [
            {
              orderId: updatedOrder._id,
              assignmentStatus: 'OPEN',
              deliveryEarning: settings?.deliveryPartnerBasePayout || 40,
            },
          ],
          sessionOpts
        );
        createdAssignment = assignment;
      }
    }

    return updatedOrder;
  });

  if (status === ORDER_STATUS.PREPARING) {
    await createNotification({
      userId: order.customerId,
      title: 'Cooking Started',
      message: `${restaurant.restaurantName} is preparing your order ${order.orderNumber}.`,
      category: 'ORDER_PREPARATION',
      relatedOrderId: order._id,
      relatedUrl: `/account/orders/${order._id}`,
    });
    emitCommittedOrderLifecycle(order, SOCKET_EVENTS.ORDER_PREPARING);
  }

  if (status === ORDER_STATUS.READY_FOR_PICKUP) {
    if (createdAssignment) {
      emitDeliveryAssignmentOffer(createdAssignment, SOCKET_EVENTS.DELIVERY_ASSIGNED, {
        assignmentId: createdAssignment._id.toString(),
        orderId: order._id.toString(),
        orderNumber: order.orderNumber,
        restaurantName: restaurant.restaurantName,
        city: restaurant.address.city,
        deliveryEarning: createdAssignment.deliveryEarning,
      });
    }

    emitCommittedOrderLifecycle(order, SOCKET_EVENTS.ORDER_READY);
  }

  return sendSuccess(res, {
    message: `Order updated to ${status.replace(/_/g, ' ')}.`,
    data: { order },
  });
});
