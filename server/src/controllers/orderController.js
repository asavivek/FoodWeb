import crypto from 'crypto';
import { z } from 'zod';
import { Address } from '../models/Address.js';
import { Cart } from '../models/Cart.js';
import { Coupon } from '../models/Coupon.js';
import { MenuItem } from '../models/MenuItem.js';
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
  ROLES,
  SOCKET_EVENTS,
} from '../utils/constants.js';
import { calculateCartTotals, resolveMenuItemSelections } from '../services/pricingService.js';
import {
  createNotification,
  resolveRestaurantOwnerRecipient,
} from '../services/notificationService.js';
import { emitToOrder } from '../sockets/index.js';
import { DeliveryAssignment } from '../models/DeliveryAssignment.js';
import {
  assertValidOrderTransition,
  buildOrderEventPayload,
  emitCommittedOrderLifecycle,
} from '../services/orderLifecycleService.js';
import { recordActivity } from '../services/activityLogService.js';
import { runWithOptionalTransaction } from '../config/db.js';
import { isPaymentSandboxEnabled, isRazorpayConfigured } from '../services/razorpayService.js';

export const createOrderSchema = z.object({
  addressId: z.string().min(1, 'Delivery address is required'),
  paymentMethod: z.enum([PAYMENT_METHOD.COD, PAYMENT_METHOD.RAZORPAY]),
  specialInstructions: z.string().trim().max(400).optional().default(''),
  idempotencyKey: z.string().trim().min(8).max(120).optional(),
});

export const cancelOrderSchema = z.object({
  reason: z.string().trim().min(3, 'Cancellation reason is required').max(300),
});

function generateOrderNumber() {
  const datePart = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  const randPart = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `FW-${datePart}-${randPart}`;
}

