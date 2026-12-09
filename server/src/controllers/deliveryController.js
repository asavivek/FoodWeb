import { z } from 'zod';
import { DeliveryAssignment } from '../models/DeliveryAssignment.js';
import { Order } from '../models/Order.js';
import { Payment } from '../models/Payment.js';
import { Refund } from '../models/Refund.js';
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
  ROLES,
  SOCKET_EVENTS,
} from '../utils/constants.js';
import {
  createNotification,
  resolveRestaurantOwnerRecipient,
  resolveUserRecipient,
} from '../services/notificationService.js';
import {
  emitDeliveryAssignmentOffer,
  emitToOrder,
  evictUserFromOrderRoom,
} from '../sockets/index.js';
import { recordActivity } from '../services/activityLogService.js';
import { runWithOptionalTransaction } from '../config/db.js';
import {
  assertValidOrderTransition,
  buildOrderEventPayload,
  emitCommittedOrderLifecycle,
} from '../services/orderLifecycleService.js';
import {
  bindAssetToEntity,
  hydrateSignedKycDocuments,
  safeDeleteAssetIfUnreferenced,
  verifyOwnedAssetForEntity,
} from '../services/assetService.js';

const HTTP_URL_SCHEMA = z
  .string()
  .trim()
  .refine((val) => val === '' || /^https?:\/\/.+/i.test(val), {
    message: 'Document URL must start with http:// or https://',
  });

export const updateAvailabilitySchema = z.object({
  isOnline: z.boolean(),
});

export const updateLocationSchema = z
  .object({
    lat: z.number().finite().min(-90).max(90),
    lng: z.number().finite().min(-180).max(180),
  })
  .refine((val) => !(val.lat === 0 && val.lng === 0), {
    message: 'Valid non-zero GPS coordinates are required.',
  });

export const updateDeliveryOrderStatusSchema = z.object({
  status: z.enum([
    ORDER_STATUS.PICKED_UP,
    ORDER_STATUS.OUT_FOR_DELIVERY,
    ORDER_STATUS.DELIVERED,
  ]),
});

export const reportDeliveryIssueSchema = z.object({
  reason: z.string().trim().min(5, 'Issue reason must be at least 5 characters').max(300),
});

export const failDeliverySchema = z.object({
  reason: z
    .string()
    .trim()
    .min(5, 'Failure reason must be at least 5 characters')
    .max(300),
});

export const updateDeliveryProfileSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  phone: z.string().trim().min(10).max(16).optional(),
  vehicleType: z.enum(['BIKE', 'SCOOTER', 'BICYCLE', 'CAR']).optional(),
  vehicleNumber: z.string().trim().max(30).optional(),
  licenseNumber: z.string().trim().max(40).optional(),
  aadharOrIdNumber: z.string().trim().max(30).optional(),
  documents: z
    .array(
      z.object({
        label: z.string().trim().min(1).max(60),
        url: HTTP_URL_SCHEMA,
        publicId: z.string().optional().default(''),
      })
    )
    .max(5)
    .optional(),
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
    emitToOrder(
      activeOrder,
      SOCKET_EVENTS.DELIVERY_LOCATION,
      {
        orderId: activeOrder._id.toString(),
        location: { lat, lng, updatedAt: new Date().toISOString() },
      },
      { includeAdmin: false }
    );
  }

  return sendSuccess(res, {
    message: 'Location updated.',
    data: { lat, lng, sharedWithOrder: Boolean(activeOrder) },
  });
});

