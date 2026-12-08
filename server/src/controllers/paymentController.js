import { z } from 'zod';
import { Order } from '../models/Order.js';
import { Payment } from '../models/Payment.js';
import { Refund } from '../models/Refund.js';
import { Transaction } from '../models/Transaction.js';
import { ApiError } from '../utils/ApiError.js';
import { sendSuccess } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ORDER_STATUS, PAYMENT_METHOD, PAYMENT_STATUS, ROLES } from '../utils/constants.js';
import {
  createRazorpayOrder,
  initiateRazorpayRefund,
  isRazorpayConfigured,
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignature,
} from '../services/razorpayService.js';
import { createNotification } from '../services/notificationService.js';
import { recordActivity } from '../services/activityLogService.js';
import { env } from '../config/env.js';

export const createPaymentOrderSchema = z.object({
  orderId: z.string().min(1),
});

export const verifyPaymentSchema = z.object({
  orderId: z.string().min(1),
  razorpayOrderId: z.string().min(1),
  razorpayPaymentId: z.string().min(1),
  razorpaySignature: z.string().min(1),
  paymentMethod: z.string().optional().default('RAZORPAY'),
});

export const refundSchema = z.object({
  refundId: z.string().min(1),
  action: z.enum(['APPROVE_PROCESS', 'REJECT']),
  adminNote: z.string().trim().optional().default(''),
});

export const createPaymentOrder = asyncHandler(async (req, res) => {
  const { orderId } = req.body;
  const order = await Order.findOne({ _id: orderId, customerId: req.user._id });
  if (!order) throw new ApiError(404, 'Order not found.');

  if (order.paymentMethod !== PAYMENT_METHOD.RAZORPAY) {
    throw new ApiError(400, 'Online payment is only applicable for Razorpay orders.');
  }

  if (order.paymentStatus === PAYMENT_STATUS.PAID) {
    throw new ApiError(400, 'This order has already been paid.');
  }

  if (
    [ORDER_STATUS.CANCELLED, ORDER_STATUS.RESTAURANT_REJECTED, ORDER_STATUS.REFUNDED].includes(
      order.orderStatus
    )
  ) {
    throw new ApiError(400, 'Cannot initiate payment for a cancelled or closed order.');
  }

  const existingPendingPayment = await Payment.findOne({
    orderId: order._id,
    provider: 'RAZORPAY',
    paymentStatus: 'CREATED',
  });
  if (existingPendingPayment?.providerOrderId) {
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Razorpay payment order reused.',
      data: {
        razorpayOrderId: existingPendingPayment.providerOrderId,
        amount: Math.round(existingPendingPayment.amount * 100),
        currency: existingPendingPayment.currency,
        keyId: env.RAZORPAY_KEY_ID,
        paymentId: existingPendingPayment._id,
      },
    });
  }

  const rzpOrder = await createRazorpayOrder({
    amountInInr: order.total,
    receipt: order.orderNumber,
    notes: {
      orderId: order._id.toString(),
      orderNumber: order.orderNumber,
      customerId: req.user._id.toString(),
    },
  });

  const payment = await Payment.create({
    orderId: order._id,
    customerId: req.user._id,
    provider: 'RAZORPAY',
    providerOrderId: rzpOrder.id,
    amount: order.total,
    currency: 'INR',
    paymentStatus: 'CREATED',
  });

  return sendSuccess(res, {
    statusCode: 201,
    message: 'Razorpay payment order created.',
    data: {
      razorpayOrderId: rzpOrder.id,
      amount: rzpOrder.amount,
      currency: rzpOrder.currency,
      keyId: env.RAZORPAY_KEY_ID,
      paymentId: payment._id,
    },
  });
});