export const createOrder = asyncHandler(async (req, res) => {
  const { addressId, paymentMethod, specialInstructions, idempotencyKey } = req.body;

  if (idempotencyKey) {
    const existingOrder = await Order.findOne({
      customerId: req.user._id,
      idempotencyKey,
    });
    if (existingOrder) {
      return sendSuccess(res, {
        statusCode: 200,
        message: 'Order already placed.',
        data: { order: existingOrder, idempotentReplay: true },
      });
    }
  }

  if (
    paymentMethod === PAYMENT_METHOD.RAZORPAY &&
    !isRazorpayConfigured() &&
    !isPaymentSandboxEnabled()
  ) {
    throw new ApiError(
      503,
      'Online payment is currently unavailable because Razorpay is not configured.'
    );
  }

  const [cart, address] = await Promise.all([
    Cart.findOne({ userId: req.user._id }),
    Address.findOne({ _id: addressId, userId: req.user._id }),
  ]);

  if (!cart || cart.items.length === 0) {
    throw new ApiError(400, 'Your cart is empty.');
  }
  if (!address) {
    throw new ApiError(404, 'Selected delivery address was not found.');
  }

  const restaurant = await Restaurant.findById(cart.restaurantId);
  if (!restaurant || restaurant.approvalStatus !== APPROVAL_STATUS.APPROVED) {
    throw new ApiError(400, 'This restaurant is currently unavailable.');
  }
  if (!restaurant.isOpen || !restaurant.isDeliveryAvailable) {
    throw new ApiError(400, `${restaurant.restaurantName} is currently closed or not delivering.`);
  }

  // Server-authoritative recalculation with strict availability check
  const totals = await calculateCartTotals({
    items: cart.items,
    restaurant,
    couponCode: cart.couponCode,
    userId: req.user._id,
    strictAvailability: true,
  });

  if (totals.subtotal < restaurant.minimumOrder) {
    throw new ApiError(
      400,
      `Minimum order amount for ${restaurant.restaurantName} is ₹${restaurant.minimumOrder}.`
    );
  }

  let order;
  try {
    order = await runWithOptionalTransaction(async (session) => {
      const sessionOpts = session ? { session } : {};

      // Atomically claim and clear non-empty cart inside transaction to block concurrent duplicate checkout
      const claimedCart = await Cart.findOneAndUpdate(
        { _id: cart._id, 'items.0': { $exists: true } },
        { $set: { items: [], restaurantId: null, couponCode: '' } },
        { new: false, ...sessionOpts }
      );
      if (!claimedCart) {
        if (idempotencyKey) {
          for (let i = 0; i < 6; i++) {
            const existingOrder = await Order.findOne({
              customerId: req.user._id,
              idempotencyKey,
            });
            if (existingOrder) {
              return { order: existingOrder, idempotentReplay: true };
            }
            await new Promise((r) => setTimeout(r, 40));
          }
        }
        throw new ApiError(409, 'This cart has already been checked out.');
      }

      let couponReservedForRollback = null;
      try {
        // Reserve coupon usage atomically BEFORE creating order/payment records
        if (totals.appliedCoupon) {
          const updatedExistingCoupon = await Coupon.findOneAndUpdate(
            {
              code: totals.appliedCoupon,
              isActive: true,
              $expr: { $lt: ['$usedCount', '$usageLimit'] },
              usedBy: {
                $elemMatch: {
                  userId: req.user._id,
                },
              },
            },
            {
              $inc: { usedCount: 1, 'usedBy.$.count': 1 },
            },
            { new: true, ...sessionOpts }
          );

          if (updatedExistingCoupon) {
            couponReservedForRollback = { mode: 'existing', code: totals.appliedCoupon };
            const entry = updatedExistingCoupon.usedBy.find(
              (u) => u.userId.toString() === req.user._id.toString()
            );
            if (entry && entry.count > updatedExistingCoupon.perUserLimit) {
              throw new ApiError(
                409,
                'You have reached the usage limit for this coupon.'
              );
            }
          } else {
            const addedNewUsage = await Coupon.findOneAndUpdate(
              {
                code: totals.appliedCoupon,
                isActive: true,
                $expr: { $lt: ['$usedCount', '$usageLimit'] },
                'usedBy.userId': { $ne: req.user._id },
              },
              {
                $inc: { usedCount: 1 },
                $push: { usedBy: { userId: req.user._id, count: 1 } },
              },
              { new: true, ...sessionOpts }
            );

            if (!addedNewUsage) {
              throw new ApiError(
                409,
                'This coupon reached its usage limit while your order was being placed.'
              );
            }
            couponReservedForRollback = { mode: 'new', code: totals.appliedCoupon };
          }
        }

        const [createdOrder] = await Order.create(
          [
            {
              orderNumber: generateOrderNumber(),
              customerId: req.user._id,
              restaurantId: restaurant._id,
              ...(idempotencyKey ? { idempotencyKey } : {}),
              items: totals.items.map((item) => ({
                menuItemId: item.menuItemId,
                name: item.name,
                image: item.image,
                foodType: item.foodType,
                basePrice: item.basePrice,
                quantity: item.quantity,
                selectedCustomizations: item.selectedCustomizations,
                selectedAddOns: item.selectedAddOns,
                specialInstructions: item.specialInstructions,
                unitPrice: item.unitPrice,
                lineTotal: item.lineTotal,
              })),
              deliveryAddress: {
                label: address.label,
                recipientName: address.recipientName,
                phone: address.phone,
                addressLine: address.addressLine,
                landmark: address.landmark,
                city: address.city,
                state: address.state,
                postalCode: address.postalCode,
                coordinates: address.coordinates,
              },
              subtotal: totals.subtotal,
              tax: totals.tax,
              deliveryFee: totals.deliveryFee,
              platformFee: totals.platformFee,
              discount: totals.discount,
              couponCode: totals.appliedCoupon || '',
              total: totals.total,
              paymentMethod,
              paymentStatus: PAYMENT_STATUS.PENDING,
              orderStatus: ORDER_STATUS.ORDER_PLACED,
              specialInstructions,
              estimatedDeliveryTime: restaurant.estimatedDeliveryTime || 35,
              statusHistory: [
                {
                  status: ORDER_STATUS.ORDER_PLACED,
                  updatedBy: req.user._id,
                  note: `Order placed via ${paymentMethod}`,
                },
              ],
            },
          ],
          sessionOpts
        );

        if (paymentMethod === PAYMENT_METHOD.COD) {
          await Payment.create(
            [
              {
                orderId: createdOrder._id,
                customerId: req.user._id,
                provider: 'COD',
                amount: createdOrder.total,
                currency: 'INR',
                paymentMethod: 'COD',
                paymentStatus: 'CREATED',
              },
            ],
            sessionOpts
          );
        }

        // Increment dish order counts
        await Promise.all(
          totals.items.map((item) =>
            MenuItem.findByIdAndUpdate(
              item.menuItemId,
              { $inc: { orderCount: item.quantity } },
              sessionOpts
            )
          )
        );

        return createdOrder;
      } catch (innerErr) {
        // When running outside a replica set (local standalone tests), restore claimed cart & coupon cleanly on failure
        if (!session && couponReservedForRollback) {
          if (couponReservedForRollback.mode === 'existing') {
            await Coupon.updateOne(
              { code: couponReservedForRollback.code, 'usedBy.userId': req.user._id },
              { $inc: { usedCount: -1, 'usedBy.$.count': -1 } }
            ).catch(() => {});
          } else {
            await Coupon.updateOne(
              { code: couponReservedForRollback.code },
              { $inc: { usedCount: -1 }, $pull: { usedBy: { userId: req.user._id } } }
            ).catch(() => {});
          }
        }
        if (!session && claimedCart) {
          await Cart.updateOne(
            { _id: cart._id },
            {
              $set: {
                items: claimedCart.items,
                restaurantId: claimedCart.restaurantId,
                couponCode: claimedCart.couponCode,
              },
            }
          ).catch(() => {});
        }
        throw innerErr;
      }
    });
  } catch (err) {
    if (err?.code === 11000 && idempotencyKey) {
      const existingOrder = await Order.findOne({
        customerId: req.user._id,
        idempotencyKey,
      });
      if (existingOrder) {
        return sendSuccess(res, {
          statusCode: 200,
          message: 'Order already placed.',
          data: { order: existingOrder, idempotentReplay: true },
        });
      }
    }
    throw err;
  }

  if (order?.idempotentReplay && order?.order) {
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Order already placed.',
      data: { order: order.order, idempotentReplay: true },
    });
  }

  // Notifications & Real-Time Broadcast
  const ownerRecipient = await resolveRestaurantOwnerRecipient(restaurant);
  await Promise.all([
    createNotification({
      userId: req.user._id,
      title: 'Order Placed',
      message: `Order ${order.orderNumber} has been sent to ${restaurant.restaurantName}.`,
      category: 'ORDER_CONFIRMATION',
      relatedOrderId: order._id,
      relatedUrl: `/account/orders/${order._id}`,
      emailTo: req.user.email,
      recipientName: req.user.name,
      dedupeKey: `order_placed:${order._id.toString()}:customer`,
      templateKey: 'ORDER_CONFIRMATION',
      templateData: {
        orderId: order._id.toString(),
        orderNumber: order.orderNumber,
        restaurantName: restaurant.restaurantName,
        total: order.total,
        paymentMethod: order.paymentMethod,
      },
    }),
    createNotification({
      userId: restaurant.ownerId,
      title: 'New Incoming Order!',
      message: `Order ${order.orderNumber} (₹${order.total}) awaiting your confirmation.`,
      category: 'ORDER_CONFIRMATION',
      relatedOrderId: order._id,
      relatedUrl: `/restaurant/orders/${order._id}`,
      emailTo: ownerRecipient.email,
      recipientName: ownerRecipient.name,
      dedupeKey: `order_placed:${order._id.toString()}:restaurant`,
      templateKey: 'RESTAURANT_NEW_ORDER',
      templateData: {
        orderId: order._id.toString(),
        orderNumber: order.orderNumber,
        restaurantName: restaurant.restaurantName,
        total: order.total,
        paymentMethod: order.paymentMethod,
      },
    }),
  ]);

  const createdPayload = buildOrderEventPayload(order, { total: order.total });
  emitToOrder(order, SOCKET_EVENTS.ORDER_CREATED, createdPayload);
  emitToOrder(order, SOCKET_EVENTS.ORDER_PLACED, createdPayload);

  await recordActivity({
    actorId: req.user._id,
    actorRole: req.user.role,
    action: 'ORDER_PLACED',
    targetType: 'Order',
    targetId: order._id,
    req,
  });

  return sendSuccess(res, {
    statusCode: 201,
    message: 'Order placed successfully!',
    data: { order },
  });
});