export const getAssignments = asyncHandler(async (req, res) => {
  ensureApprovedPartner(req.user);

  const [activeAssignment, openAssignmentsRaw] = await Promise.all([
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
        select:
          'orderNumber orderStatus total paymentMethod deliveryAddress.city deliveryAddress.postalCode restaurantId createdAt',
        populate: { path: 'restaurantId', select: 'restaurantName address.addressLine address.city' },
      })
      .sort({ createdAt: -1 })
      .limit(20),
  ]);

  // Ensure open (unclaimed) assignments never leak customer street address, phone, or recipient name
  const openAssignments = openAssignmentsRaw.map((doc) => {
    const obj = doc.toObject();
    if (obj.orderId?.deliveryAddress) {
      obj.orderId.deliveryAddress = {
        city: obj.orderId.deliveryAddress.city,
        postalCode: obj.orderId.deliveryAddress.postalCode,
      };
    }
    return obj;
  });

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

  const { assignment, order } = await runWithOptionalTransaction(async (session) => {
    const sessionOpts = session ? { session } : {};

    const existingActive = await DeliveryAssignment.findOne(
      {
        deliveryPartnerId: req.user._id,
        assignmentStatus: { $in: ['ACCEPTED', 'PICKED_UP', 'OUT_FOR_DELIVERY'] },
      },
      null,
      sessionOpts
    );

    if (existingActive) {
      throw new ApiError(
        409,
        'You already have an active delivery assignment. Complete it before accepting another.'
      );
    }

    const claimed = await DeliveryAssignment.findOneAndUpdate(
      {
        _id: req.params.id,
        assignmentStatus: 'OPEN',
        declinedBy: { $ne: req.user._id },
      },
      {
        $set: {
          deliveryPartnerId: req.user._id,
          assignmentStatus: 'ACCEPTED',
          acceptedAt: new Date(),
        },
      },
      { new: true, ...sessionOpts }
    );

    if (!claimed) {
      throw new ApiError(409, 'This assignment is no longer available.');
    }

    const linkedOrder = await Order.findOneAndUpdate(
      {
        _id: claimed.orderId,
        orderStatus: ORDER_STATUS.READY_FOR_PICKUP,
        deliveryPartnerId: null,
      },
      {
        $set: { deliveryPartnerId: req.user._id },
        $push: {
          statusHistory: {
            status: ORDER_STATUS.READY_FOR_PICKUP,
            updatedBy: req.user._id,
            note: `Delivery partner ${req.user.name} accepted assignment`,
          },
        },
      },
      { new: true, ...sessionOpts }
    );

    if (!linkedOrder) {
      if (!session) {
        await DeliveryAssignment.updateOne(
          { _id: claimed._id },
          { $set: { deliveryPartnerId: null, assignmentStatus: 'OPEN', acceptedAt: null } }
        ).catch(() => {});
      }
      throw new ApiError(409, 'Order is no longer ready for pickup or has been assigned.');
    }

    return { assignment: claimed, order: linkedOrder };
  });

  if (order) {
    await createNotification({
      userId: order.customerId,
      title: 'Delivery Partner Assigned',
      message: `${req.user.name} has accepted your delivery for order ${order.orderNumber}.`,
      category: 'DELIVERY_ASSIGNMENT',
      relatedOrderId: order._id,
      relatedUrl: `/account/orders/${order._id}`,
    });

    emitCommittedOrderLifecycle(order, SOCKET_EVENTS.DELIVERY_ACCEPTED, {
      deliveryPartner: {
        _id: req.user._id.toString(),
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

export const releaseAssignment = asyncHandler(async (req, res) => {
  ensureApprovedPartner(req.user);

  const { assignment, order } = await runWithOptionalTransaction(async (session) => {
    const sessionOpts = session ? { session } : {};
    const claimed = await DeliveryAssignment.findOneAndUpdate(
      {
        _id: req.params.id,
        deliveryPartnerId: req.user._id,
        assignmentStatus: 'ACCEPTED',
      },
      {
        $set: {
          deliveryPartnerId: null,
          assignmentStatus: 'OPEN',
          acceptedAt: null,
        },
        $addToSet: { declinedBy: req.user._id },
      },
      { new: true, ...sessionOpts }
    );

    if (!claimed) {
      throw new ApiError(
        400,
        'Only accepted assignments that have not been picked up can be released.'
      );
    }

    const releasedOrder = await Order.findOneAndUpdate(
      {
        _id: claimed.orderId,
        deliveryPartnerId: req.user._id,
        orderStatus: ORDER_STATUS.READY_FOR_PICKUP,
      },
      {
        $set: { deliveryPartnerId: null },
        $push: {
          statusHistory: {
            status: ORDER_STATUS.READY_FOR_PICKUP,
            updatedBy: req.user._id,
            note: 'Released by delivery partner for reassignment',
          },
        },
      },
      { new: true, ...sessionOpts }
    );

    if (!releasedOrder) {
      if (!session) {
        await DeliveryAssignment.updateOne(
          { _id: claimed._id },
          {
            $set: { deliveryPartnerId: req.user._id, assignmentStatus: 'ACCEPTED' },
            $pull: { declinedBy: req.user._id },
          }
        ).catch(() => {});
      }
      throw new ApiError(409, 'Order status changed; cannot release assignment.');
    }

    return { assignment: claimed, order: releasedOrder };
  });

  evictUserFromOrderRoom(req.user._id, order._id);

  const restaurant = await Restaurant.findById(order.restaurantId).select(
    'restaurantName address.city'
  );
  emitDeliveryAssignmentOffer(assignment, SOCKET_EVENTS.DELIVERY_ASSIGNED, {
    assignmentId: assignment._id.toString(),
    orderId: order._id.toString(),
    orderNumber: order.orderNumber,
    restaurantName: restaurant?.restaurantName || 'Restaurant',
    city: restaurant?.address?.city || '',
    deliveryEarning: assignment.deliveryEarning,
  });
  emitCommittedOrderLifecycle(order, SOCKET_EVENTS.ORDER_STATUS, {
    releasedForReassignment: true,
  });

  return sendSuccess(res, {
    message: 'Assignment released back to available delivery queue.',
    data: { assignment },
  });
});

export const reportDeliveryIssue = asyncHandler(async (req, res) => {
  ensureApprovedPartner(req.user);
  const { reason } = req.body;

  const existing = await Order.findOne({
    _id: req.params.id,
    deliveryPartnerId: req.user._id,
    orderStatus: { $in: [ORDER_STATUS.PICKED_UP, ORDER_STATUS.OUT_FOR_DELIVERY] },
  });
  if (!existing) {
    throw new ApiError(
      404,
      'Active assigned order in pickup or out-for-delivery stage not found.'
    );
  }

  const order = await Order.findOneAndUpdate(
    {
      _id: existing._id,
      deliveryPartnerId: req.user._id,
      orderStatus: existing.orderStatus,
    },
    {
      $push: {
        statusHistory: {
          status: existing.orderStatus,
          updatedBy: req.user._id,
          note: `Delivery issue reported: ${reason}`,
        },
      },
    },
    { new: true }
  );

  if (!order) {
    throw new ApiError(409, 'Order status changed concurrently. Please refresh and try again.');
  }

  const restaurant = await Restaurant.findById(order.restaurantId).select('ownerId restaurantName');
  if (restaurant?.ownerId) {
    await createNotification({
      userId: restaurant.ownerId,
      title: 'Delivery Issue Reported',
      message: `Rider reported an issue on order ${order.orderNumber}: ${reason}`,
      category: 'SYSTEM',
      relatedOrderId: order._id,
      relatedUrl: `/restaurant/orders/${order._id}`,
    });
  }

  await recordActivity({
    actorId: req.user._id,
    actorRole: ROLES.DELIVERY,
    action: 'DELIVERY_ISSUE_REPORTED',
    targetType: 'Order',
    targetId: order._id,
    metadata: { reason, orderNumber: order.orderNumber },
    req,
  });

  return sendSuccess(res, {
    message: 'Delivery issue recorded and restaurant notified.',
    data: { order },
  });
});

export const failDelivery = asyncHandler(async (req, res) => {
  ensureApprovedPartner(req.user);
  const { reason } = req.body;
  const failableStatuses = [
    ORDER_STATUS.READY_FOR_PICKUP,
    ORDER_STATUS.PICKED_UP,
    ORDER_STATUS.OUT_FOR_DELIVERY,
  ];
  let refund = null;

  const order = await runWithOptionalTransaction(async (session) => {
    const sessionOpts = session ? { session } : {};
    const existing = await Order.findOne(
      { _id: req.params.id, deliveryPartnerId: req.user._id },
      null,
      sessionOpts
    );
    if (!existing) {
      throw new ApiError(404, 'Assigned order not found.');
    }

    assertValidOrderTransition(existing.orderStatus, ORDER_STATUS.DELIVERY_FAILED, 'delivery');
    if (!failableStatuses.includes(existing.orderStatus)) {
      throw new ApiError(
        400,
        `Cannot mark delivery as failed from ${existing.orderStatus} status.`
      );
    }

    const needsRefund = existing.paymentStatus === PAYMENT_STATUS.PAID;
    const updatedOrder = await Order.findOneAndUpdate(
      {
        _id: existing._id,
        deliveryPartnerId: req.user._id,
        orderStatus: { $in: failableStatuses },
      },
      {
        $set: {
          orderStatus: ORDER_STATUS.DELIVERY_FAILED,
          cancellationReason: reason,
          cancelledBy: req.user._id,
          ...(needsRefund ? { paymentStatus: PAYMENT_STATUS.REFUND_PENDING } : {}),
        },
        $push: {
          statusHistory: {
            status: ORDER_STATUS.DELIVERY_FAILED,
            updatedBy: req.user._id,
            note: `Delivery failed: ${reason}`,
          },
        },
      },
      { new: true, ...sessionOpts }
    );

    if (!updatedOrder) {
      throw new ApiError(409, 'Order status changed concurrently. Please refresh and try again.');
    }

    await DeliveryAssignment.findOneAndUpdate(
      { orderId: updatedOrder._id, deliveryPartnerId: req.user._id },
      { $set: { assignmentStatus: 'FAILED' } },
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
            reason: `Delivery failed: ${reason}`,
            status: 'PENDING',
          },
        ],
        sessionOpts
      );
      refund = createdRefund;
    }

    return updatedOrder;
  });

  const restaurant = await Restaurant.findById(order.restaurantId)
    .select('ownerId restaurantName email')
    .catch(() => null);
  const [customerRecipient, ownerRecipient] = await Promise.all([
    resolveUserRecipient(order.customerId),
    resolveRestaurantOwnerRecipient(restaurant),
  ]);
  const customerFailReason = refund ? `${reason} (Refund of ₹${order.total} queued)` : reason;

  await Promise.all([
    createNotification({
      userId: order.customerId,
      title: 'Delivery Failed',
      message: `Your order ${order.orderNumber} could not be delivered: ${reason}`,
      category: 'SYSTEM',
      relatedOrderId: order._id,
      relatedUrl: `/account/orders/${order._id}`,
      emailTo: customerRecipient.email,
      recipientName: customerRecipient.name,
      dedupeKey: `order_status:${order._id.toString()}:DELIVERY_FAILED:customer`,
      templateKey: 'ORDER_STATUS_UPDATE',
      templateData: {
        orderNumber: order.orderNumber,
        restaurantName: restaurant?.restaurantName || '',
        orderStatus: ORDER_STATUS.DELIVERY_FAILED,
        total: order.total,
        reason: customerFailReason,
      },
    }),
    restaurant?.ownerId
      ? createNotification({
          userId: restaurant.ownerId,
          title: 'Delivery Failed',
          message: `Order ${order.orderNumber} was marked delivery failed by rider: ${reason}`,
          category: 'SYSTEM',
          relatedOrderId: order._id,
          relatedUrl: `/restaurant/orders/${order._id}`,
          emailTo: ownerRecipient.email,
          recipientName: ownerRecipient.name,
          dedupeKey: `order_status:${order._id.toString()}:DELIVERY_FAILED:restaurant`,
          templateKey: 'ORDER_STATUS_UPDATE',
          templateData: {
            orderNumber: order.orderNumber,
            restaurantName: restaurant.restaurantName,
            orderStatus: ORDER_STATUS.DELIVERY_FAILED,
            total: order.total,
            reason,
          },
        })
      : Promise.resolve(),
  ]);

  emitCommittedOrderLifecycle(order, SOCKET_EVENTS.ORDER_STATUS, { reason });

  await recordActivity({
    actorId: req.user._id,
    actorRole: ROLES.DELIVERY,
    action: 'DELIVERY_FAILED',
    targetType: 'Order',
    targetId: order._id,
    metadata: { reason, orderNumber: order.orderNumber },
    req,
  });

  return sendSuccess(res, {
    message: 'Delivery marked as failed.',
    data: { order, refund },
  });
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

    if (!expectedPrevStatus) {
      throw new ApiError(400, `Invalid delivery status ${status}.`);
    }
    assertValidOrderTransition(existing.orderStatus, status, 'delivery');
    if (existing.orderStatus !== expectedPrevStatus) {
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
    emitCommittedOrderLifecycle(order, SOCKET_EVENTS.DELIVERY_PICKEDUP);
    await createNotification({
      userId: order.customerId,
      title: 'Order Picked Up',
      message: `${req.user.name} picked up your order ${order.orderNumber}.`,
      category: 'PICKUP_CONFIRMATION',
      relatedOrderId: order._id,
      relatedUrl: `/account/orders/${order._id}`,
    });
  } else if (status === ORDER_STATUS.OUT_FOR_DELIVERY) {
    emitCommittedOrderLifecycle(order, SOCKET_EVENTS.DELIVERY_OUT_FOR_DELIVERY);
    await createNotification({
      userId: order.customerId,
      title: 'Out for Delivery',
      message: `Your order ${order.orderNumber} is on the way!`,
      category: 'OUT_FOR_DELIVERY',
      relatedOrderId: order._id,
      relatedUrl: `/account/orders/${order._id}`,
    });
  } else if (status === ORDER_STATUS.DELIVERED) {
    const deliveredPayload = buildOrderEventPayload(order);
    emitToOrder(order, SOCKET_EVENTS.DELIVERY_COMPLETED, deliveredPayload);
    emitToOrder(order, SOCKET_EVENTS.DELIVERY_DELIVERED, deliveredPayload);
    emitToOrder(order, SOCKET_EVENTS.ORDER_STATUS, deliveredPayload);

    const [customerRecipient, restDoc] = await Promise.all([
      resolveUserRecipient(order.customerId),
      Restaurant.findById(order.restaurantId).select('restaurantName').catch(() => null),
    ]);

    await createNotification({
      userId: order.customerId,
      title: 'Order Delivered!',
      message: `Your order ${order.orderNumber} has been delivered. Enjoy your meal!`,
      category: 'DELIVERY_COMPLETION',
      relatedOrderId: order._id,
      relatedUrl: `/account/orders/${order._id}`,
      emailTo: customerRecipient.email,
      recipientName: customerRecipient.name,
      dedupeKey: `order_status:${order._id.toString()}:DELIVERED`,
      templateKey: 'ORDER_STATUS_UPDATE',
      templateData: {
        orderNumber: order.orderNumber,
        restaurantName: restDoc?.restaurantName || '',
        orderStatus: ORDER_STATUS.DELIVERED,
        total: order.total,
      },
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
      select: 'orderNumber total deliveryAddress.city deliveryAddress.postalCode createdAt',
      populate: { path: 'restaurantId', select: 'restaurantName address.city' },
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
  if (
    [APPROVAL_STATUS.SUSPENDED, APPROVAL_STATUS.REJECTED].includes(
      user.deliveryProfile?.approvalStatus
    )
  ) {
    throw new ApiError(
      403,
      `Delivery profile status is ${user.deliveryProfile.approvalStatus}. Profile edits are disabled.`
    );
  }
  if (req.body.name) user.name = req.body.name;
  if (req.body.phone) user.phone = req.body.phone;
  if (req.body.vehicleType) user.deliveryProfile.vehicleType = req.body.vehicleType;
  if (req.body.vehicleNumber !== undefined) {
    user.deliveryProfile.vehicleNumber = req.body.vehicleNumber;
  }
  if (req.body.licenseNumber !== undefined) {
    user.deliveryProfile.licenseNumber = req.body.licenseNumber;
  }
  if (req.body.aadharOrIdNumber !== undefined) {
    user.deliveryProfile.aadharOrIdNumber = req.body.aadharOrIdNumber;
  }

  let removedDocPublicIds = [];
  const nextDocPublicIds = [];
  if (req.body.documents !== undefined) {
    const existingDocs = user.deliveryProfile?.documents || [];
    const existingPublicIds = existingDocs.map((d) => d.publicId).filter(Boolean);
    const existingSet = new Set(existingPublicIds);
    const normalizedDocs = [];

    for (const doc of req.body.documents) {
      const pid = String(doc.publicId || '').trim();
      if (pid) {
        await verifyOwnedAssetForEntity({
          publicId: pid,
          currentPublicId: existingSet.has(pid) ? pid : '',
          user: req.user,
          allowedFolders: ['foodweb/kyc'],
        });
        nextDocPublicIds.push(pid);
        // Never persist permanent public URLs for private KYC assets
        normalizedDocs.push({ label: doc.label, url: '', publicId: pid });
      } else {
        normalizedDocs.push({ label: doc.label, url: doc.url, publicId: '' });
      }
    }

    const nextSet = new Set(nextDocPublicIds);
    removedDocPublicIds = existingPublicIds.filter((pid) => !nextSet.has(pid));
    user.deliveryProfile.documents = normalizedDocs;
  }

  await user.save();

  for (const oldPid of removedDocPublicIds) {
    await safeDeleteAssetIfUnreferenced(oldPid, {
      excludeModel: 'User',
      excludeId: user._id,
      actorUser: req.user,
    });
  }
  for (const newPid of nextDocPublicIds) {
    await bindAssetToEntity(newPid, 'User', user._id);
  }

  const safeUser = user.toSafeJSON();
  if (safeUser.deliveryProfile?.documents?.length) {
    safeUser.deliveryProfile.documents = await hydrateSignedKycDocuments(
      safeUser.deliveryProfile.documents
    );
  }

  return sendSuccess(res, {
    message: 'Delivery profile updated.',
    data: { user: safeUser },
  });
});
