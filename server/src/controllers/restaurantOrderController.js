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
  PAYMENT_STATUS,
  ROLES,
  SOCKET_EVENTS,
} from '../utils/constants.js';
import { createNotification } from '../services/notificationService.js';
import { emitToOrder, emitToRole } from '../sockets/index.js';
import { getPlatformSettings } from '../services/pricingService.js';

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

  const filter = { restaurantId: restaurant._id };
  if (req.query.status) {
    filter.orderStatus = req.query.status;
  }

  const orders = await Order.find(filter)
    .populate('customerId', 'name phone')
    .populate('deliveryPartnerId', 'name phone deliveryProfile.vehicleType')
    .sort({ createdAt: -1 })
    .limit(50);

  return sendSuccess(res, {
    message: 'Restaurant orders fetched.',
    data: { orders },
  });
});

export const acceptOrder = asyncHandler(async (req, res) => {
  const restaurant = await getOwnedApprovedRestaurant(req.user._id);
  const order = await Order.findOne({ _id: req.params.id, restaurantId: restaurant._id });
  if (!order) throw new ApiError(404, 'Order not found.');

  if (order.orderStatus !== ORDER_STATUS.ORDER_PLACED) {
    throw new ApiError(
      400,
      `Cannot accept order in ${order.orderStatus.replace(/_/g, ' ')} status.`
    );
  }

  order.orderStatus = ORDER_STATUS.RESTAURANT_ACCEPTED;
  order.statusHistory.push({
    status: ORDER_STATUS.RESTAURANT_ACCEPTED,
    updatedBy: req.user._id,
    note: 'Order accepted by restaurant',
  });
  await order.save();

  await createNotification({
    userId: order.customerId,
    title: 'Order Accepted!',
    message: `${restaurant.restaurantName} accepted your order ${order.orderNumber}.`,
    category: 'ORDER_ACCEPTED',
    relatedOrderId: order._id,
    relatedUrl: `/account/orders/${order._id}`,
  });

  emitToOrder(order, SOCKET_EVENTS.ORDER_ACCEPTED, {
    orderId: order._id,
    orderStatus: order.orderStatus,
  });

  return sendSuccess(res, {
    message: 'Order accepted.',
    data: { order },
  });
});

export const rejectOrder = asyncHandler(async (req, res) => {
  const restaurant = await getOwnedApprovedRestaurant(req.user._id);
  const order = await Order.findOne({ _id: req.params.id, restaurantId: restaurant._id });
  if (!order) throw new ApiError(404, 'Order not found.');

  if (order.orderStatus !== ORDER_STATUS.ORDER_PLACED) {
    throw new ApiError(
      400,
      `Cannot reject order in ${order.orderStatus.replace(/_/g, ' ')} status.`
    );
  }

  order.orderStatus = ORDER_STATUS.RESTAURANT_REJECTED;
  order.rejectionReason = req.body.reason;
  order.statusHistory.push({
    status: ORDER_STATUS.RESTAURANT_REJECTED,
    updatedBy: req.user._id,
    note: `Rejected: ${req.body.reason}`,
  });

  if (order.paymentStatus === PAYMENT_STATUS.PAID) {
    order.paymentStatus = PAYMENT_STATUS.REFUND_PENDING;
    const payment = await Payment.findOne({ orderId: order._id, paymentStatus: 'CAPTURED' });
    await Refund.create({
      orderId: order._id,
      paymentId: payment?._id || null,
      customerId: order.customerId,
      amount: order.total,
      reason: `Restaurant rejected: ${req.body.reason}`,
      status: 'PENDING',
    });
  }

  await order.save();

  await createNotification({
    userId: order.customerId,
    title: 'Order Rejected',
    message: `${restaurant.restaurantName} could not fulfill ${order.orderNumber}: ${req.body.reason}`,
    category: 'ORDER_REJECTED',
    relatedOrderId: order._id,
    relatedUrl: `/account/orders/${order._id}`,
  });

  emitToOrder(order, SOCKET_EVENTS.ORDER_REJECTED, {
    orderId: order._id,
    orderStatus: order.orderStatus,
    reason: req.body.reason,
  });

  return sendSuccess(res, {
    message: 'Order rejected.',
    data: { order },
  });
});

export const updateRestaurantOrderStatus = asyncHandler(async (req, res) => {
  const restaurant = await getOwnedApprovedRestaurant(req.user._id);
  const order = await Order.findOne({ _id: req.params.id, restaurantId: restaurant._id });
  if (!order) throw new ApiError(404, 'Order not found.');

  const { status } = req.body;
  const validNext =
    (order.orderStatus === ORDER_STATUS.RESTAURANT_ACCEPTED &&
      status === ORDER_STATUS.PREPARING) ||
    (order.orderStatus === ORDER_STATUS.PREPARING &&
      status === ORDER_STATUS.READY_FOR_PICKUP);

  if (!validNext) {
    throw new ApiError(
      400,
      `Invalid status transition from ${order.orderStatus} to ${status} for restaurant.`
    );
  }

  order.orderStatus = status;
  order.statusHistory.push({
    status,
    updatedBy: req.user._id,
    note: `Updated to ${status.replace(/_/g, ' ')}`,
  });
  await order.save();

  if (status === ORDER_STATUS.PREPARING) {
    await createNotification({
      userId: order.customerId,
      title: 'Cooking Started',
      message: `${restaurant.restaurantName} is preparing your order ${order.orderNumber}.`,
      category: 'ORDER_PREPARATION',
      relatedOrderId: order._id,
      relatedUrl: `/account/orders/${order._id}`,
    });
    emitToOrder(order, SOCKET_EVENTS.ORDER_PREPARING, {
      orderId: order._id,
      orderStatus: order.orderStatus,
    });
  }

  if (status === ORDER_STATUS.READY_FOR_PICKUP) {
    const settings = await getPlatformSettings();
    const existingAssignment = await DeliveryAssignment.findOne({ orderId: order._id });
    if (!existingAssignment) {
      const assignment = await DeliveryAssignment.create({
        orderId: order._id,
        assignmentStatus: 'OPEN',
        deliveryEarning: settings.deliveryPartnerBasePayout || 40,
      });

      emitToRole(ROLES.DELIVERY, SOCKET_EVENTS.DELIVERY_ASSIGNED, {
        assignmentId: assignment._id,
        orderId: order._id,
        orderNumber: order.orderNumber,
        restaurantName: restaurant.restaurantName,
        city: restaurant.address.city,
        deliveryEarning: assignment.deliveryEarning,
      });
    }

    emitToOrder(order, SOCKET_EVENTS.ORDER_READY, {
      orderId: order._id,
      orderStatus: order.orderStatus,
    });
  }

  return sendSuccess(res, {
    message: `Order updated to ${status.replace(/_/g, ' ')}.`,
    data: { order },
  });
});