export const listMyOrders = asyncHandler(async (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(30, Math.max(1, Number(req.query.limit) || 10));
  const skip = (page - 1) * limit;

  const [orders, total] = await Promise.all([
    Order.find({ customerId: req.user._id })
      .populate('restaurantId', 'restaurantName slug logo address estimatedDeliveryTime')
      .populate('deliveryPartnerId', 'name phone')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit),
    Order.countDocuments({ customerId: req.user._id }),
  ]);

  return sendSuccess(res, {
    message: 'Orders fetched.',
    data: { orders },
    meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
  });
});

export const getOrderById = asyncHandler(async (req, res) => {
  const order = await Order.findById(req.params.id)
    .populate('restaurantId', 'restaurantName slug logo address location phone ownerId')
    .populate('customerId', 'name email phone')
    .populate('deliveryPartnerId', 'name phone deliveryProfile.vehicleType deliveryProfile.vehicleNumber deliveryProfile.currentLocation');

  if (!order) throw new ApiError(404, 'Order not found.');

  const uid = req.user._id.toString();
  const isAdmin = req.user.role === ROLES.ADMIN;
  const isCustomer = order.customerId?._id?.toString() === uid;
  const isRestaurantOwner = order.restaurantId?.ownerId?.toString() === uid;
  const isDeliveryPartner = order.deliveryPartnerId?._id?.toString() === uid;

  if (!isAdmin && !isCustomer && !isRestaurantOwner && !isDeliveryPartner) {
    throw new ApiError(403, 'You do not have permission to view this order.');
  }

  // Strip sensitive fields based on requester role
  const safeOrder = order.toObject();
  if (safeOrder.restaurantId && !isAdmin && !isRestaurantOwner) {
    delete safeOrder.restaurantId.ownerId;
  }
  if (safeOrder.customerId && isDeliveryPartner && !isAdmin) {
    delete safeOrder.customerId.email;
  }
  const activeDeliveryStatuses = [ORDER_STATUS.PICKED_UP, ORDER_STATUS.OUT_FOR_DELIVERY];
  if (
    safeOrder.deliveryPartnerId?.deliveryProfile &&
    !activeDeliveryStatuses.includes(order.orderStatus) &&
    !isAdmin &&
    !isDeliveryPartner
  ) {
    delete safeOrder.deliveryPartnerId.deliveryProfile.currentLocation;
  }

  return sendSuccess(res, {
    message: 'Order details fetched.',
    data: { order: safeOrder },
  });
});