export const verifyPayment = asyncHandler(async (req, res) => {
  const { orderId, razorpayOrderId, razorpayPaymentId, razorpaySignature, paymentMethod } =
    req.body;

  const order = await Order.findOne({ _id: orderId, customerId: req.user._id });
  if (!order) throw new ApiError(404, 'Order not found.');

  if (order.paymentStatus === PAYMENT_STATUS.PAID) {
    throw new ApiError(409, 'Payment already verified for this order.');
  }

  // Prevent duplicate providerPaymentId replay
  const duplicate = await Payment.findOne({
    providerPaymentId: razorpayPaymentId,
    paymentStatus: 'CAPTURED',
  });
  if (duplicate) {
    throw new ApiError(409, 'Duplicate payment transaction detected.');
  }

  const isValid = verifyRazorpayPaymentSignature({
    razorpayOrderId,
    razorpayPaymentId,
    razorpaySignature,
  });

  const payment = await Payment.findOne({
    orderId: order._id,
    providerOrderId: razorpayOrderId,
  });

  if (!isValid) {
    if (payment) {
      payment.paymentStatus = 'FAILED';
      payment.failureReason = 'Invalid Razorpay signature';
      await payment.save();
    }
    order.paymentStatus = PAYMENT_STATUS.FAILED;
    await order.save();
    throw new ApiError(400, 'Payment signature verification failed.');
  }

  if (payment) {
    payment.providerPaymentId = razorpayPaymentId;
    payment.paymentStatus = 'CAPTURED';
    payment.signatureVerified = true;
    payment.paymentMethod = paymentMethod || 'RAZORPAY';
    payment.transactionReference = razorpayPaymentId;
    await payment.save();
  } else {
    await Payment.create({
      orderId: order._id,
      customerId: req.user._id,
      provider: 'RAZORPAY',
      providerOrderId: razorpayOrderId,
      providerPaymentId: razorpayPaymentId,
      amount: order.total,
      currency: 'INR',
      paymentMethod: paymentMethod || 'RAZORPAY',
      paymentStatus: 'CAPTURED',
      signatureVerified: true,
      transactionReference: razorpayPaymentId,
    });
  }

  order.paymentStatus = PAYMENT_STATUS.PAID;
  await order.save();

  await Transaction.create({
    orderId: order._id,
    userId: req.user._id,
    restaurantId: order.restaurantId,
    type: 'ORDER_PAYMENT',
    amount: order.total,
    status: 'COMPLETED',
    description: `Razorpay payment captured for order ${order.orderNumber}`,
  });

  await createNotification({
    userId: req.user._id,
    title: 'Payment Confirmed',
    message: `Your payment of ₹${order.total} for order ${order.orderNumber} was verified.`,
    category: 'PAYMENT_CONFIRMATION',
    relatedOrderId: order._id,
    relatedUrl: `/account/orders/${order._id}`,
  });

  return sendSuccess(res, {
    message: 'Payment verified successfully.',
    data: { order },
  });
});

export const handleRazorpayWebhook = asyncHandler(async (req, res) => {
  const signature = req.headers['x-razorpay-signature'];
  const rawBody = req.rawBody || JSON.stringify(req.body);

  const valid = verifyRazorpayWebhookSignature(rawBody, signature);
  if (!valid) {
    throw new ApiError(400, 'Invalid Razorpay webhook signature.');
  }

  const event = req.body;
  const eventType = event?.event;
  const paymentEntity = event?.payload?.payment?.entity;

  if (eventType === 'payment.captured' && paymentEntity) {
    const payment = await Payment.findOne({ providerOrderId: paymentEntity.order_id });
    if (payment && payment.paymentStatus !== 'CAPTURED') {
      payment.providerPaymentId = paymentEntity.id;
      payment.paymentStatus = 'CAPTURED';
      payment.signatureVerified = true;
      payment.paymentMethod = paymentEntity.method?.toUpperCase() || 'RAZORPAY';
      payment.rawEvent = event;
      await payment.save();

      await Order.findByIdAndUpdate(payment.orderId, {
        $set: { paymentStatus: PAYMENT_STATUS.PAID },
      });
    }
  } else if (eventType === 'payment.failed' && paymentEntity) {
    const payment = await Payment.findOne({ providerOrderId: paymentEntity.order_id });
    if (payment && payment.paymentStatus !== 'CAPTURED') {
      payment.paymentStatus = 'FAILED';
      payment.failureReason = paymentEntity.error_description || 'Payment failed';
      payment.rawEvent = event;
      await payment.save();

      await Order.findByIdAndUpdate(payment.orderId, {
        $set: { paymentStatus: PAYMENT_STATUS.FAILED },
      });
    }
  }

  return sendSuccess(res, { message: 'Webhook processed.', data: { received: true } });
});