export const cancelOrder = asyncHandler(async (req, res) => {
  const { reason } = req.body;
  const cancellableStatuses = [ORDER_STATUS.ORDER_PLACED, ORDER_STATUS.RESTAURANT_ACCEPTED];
  let refund = null;

  const order = await runWithOptionalTransaction(async (session) => {
    const sessionOpts = session ? { session } : {};
    const existingOrder = await Order.findOne(
      { _id: req.params.id, customerId: req.user._id },
      null,
      sessionOpts
    );
    if (!existingOrder) throw new ApiError(404, 'Order not found.');

    if (!cancellableStatuses.includes(existingOrder.orderStatus)) {
      throw new ApiError(
        400,
        `Order cannot be cancelled once it is ${existingOrder.orderStatus.replace(/_/g, ' ')}.`
      );
    }
    assertValidOrderTransition(existingOrder.orderStatus, ORDER_STATUS.CANCELLED, 'customer');

    const needsRefund = existingOrder.paymentStatus === PAYMENT_STATUS.PAID;
    const updatedOrder = await Order.findOneAndUpdate(
      {
        _id: existingOrder._id,
        customerId: req.user._id,
        orderStatus: { $in: cancellableStatuses },
      },
      {
        $set: {
          orderStatus: ORDER_STATUS.CANCELLED,
          cancellationReason: reason,
          cancelledBy: req.user._id,
          ...(needsRefund ? { paymentStatus: PAYMENT_STATUS.REFUND_PENDING } : {}),
        },
        $push: {
          statusHistory: {
            status: ORDER_STATUS.CANCELLED,
            updatedBy: req.user._id,
            note: `Cancelled by customer: ${reason}`,
          },
        },
      },
      { new: true, ...sessionOpts }
    );

    if (!updatedOrder) {
      throw new ApiError(409, 'Order status changed concurrently. Please refresh and try again.');
    }

    await DeliveryAssignment.updateMany(
      { orderId: updatedOrder._id, assignmentStatus: { $in: ['OPEN', 'ACCEPTED'] } },
      { $set: { assignmentStatus: 'CANCELLED', deliveryPartnerId: null } },
      sessionOpts
    );

    if (needsRefund) {
      const payment = await Payment.findOne(
        { orderId: updatedOrder._id, paymentStatus: 'CAPTURED' },
        null,
        sessionOpts
      );
      const [createdRefund] = await Refund.create(
        [
          {
            orderId: updatedOrder._id,
            paymentId: payment?._id || null,
            customerId: updatedOrder.customerId,
            amount: updatedOrder.total,
            reason: `Customer cancellation: ${reason}`,
            status: 'PENDING',
          },
        ],
        sessionOpts
      );
      refund = createdRefund;
    }

    return updatedOrder;
  });

  const restaurant = await Restaurant.findById(order.restaurantId).catch(() => null);
  const cancelTasks = [
    createNotification({
      userId: req.user._id,
      title: 'Order Cancelled',
      message: refund
        ? `Your order ${order.orderNumber} was cancelled. Refund of ₹${order.total} has been queued.`
        : `Your order ${order.orderNumber} has been cancelled.`,
      category: 'ORDER_REJECTED',
      relatedOrderId: order._id,
      relatedUrl: `/account/orders/${order._id}`,
      emailTo: req.user.email,
      recipientName: req.user.name,
      dedupeKey: `order_status:${order._id.toString()}:CANCELLED:customer`,
      templateKey: 'ORDER_STATUS_UPDATE',
      templateData: {
        orderNumber: order.orderNumber,
        restaurantName: restaurant?.restaurantName || '',
        orderStatus: ORDER_STATUS.CANCELLED,
        total: order.total,
        reason: refund ? `${reason} (Refund of ₹${order.total} queued)` : reason,
      },
    }),
  ];

  if (restaurant) {
    const ownerRecipient = await resolveRestaurantOwnerRecipient(restaurant);
    cancelTasks.push(
      createNotification({
        userId: restaurant.ownerId,
        title: 'Order Cancelled',
        message: `Order ${order.orderNumber} was cancelled by the customer.`,
        category: 'ORDER_REJECTED',
        relatedOrderId: order._id,
        relatedUrl: `/restaurant/orders/${order._id}`,
        emailTo: ownerRecipient.email,
        recipientName: ownerRecipient.name,
        dedupeKey: `order_status:${order._id.toString()}:CANCELLED:restaurant`,
        templateKey: 'ORDER_STATUS_UPDATE',
        templateData: {
          orderNumber: order.orderNumber,
          restaurantName: restaurant.restaurantName,
          orderStatus: ORDER_STATUS.CANCELLED,
          total: order.total,
          reason,
        },
      })
    );
  }
  await Promise.all(cancelTasks);

  emitCommittedOrderLifecycle(order, SOCKET_EVENTS.ORDER_CANCELLED, { reason });

  return sendSuccess(res, {
    message: 'Order cancelled successfully.',
    data: { order, refund },
  });
});