export const processRefund = asyncHandler(async (req, res) => {
  const { refundId, action, adminNote } = req.body;
  const refund = await Refund.findById(refundId);
  if (!refund) throw new ApiError(404, 'Refund request not found.');

  if (refund.status === 'PROCESSED' || refund.status === 'REJECTED') {
    throw new ApiError(400, 'This refund has already been finalized.');
  }

  const order = await Order.findById(refund.orderId);
  if (!order) throw new ApiError(404, 'Associated order not found.');

  if (action === 'REJECT') {
    refund.status = 'REJECTED';
    refund.adminNote = adminNote;
    refund.processedBy = req.user._id;
    refund.processedAt = new Date();
    await refund.save();

    return sendSuccess(res, { message: 'Refund request rejected.', data: { refund } });
  }

  // APPROVE_PROCESS
  const payment = await Payment.findOne({
    orderId: order._id,
    paymentStatus: 'CAPTURED',
  });

  if (payment?.provider === 'RAZORPAY' && payment.providerPaymentId && isRazorpayConfigured()) {
    const rzpRefund = await initiateRazorpayRefund({
      providerPaymentId: payment.providerPaymentId,
      amountInInr: refund.amount,
      notes: { orderNumber: order.orderNumber, reason: refund.reason },
    });
    refund.providerRefundId = rzpRefund.id;
  }

  refund.status = 'PROCESSED';
  refund.adminNote = adminNote;
  refund.processedBy = req.user._id;
  refund.processedAt = new Date();
  await refund.save();

  if (payment) {
    payment.paymentStatus = 'REFUNDED';
    await payment.save();
  }

  order.paymentStatus = PAYMENT_STATUS.REFUNDED;
  order.orderStatus = ORDER_STATUS.REFUNDED;
  order.statusHistory.push({
    status: ORDER_STATUS.REFUNDED,
    updatedBy: req.user._id,
    note: adminNote || 'Refund processed',
  });
  await order.save();

  await Transaction.create({
    orderId: order._id,
    userId: order.customerId,
    type: 'REFUND',
    amount: -Math.abs(refund.amount),
    status: 'COMPLETED',
    description: `Refund processed for ${order.orderNumber}`,
  });

  await createNotification({
    userId: order.customerId,
    title: 'Refund Processed',
    message: `Your refund of ₹${refund.amount} for order ${order.orderNumber} has been processed.`,
    category: 'REFUND_UPDATE',
    relatedOrderId: order._id,
    relatedUrl: `/account/orders/${order._id}`,
  });

  await recordActivity({
    actorId: req.user._id,
    actorRole: ROLES.ADMIN,
    action: 'REFUND_PROCESSED',
    targetType: 'Refund',
    targetId: refund._id,
    req,
  });

  return sendSuccess(res, {
    message: 'Refund processed successfully.',
    data: { refund },
  });
});

export const getPaymentConfigStatus = asyncHandler(async (req, res) => {
  return sendSuccess(res, {
    message: 'Payment gateway configuration status.',
    data: {
      razorpayConfigured: isRazorpayConfigured(),
      keyId: env.RAZORPAY_KEY_ID || '',
    },
  });
});