export const reorderPastOrder = asyncHandler(async (req, res) => {
  const order = await Order.findOne({ _id: req.params.id, customerId: req.user._id });
  if (!order) throw new ApiError(404, 'Order not found.');

  const restaurant = await Restaurant.findById(order.restaurantId);
  if (!restaurant || restaurant.approvalStatus !== APPROVAL_STATUS.APPROVED) {
    throw new ApiError(400, 'This restaurant is currently unavailable.');
  }
  if (!restaurant.isOpen || !restaurant.isDeliveryAvailable) {
    throw new ApiError(400, `${restaurant.restaurantName} is currently closed or not delivering.`);
  }

  const cart =
    (await Cart.findOne({ userId: req.user._id })) ||
    new Cart({ userId: req.user._id, items: [] });

  cart.restaurantId = restaurant._id;
  cart.couponCode = '';
  cart.items = [];

  for (const snap of order.items) {
    const dbItem = await MenuItem.findById(snap.menuItemId);
    if (!dbItem || !dbItem.availability) continue;

    let resolved;
    try {
      resolved = resolveMenuItemSelections(
        dbItem,
        snap.selectedCustomizations || [],
        snap.selectedAddOns || []
      );
    } catch {
      // Skip items whose required customization options were removed from the menu
      continue;
    }

    const qty = Math.min(50, Math.max(1, snap.quantity || 1));
    cart.items.push({
      menuItemId: dbItem._id,
      name: dbItem.name,
      image: dbItem.image?.url || '',
      basePrice: dbItem.price,
      quantity: qty,
      selectedCustomizations: resolved.resolvedCustomizations,
      selectedAddOns: resolved.resolvedAddOns,
      specialInstructions: snap.specialInstructions || '',
      unitPrice: resolved.unitPrice,
      lineTotal: Math.round(resolved.unitPrice * qty * 100) / 100,
    });
  }

  if (cart.items.length === 0) {
    throw new ApiError(400, 'None of the items from this order are currently available.');
  }

  await cart.save();
  return sendSuccess(res, {
    message: 'Items added to your cart!',
    data: { itemCount: cart.items.length },
  });
});
