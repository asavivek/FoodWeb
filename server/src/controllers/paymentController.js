import crypto from 'crypto';
import { z } from 'zod';
import { Order } from '../models/Order.js';
import { Payment } from '../models/Payment.js';
import { Refund } from '../models/Refund.js';
import { Transaction } from '../models/Transaction.js';
import { ApiError } from '../utils/ApiError.js';
import { sendSuccess } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import {
  ORDER_STATUS,
  PAYMENT_METHOD,
  PAYMENT_STATUS,
  ROLES,
  SOCKET_EVENTS,
} from '../utils/constants.js';
import {
  createRazorpayOrder,
  initiateRazorpayRefund,
  isPaymentSandboxEnabled,
  isRazorpayConfigured,
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignature,
} from '../services/razorpayService.js';
import { createNotification, resolveUserRecipient } from '../services/notificationService.js';
import { recordActivity } from '../services/activityLogService.js';
import { env } from '../config/env.js';
import { runWithOptionalTransaction } from '../config/db.js';
import {
  assertValidOrderTransition,
  emitCommittedOrderLifecycle,
} from '../services/orderLifecycleService.js';

const CLOSED_UNPAYABLE_STATUSES = [
  ORDER_STATUS.CANCELLED,
  ORDER_STATUS.RESTAURANT_REJECTED,
  ORDER_STATUS.DELIVERY_FAILED,
  ORDER_STATUS.REFUND_PENDING,
  ORDER_STATUS.REFUNDED,
];

const inFlightCreateOrders = new Map();
const inFlightOrderRefunds = new Set();

function logPaymentFailure(event, meta = {}) {
  if (env.NODE_ENV === 'test') return;
  console.warn(`[PaymentWarning] ${event}`, {
    orderId: meta.orderId || undefined,
    providerOrderId: meta.providerOrderId || undefined,
    reason: meta.reason || undefined,
  });
}

function roundCurrency(val) {
  return Math.round(Number(val) * 100) / 100;
}

export const createPaymentOrderSchema = z.object({
  orderId: z.string().min(1),
});

export const verifyPaymentSchema = z.object({
  orderId: z.string().min(1),
  razorpayOrderId: z.string().trim().min(1).optional().default(''),
  razorpayPaymentId: z.string().trim().min(1).optional().default(''),
  razorpaySignature: z.string().trim().optional().default(''),
  paymentMethod: z.string().optional().default('RAZORPAY'),
  amount: z.number().positive().optional(),
  currency: z.string().trim().toUpperCase().optional(),
  isSandbox: z.boolean().optional().default(false),
});

export const refundRequestSchema = z.object({
  orderId: z.string().min(1),
  amount: z.number().positive().optional(),
  reason: z.string().trim().min(3, 'Refund reason is required').max(300),
});

export const refundSchema = z
  .object({
    refundId: z.string().min(1).optional(),
    orderId: z.string().min(1).optional(),
    action: z.enum(['APPROVE_PROCESS', 'REJECT']).default('APPROVE_PROCESS'),
    amount: z.number().positive().optional(),
    adminNote: z.string().trim().max(300).optional().default(''),
  })
  .refine((data) => Boolean(data.refundId || data.orderId), {
    message: 'Either refundId or orderId is required.',
  });

export const createPaymentOrder = asyncHandler(async (req, res) => {
  if (!isRazorpayConfigured()) {
    throw new ApiError(
      503,
      'Online payment is unavailable because Razorpay credentials are not configured.'
    );
  }

  const { orderId } = req.body;
  const order = await Order.findOne({ _id: orderId, customerId: req.user._id });
  if (!order) throw new ApiError(404, 'Order not found.');

  if (order.paymentMethod !== PAYMENT_METHOD.RAZORPAY) {
    throw new ApiError(400, 'Online payment is only applicable for Razorpay orders.');
  }

  if (
    [
      PAYMENT_STATUS.PAID,
      PAYMENT_STATUS.PARTIALLY_REFUNDED,
      PAYMENT_STATUS.REFUNDED,
      PAYMENT_STATUS.REFUND_PENDING,
    ].includes(order.paymentStatus)
  ) {
    throw new ApiError(400, 'This order has already been paid.');
  }

  if ([...CLOSED_UNPAYABLE_STATUSES, ORDER_STATUS.DELIVERED].includes(order.orderStatus)) {
    throw new ApiError(400, 'Cannot initiate payment for a cancelled or closed order.');
  }

  if (!Number.isFinite(order.total) || order.total < 1) {
    throw new ApiError(400, 'Order payable total is invalid for online payment.');
  }

  const lockKey = order._id.toString();
  if (inFlightCreateOrders.has(lockKey)) {
    const existingResult = await inFlightCreateOrders.get(lockKey);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Razorpay payment order reused.',
      data: existingResult,
    });
  }

  const createPromise = (async () => {
    const existingPendingPayment = await Payment.findOne({
      orderId: order._id,
      provider: 'RAZORPAY',
      paymentStatus: 'CREATED',
    });
    if (
      existingPendingPayment?.providerOrderId &&
      roundCurrency(existingPendingPayment.amount) === roundCurrency(order.total) &&
      existingPendingPayment.currency === 'INR'
    ) {
      return {
        reused: true,
        payload: {
          razorpayOrderId: existingPendingPayment.providerOrderId,
          amount: Math.round(existingPendingPayment.amount * 100),
          currency: existingPendingPayment.currency,
          keyId: env.RAZORPAY_KEY_ID,
          paymentId: existingPendingPayment._id,
        },
      };
    }

    const rzpOrder = await createRazorpayOrder({
      amountInInr: order.total,
      currency: 'INR',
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
      amount: roundCurrency(order.total),
      currency: rzpOrder.currency || 'INR',
      paymentStatus: 'CREATED',
    });

    return {
      reused: false,
      payload: {
        razorpayOrderId: rzpOrder.id,
        amount: rzpOrder.amount,
        currency: rzpOrder.currency || 'INR',
        keyId: env.RAZORPAY_KEY_ID,
        paymentId: payment._id,
      },
    };
  })();

  inFlightCreateOrders.set(
    lockKey,
    createPromise.then((r) => r.payload).catch(() => null)
  );

  try {
    const result = await createPromise;
    return sendSuccess(res, {
      statusCode: result.reused ? 200 : 201,
      message: result.reused ? 'Razorpay payment order reused.' : 'Razorpay payment order created.',
      data: result.payload,
    });
  } finally {
    inFlightCreateOrders.delete(lockKey);
  }
});

async function finalizeVerifiedOrderPayment({
  order,
  user,
  paymentDoc = null,
  providerOrderId,
  providerPaymentId,
  paymentMethod = 'RAZORPAY',
  statusNote,
  transactionDescription,
}) {
  const updatedOrder = await runWithOptionalTransaction(async (session) => {
    const sessionOpts = session ? { session } : {};
    const claimedOrder = await Order.findOneAndUpdate(
      {
        _id: order._id,
        orderStatus: { $nin: CLOSED_UNPAYABLE_STATUSES },
        paymentStatus: { $in: [PAYMENT_STATUS.PENDING, PAYMENT_STATUS.FAILED] },
      },
      {
        $set: { paymentStatus: PAYMENT_STATUS.PAID },
        $push: {
          statusHistory: {
            status: order.orderStatus,
            updatedBy: user._id,
            note: statusNote,
          },
        },
      },
      { new: true, ...sessionOpts }
    );
    if (!claimedOrder) {
      throw new ApiError(409, 'Payment already verified or order is no longer payable.');
    }

    if (paymentDoc) {
      const claimedPayment = await Payment.findOneAndUpdate(
        {
          _id: paymentDoc._id,
          paymentStatus: { $nin: ['CAPTURED', 'PARTIALLY_REFUNDED', 'REFUNDED'] },
        },
        {
          $set: {
            providerPaymentId,
            paymentStatus: 'CAPTURED',
            signatureVerified: true,
            paymentMethod: paymentMethod || 'RAZORPAY',
            transactionReference: providerPaymentId,
            failureReason: '',
          },
        },
        { new: true, ...sessionOpts }
      );
      if (!claimedPayment) {
        throw new ApiError(409, 'Payment has already been captured.');
      }
    } else {
      await Payment.findOneAndUpdate(
        { orderId: claimedOrder._id, providerOrderId },
        {
          $set: {
            customerId: user._id,
            provider: 'RAZORPAY',
            providerOrderId,
            providerPaymentId,
            amount: claimedOrder.total,
            currency: 'INR',
            paymentMethod: paymentMethod || 'RAZORPAY',
            paymentStatus: 'CAPTURED',
            signatureVerified: true,
            transactionReference: providerPaymentId,
            failureReason: '',
          },
        },
        { upsert: true, new: true, ...sessionOpts }
      );
    }

    await Transaction.findOneAndUpdate(
      { orderId: claimedOrder._id, type: 'ORDER_PAYMENT' },
      {
        $setOnInsert: {
          orderId: claimedOrder._id,
          userId: user._id,
          restaurantId: claimedOrder.restaurantId,
          type: 'ORDER_PAYMENT',
          amount: claimedOrder.total,
          currency: 'INR',
          status: 'COMPLETED',
          description: transactionDescription(claimedOrder),
        },
      },
      { upsert: true, new: true, ...sessionOpts }
    );

    return claimedOrder;
  });

  await createNotification({
    userId: user._id,
    title: 'Payment Confirmed',
    message: `Your payment of ₹${updatedOrder.total} for order ${updatedOrder.orderNumber} was verified.`,
    category: 'PAYMENT_CONFIRMATION',
    relatedOrderId: updatedOrder._id,
    relatedUrl: `/account/orders/${updatedOrder._id}`,
    emailTo: user.email,
    recipientName: user.name,
    dedupeKey: `payment_captured:${updatedOrder._id.toString()}`,
    templateKey: 'PAYMENT_UPDATE',
    templateData: {
      orderNumber: updatedOrder.orderNumber,
      total: updatedOrder.total,
      paymentMethod: updatedOrder.paymentMethod,
      paymentStatus: PAYMENT_STATUS.PAID,
    },
  });

  emitCommittedOrderLifecycle(updatedOrder, SOCKET_EVENTS.ORDER_STATUS);
  return updatedOrder;
}

export const verifyPayment = asyncHandler(async (req, res) => {
  const {
    orderId,
    razorpayOrderId,
    razorpayPaymentId,
    razorpaySignature,
    paymentMethod,
    amount,
    currency,
    isSandbox,
  } = req.body;

  if (isSandbox) {
    if (isRazorpayConfigured()) {
      throw new ApiError(
        400,
        'Sandbox payment verification is disabled when live Razorpay credentials are configured.'
      );
    }
    if (!isPaymentSandboxEnabled()) {
      throw new ApiError(
        503,
        'Online payment verification is unavailable because Razorpay credentials are not configured.'
      );
    }
  } else {
    if (!isRazorpayConfigured()) {
      throw new ApiError(
        503,
        'Online payment verification is unavailable because Razorpay credentials are not configured.'
      );
    }
    if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
      throw new ApiError(400, 'Razorpay payment IDs and signature are required.');
    }
  }

  const order = await Order.findOne({ _id: orderId, customerId: req.user._id });
  if (!order) throw new ApiError(404, 'Order not found.');

  if (order.paymentMethod !== PAYMENT_METHOD.RAZORPAY) {
    throw new ApiError(400, 'Online payment verification is only valid for Razorpay orders.');
  }

  if (CLOSED_UNPAYABLE_STATUSES.includes(order.orderStatus)) {
    throw new ApiError(400, 'Cannot verify payment for a cancelled or closed order.');
  }

  if (
    [
      PAYMENT_STATUS.PAID,
      PAYMENT_STATUS.PARTIALLY_REFUNDED,
      PAYMENT_STATUS.REFUNDED,
      PAYMENT_STATUS.REFUND_PENDING,
    ].includes(order.paymentStatus)
  ) {
    throw new ApiError(409, 'Payment already verified for this order.');
  }

  if (currency && currency !== 'INR') {
    throw new ApiError(400, 'Invalid currency for payment verification.');
  }
  if (amount !== undefined && Math.round(Number(amount) * 100) !== Math.round(order.total * 100)) {
    throw new ApiError(400, 'Submitted payment amount does not match order total.');
  }

  if (isSandbox) {
    const sandboxOrderId =
      razorpayOrderId || `order_test_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const sandboxPaymentId =
      razorpayPaymentId || `pay_test_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;

    const duplicate = await Payment.findOne({
      providerPaymentId: sandboxPaymentId,
      paymentStatus: { $in: ['CAPTURED', 'PARTIALLY_REFUNDED', 'REFUNDED'] },
    });
    if (duplicate) {
      throw new ApiError(409, 'Duplicate payment transaction detected.');
    }

    const updatedOrder = await finalizeVerifiedOrderPayment({
      order,
      user: req.user,
      providerOrderId: sandboxOrderId,
      providerPaymentId: sandboxPaymentId,
      paymentMethod: paymentMethod || 'RAZORPAY',
      statusNote: 'Online payment verified via Razorpay Test Sandbox',
      transactionDescription: (claimed) =>
        `Razorpay Test Sandbox payment captured for order ${claimed.orderNumber}`,
    });

    return sendSuccess(res, {
      message: 'Payment verified successfully (Test Sandbox).',
      data: { order: updatedOrder, isSandbox: true },
    });
  }

  // Prevent duplicate providerPaymentId replay across any order
  const duplicate = await Payment.findOne({
    providerPaymentId: razorpayPaymentId,
    paymentStatus: { $in: ['CAPTURED', 'PARTIALLY_REFUNDED', 'REFUNDED'] },
  });
  if (duplicate) {
    throw new ApiError(409, 'Duplicate payment transaction detected.');
  }

  const payment = await Payment.findOne({
    orderId: order._id,
    providerOrderId: razorpayOrderId,
    provider: 'RAZORPAY',
  });
  if (!payment) {
    logPaymentFailure('verifyPayment_order_mismatch', {
      orderId: order._id.toString(),
      providerOrderId: razorpayOrderId,
      reason: 'Missing Payment record for order/providerOrderId pair',
    });
    throw new ApiError(400, 'Payment order record does not match this order.');
  }

  if (
    payment.currency !== 'INR' ||
    Math.round(payment.amount * 100) !== Math.round(order.total * 100)
  ) {
    throw new ApiError(400, 'Payment amount or currency mismatch.');
  }

  const isValid = verifyRazorpayPaymentSignature({
    razorpayOrderId,
    razorpayPaymentId,
    razorpaySignature,
  });

  if (!isValid) {
    logPaymentFailure('verifyPayment_invalid_signature', {
      orderId: order._id.toString(),
      providerOrderId: razorpayOrderId,
      reason: 'HMAC signature mismatch',
    });

    const previousPaymentDoc = await Payment.findOneAndUpdate(
      { _id: payment._id, paymentStatus: { $nin: ['CAPTURED', 'PARTIALLY_REFUNDED', 'REFUNDED'] } },
      {
        $set: {
          paymentStatus: 'FAILED',
          failureReason: 'Invalid Razorpay signature',
        },
      }
    );

    const failedOrder = await Order.findOneAndUpdate(
      {
        _id: order._id,
        paymentStatus: { $in: [PAYMENT_STATUS.PENDING, PAYMENT_STATUS.FAILED] },
      },
      {
        $set: { paymentStatus: PAYMENT_STATUS.FAILED },
        $push: {
          statusHistory: {
            status: order.orderStatus,
            updatedBy: req.user._id,
            note: 'Razorpay payment signature verification failed',
          },
        },
      },
      { new: true }
    );
    if (failedOrder) {
      if (previousPaymentDoc?.paymentStatus === 'CREATED') {
        await createNotification({
          userId: req.user._id,
          title: 'Payment Failed',
          message: `Online payment verification failed for order ${failedOrder.orderNumber}. You can retry payment from your order page.`,
          category: 'PAYMENT_CONFIRMATION',
          relatedOrderId: failedOrder._id,
          relatedUrl: `/account/orders/${failedOrder._id}`,
          emailTo: req.user.email,
          recipientName: req.user.name,
          dedupeKey: `payment_failed:${payment._id.toString()}`,
          templateKey: 'PAYMENT_UPDATE',
          templateData: {
            orderNumber: failedOrder.orderNumber,
            total: failedOrder.total,
            paymentMethod: failedOrder.paymentMethod,
            paymentStatus: PAYMENT_STATUS.FAILED,
            reason: 'Signature verification failed',
          },
        });
      }
      emitCommittedOrderLifecycle(failedOrder, SOCKET_EVENTS.ORDER_STATUS);
    }
    throw new ApiError(400, 'Payment signature verification failed.');
  }

  const updatedOrder = await finalizeVerifiedOrderPayment({
    order,
    user: req.user,
    paymentDoc: payment,
    providerOrderId: razorpayOrderId,
    providerPaymentId: razorpayPaymentId,
    paymentMethod: paymentMethod || 'RAZORPAY',
    statusNote: 'Online payment verified via Razorpay',
    transactionDescription: (claimed) =>
      `Razorpay payment captured for order ${claimed.orderNumber}`,
  });

  return sendSuccess(res, {
    message: 'Payment verified successfully.',
    data: { order: updatedOrder },
  });
});

export const handleRazorpayWebhook = asyncHandler(async (req, res) => {
  const signature = req.headers['x-razorpay-signature'];
  const rawBody = req.rawBody || JSON.stringify(req.body);

  let valid = false;
  try {
    valid = verifyRazorpayWebhookSignature(rawBody, signature);
  } catch (err) {
    logPaymentFailure('webhook_config_error', { reason: err.message });
    throw err;
  }

  if (!valid) {
    logPaymentFailure('webhook_invalid_signature', { reason: 'HMAC signature mismatch' });
    throw new ApiError(400, 'Invalid Razorpay webhook signature.');
  }

  const event = req.body;
  const eventType = event?.event;
  const eventDeliveryId = req.headers['x-razorpay-event-id']
    ? String(req.headers['x-razorpay-event-id'])
    : '';
  const paymentEntity = event?.payload?.payment?.entity;
  const refundEntity = event?.payload?.refund?.entity;

  if (eventType === 'payment.captured' && paymentEntity?.order_id) {
    const existingPayment = await Payment.findOne({ providerOrderId: paymentEntity.order_id });
    if (!existingPayment) {
      return sendSuccess(res, { message: 'Webhook processed.', data: { received: true } });
    }
    if (eventDeliveryId && existingPayment.processedWebhookIds?.includes(eventDeliveryId)) {
      return sendSuccess(res, { message: 'Webhook already processed.', data: { received: true } });
    }
    if (
      (paymentEntity.currency && paymentEntity.currency !== existingPayment.currency) ||
      (paymentEntity.amount != null &&
        Number(paymentEntity.amount) !== Math.round(existingPayment.amount * 100))
    ) {
      logPaymentFailure('webhook_amount_mismatch', {
        orderId: existingPayment.orderId.toString(),
        providerOrderId: paymentEntity.order_id,
        reason: 'Captured webhook amount or currency mismatch',
      });
      throw new ApiError(400, 'Webhook payment amount or currency mismatch.');
    }

    const updatedOrder = await runWithOptionalTransaction(async (session) => {
      const sessionOpts = session ? { session } : {};
      const capturedPayment = await Payment.findOneAndUpdate(
        {
          _id: existingPayment._id,
          paymentStatus: { $nin: ['CAPTURED', 'PARTIALLY_REFUNDED', 'REFUNDED'] },
        },
        {
          $set: {
            providerPaymentId: paymentEntity.id,
            paymentStatus: 'CAPTURED',
            signatureVerified: true,
            paymentMethod: paymentEntity.method?.toUpperCase() || 'RAZORPAY',
            transactionReference: paymentEntity.id,
            failureReason: '',
            rawEvent: event,
          },
          ...(eventDeliveryId ? { $addToSet: { processedWebhookIds: eventDeliveryId } } : {}),
        },
        { new: true, ...sessionOpts }
      );

      if (!capturedPayment) {
        if (eventDeliveryId) {
          await Payment.updateOne(
            { _id: existingPayment._id },
            { $addToSet: { processedWebhookIds: eventDeliveryId } },
            sessionOpts
          );
        }
        return null;
      }

      const currentOrder = await Order.findById(capturedPayment.orderId, null, sessionOpts);
      if (!currentOrder) return null;

      await Transaction.findOneAndUpdate(
        { orderId: currentOrder._id, type: 'ORDER_PAYMENT' },
        {
          $setOnInsert: {
            orderId: currentOrder._id,
            userId: currentOrder.customerId,
            restaurantId: currentOrder.restaurantId,
            type: 'ORDER_PAYMENT',
            amount: currentOrder.total,
            currency: 'INR',
            status: 'COMPLETED',
            description: `Razorpay webhook capture for order ${currentOrder.orderNumber}`,
          },
        },
        { upsert: true, new: true, ...sessionOpts }
      );

      // Out-of-order protection: if order was cancelled/rejected before late capture arrived, queue refund
      if (
        [
          ORDER_STATUS.CANCELLED,
          ORDER_STATUS.RESTAURANT_REJECTED,
          ORDER_STATUS.DELIVERY_FAILED,
        ].includes(currentOrder.orderStatus)
      ) {
        const orderNeedingRefund = await Order.findOneAndUpdate(
          {
            _id: currentOrder._id,
            paymentStatus: { $in: [PAYMENT_STATUS.PENDING, PAYMENT_STATUS.FAILED] },
          },
          {
            $set: { paymentStatus: PAYMENT_STATUS.REFUND_PENDING },
            $push: {
              statusHistory: {
                status: currentOrder.orderStatus,
                updatedBy: null,
                note: 'Late payment captured on closed order; refund queued',
              },
            },
          },
          { new: true, ...sessionOpts }
        );

        const existingRefund = await Refund.findOne(
          { orderId: currentOrder._id },
          null,
          sessionOpts
        );
        if (!existingRefund) {
          await Refund.create(
            [
              {
                orderId: currentOrder._id,
                paymentId: capturedPayment._id,
                customerId: currentOrder.customerId,
                amount: currentOrder.total,
                refundType: 'FULL',
                reason: 'Late Razorpay capture after order closure',
                status: 'PENDING',
              },
            ],
            sessionOpts
          );
        }
        return orderNeedingRefund;
      }

      return Order.findOneAndUpdate(
        {
          _id: currentOrder._id,
          paymentStatus: { $in: [PAYMENT_STATUS.PENDING, PAYMENT_STATUS.FAILED] },
        },
        {
          $set: { paymentStatus: PAYMENT_STATUS.PAID },
          $push: {
            statusHistory: {
              status: currentOrder.orderStatus,
              updatedBy: null,
              note: 'Online payment captured via Razorpay webhook',
            },
          },
        },
        { new: true, ...sessionOpts }
      );
    });

    if (updatedOrder) {
      const customerRecipient = await resolveUserRecipient(updatedOrder.customerId);
      const isLateClosureRefund = updatedOrder.paymentStatus === PAYMENT_STATUS.REFUND_PENDING;
      await createNotification({
        userId: updatedOrder.customerId,
        title: isLateClosureRefund ? 'Payment Captured (Refund Queued)' : 'Payment Confirmed',
        message: isLateClosureRefund
          ? `Payment of ₹${updatedOrder.total} for closed order ${updatedOrder.orderNumber} was captured and queued for refund.`
          : `Your payment of ₹${updatedOrder.total} for order ${updatedOrder.orderNumber} has been confirmed.`,
        category: 'PAYMENT_CONFIRMATION',
        relatedOrderId: updatedOrder._id,
        relatedUrl: `/account/orders/${updatedOrder._id}`,
        emailTo: customerRecipient.email,
        recipientName: customerRecipient.name,
        dedupeKey: `payment_captured:${updatedOrder._id.toString()}`,
        templateKey: 'PAYMENT_UPDATE',
        templateData: {
          orderNumber: updatedOrder.orderNumber,
          total: updatedOrder.total,
          paymentMethod: updatedOrder.paymentMethod,
          paymentStatus: updatedOrder.paymentStatus,
          ...(isLateClosureRefund
            ? { reason: 'Late capture after order closure; automatic refund queued.' }
            : {}),
        },
      });
      emitCommittedOrderLifecycle(updatedOrder, SOCKET_EVENTS.ORDER_STATUS);
    }
  } else if (eventType === 'payment.failed' && paymentEntity?.order_id) {
    const existingPayment = await Payment.findOne({ providerOrderId: paymentEntity.order_id });
    if (existingPayment) {
      const reason = paymentEntity.error_description || 'Payment failed';
      logPaymentFailure('webhook_payment_failed', {
        orderId: existingPayment.orderId.toString(),
        providerOrderId: paymentEntity.order_id,
        reason,
      });

      const failedPayment = await Payment.findOneAndUpdate(
        {
          _id: existingPayment._id,
          paymentStatus: 'CREATED',
        },
        {
          $set: {
            paymentStatus: 'FAILED',
            failureReason: reason,
            rawEvent: event,
          },
          ...(eventDeliveryId ? { $addToSet: { processedWebhookIds: eventDeliveryId } } : {}),
        },
        { new: true }
      );

      if (failedPayment) {
        // Out-of-order protection: only update PENDING order to FAILED; never downgrade PAID/REFUNDED
        const currentOrder = await Order.findById(failedPayment.orderId);
        if (currentOrder && currentOrder.paymentStatus === PAYMENT_STATUS.PENDING) {
          const updatedOrder = await Order.findOneAndUpdate(
            { _id: currentOrder._id, paymentStatus: PAYMENT_STATUS.PENDING },
            {
              $set: { paymentStatus: PAYMENT_STATUS.FAILED },
              $push: {
                statusHistory: {
                  status: currentOrder.orderStatus,
                  updatedBy: null,
                  note: `Online payment failed: ${reason}`,
                },
              },
            },
            { new: true }
          );
          if (updatedOrder) {
            const customerRecipient = await resolveUserRecipient(updatedOrder.customerId);
            await createNotification({
              userId: updatedOrder.customerId,
              title: 'Payment Failed',
              message: `Your online payment for order ${updatedOrder.orderNumber} failed. Please retry payment to proceed.`,
              category: 'PAYMENT_CONFIRMATION',
              relatedOrderId: updatedOrder._id,
              relatedUrl: `/account/orders/${updatedOrder._id}`,
              emailTo: customerRecipient.email,
              recipientName: customerRecipient.name,
              dedupeKey: `payment_failed:${failedPayment._id.toString()}`,
              templateKey: 'PAYMENT_UPDATE',
              templateData: {
                orderNumber: updatedOrder.orderNumber,
                total: updatedOrder.total,
                paymentMethod: updatedOrder.paymentMethod,
                paymentStatus: PAYMENT_STATUS.FAILED,
                reason,
              },
            });
            emitCommittedOrderLifecycle(updatedOrder, SOCKET_EVENTS.ORDER_STATUS);
          }
        }
      }
    }
  } else if (
    (eventType === 'refund.processed' || eventType === 'refund.created') &&
    refundEntity?.payment_id
  ) {
    const dedupeKey = eventDeliveryId || `${eventType}:${refundEntity.id || ''}`;
    const payment = await Payment.findOne({ providerPaymentId: refundEntity.payment_id });
    if (payment && !payment.processedWebhookIds?.includes(dedupeKey)) {
      if (eventType === 'refund.created') {
        await Payment.updateOne(
          { _id: payment._id },
          { $addToSet: { processedWebhookIds: dedupeKey } }
        );
      } else {
        let webhookRefundMeta = null;
        const webhookOrder = await runWithOptionalTransaction(async (session) => {
          const sessionOpts = session ? { session } : {};
          const freshPayment = await Payment.findById(payment._id, null, sessionOpts);
          if (!freshPayment || freshPayment.processedWebhookIds?.includes(dedupeKey)) {
            return null;
          }

          await Payment.updateOne(
            { _id: freshPayment._id },
            { $addToSet: { processedWebhookIds: dedupeKey } },
            sessionOpts
          );

          const existingRefund = await Refund.findOne(
            { orderId: freshPayment.orderId },
            null,
            sessionOpts
          );
          if (
            existingRefund &&
            ((refundEntity.id && existingRefund.providerRefundId === refundEntity.id) ||
              existingRefund.partialRefunds?.some((p) => p.providerRefundId === refundEntity.id))
          ) {
            return null;
          }

          const alreadyRefunded = freshPayment.refundedAmount || 0;
          const remaining = roundCurrency(freshPayment.amount - alreadyRefunded);
          if (remaining <= 0) return null;

          const webhookAmountInr =
            refundEntity.amount != null ? roundCurrency(Number(refundEntity.amount) / 100) : remaining;
          const appliedAmount = Math.min(remaining, Math.max(0, webhookAmountInr));
          if (appliedAmount <= 0) return null;

          const newRefundedTotal = roundCurrency(alreadyRefunded + appliedAmount);
          const isFull = newRefundedTotal >= roundCurrency(freshPayment.amount) - 0.01;

          await Payment.findByIdAndUpdate(
            freshPayment._id,
            {
              $set: {
                refundedAmount: newRefundedTotal,
                paymentStatus: isFull ? 'REFUNDED' : 'PARTIALLY_REFUNDED',
              },
            },
            sessionOpts
          );

          const currentOrder = await Order.findById(freshPayment.orderId, null, sessionOpts);
          if (!currentOrder) return null;

          if (existingRefund) {
            const updatedRefundDoc = await Refund.findByIdAndUpdate(
              existingRefund._id,
              {
                $set: {
                  refundedAmount: newRefundedTotal,
                  refundType: isFull ? 'FULL' : 'PARTIAL',
                  providerRefundId: refundEntity.id || existingRefund.providerRefundId,
                  status: isFull ? 'PROCESSED' : 'PARTIALLY_PROCESSED',
                  processedAt: new Date(),
                },
                $push: {
                  partialRefunds: {
                    amount: appliedAmount,
                    reason: 'Razorpay refund webhook processed',
                    providerRefundId: refundEntity.id || '',
                    processedAt: new Date(),
                  },
                },
              },
              { new: true, ...sessionOpts }
            );
            webhookRefundMeta = {
              refundId: updatedRefundDoc._id.toString(),
              appliedAmount,
              isFull,
              partialCount: updatedRefundDoc.partialRefunds?.length || 1,
              providerRefundId: refundEntity.id || '',
            };
          } else {
            const [createdRefundDoc] = await Refund.create(
              [
                {
                  orderId: freshPayment.orderId,
                  paymentId: freshPayment._id,
                  customerId: currentOrder.customerId,
                  amount: appliedAmount,
                  refundedAmount: newRefundedTotal,
                  refundType: isFull ? 'FULL' : 'PARTIAL',
                  reason: 'Razorpay refund webhook',
                  status: isFull ? 'PROCESSED' : 'PARTIALLY_PROCESSED',
                  providerRefundId: refundEntity.id || '',
                  processedAt: new Date(),
                  partialRefunds: [
                    {
                      amount: appliedAmount,
                      reason: 'Razorpay refund webhook processed',
                      providerRefundId: refundEntity.id || '',
                      processedAt: new Date(),
                    },
                  ],
                },
              ],
              sessionOpts
            );
            webhookRefundMeta = {
              refundId: createdRefundDoc._id.toString(),
              appliedAmount,
              isFull,
              partialCount: createdRefundDoc.partialRefunds?.length || 1,
              providerRefundId: refundEntity.id || '',
            };
          }

          await Transaction.findOneAndUpdate(
            { orderId: currentOrder._id, type: 'REFUND' },
            {
              $inc: { amount: -Math.abs(appliedAmount) },
              $set: {
                status: 'COMPLETED',
                description: `Refund processed for ${currentOrder.orderNumber}`,
              },
              $setOnInsert: {
                orderId: currentOrder._id,
                userId: currentOrder.customerId,
                type: 'REFUND',
                currency: 'INR',
              },
            },
            { upsert: true, new: true, ...sessionOpts }
          );

          return Order.findByIdAndUpdate(
            currentOrder._id,
            {
              $set: {
                paymentStatus: isFull ? PAYMENT_STATUS.REFUNDED : PAYMENT_STATUS.PARTIALLY_REFUNDED,
                ...(isFull ? { orderStatus: ORDER_STATUS.REFUNDED } : {}),
              },
              $push: {
                statusHistory: {
                  status: isFull ? ORDER_STATUS.REFUNDED : currentOrder.orderStatus,
                  updatedBy: null,
                  note: isFull
                    ? 'Full refund confirmed via Razorpay webhook'
                    : `Partial refund of ₹${appliedAmount} confirmed via Razorpay webhook`,
                },
              },
            },
            { new: true, ...sessionOpts }
          );
        });

        if (webhookOrder) {
          const customerRecipient = await resolveUserRecipient(webhookOrder.customerId);
          const refundDedupeKey = webhookRefundMeta?.providerRefundId
            ? `refund_processed:${webhookRefundMeta.providerRefundId}`
            : `refund_processed:${webhookRefundMeta?.refundId || webhookOrder._id.toString()}:part:${webhookRefundMeta?.partialCount || 1}`;
          await createNotification({
            userId: webhookOrder.customerId,
            title: webhookRefundMeta?.isFull ? 'Refund Processed' : 'Partial Refund Processed',
            message: `Your refund of ₹${webhookRefundMeta?.appliedAmount ?? webhookOrder.total} for order ${webhookOrder.orderNumber} has been processed.`,
            category: 'REFUND_UPDATE',
            relatedOrderId: webhookOrder._id,
            relatedUrl: `/account/orders/${webhookOrder._id}`,
            emailTo: customerRecipient.email,
            recipientName: customerRecipient.name,
            dedupeKey: refundDedupeKey,
            templateKey: 'REFUND_UPDATE',
            templateData: {
              orderNumber: webhookOrder.orderNumber,
              refundAmount: webhookRefundMeta?.appliedAmount ?? webhookOrder.total,
              paymentStatus: webhookRefundMeta?.isFull ? 'REFUNDED' : 'PARTIALLY_REFUNDED',
              reason: 'Refund confirmed via payment gateway',
            },
          });
          emitCommittedOrderLifecycle(webhookOrder, SOCKET_EVENTS.ORDER_STATUS);
        }
      }
    }
  } else if (eventType === 'refund.failed' && refundEntity?.payment_id) {
    const dedupeKey = eventDeliveryId || `refund.failed:${refundEntity.id || ''}`;
    const payment = await Payment.findOne({ providerPaymentId: refundEntity.payment_id });
    if (payment && !payment.processedWebhookIds?.includes(dedupeKey)) {
      logPaymentFailure('webhook_refund_failed', {
        orderId: payment.orderId.toString(),
        reason: 'Razorpay refund failed',
      });
      await Payment.updateOne(
        { _id: payment._id },
        { $addToSet: { processedWebhookIds: dedupeKey } }
      );
      await Refund.findOneAndUpdate(
        { orderId: payment.orderId, status: { $in: ['PENDING', 'APPROVED'] } },
        { $set: { status: 'FAILED', adminNote: 'Razorpay refund failed webhook received' } }
      );

      const currentOrder = await Order.findById(payment.orderId);
      if (currentOrder && currentOrder.paymentStatus === PAYMENT_STATUS.REFUND_PENDING) {
        const revertedPaymentStatus =
          (payment.refundedAmount || 0) > 0 ? PAYMENT_STATUS.PARTIALLY_REFUNDED : PAYMENT_STATUS.PAID;
        const revertedOrder = await Order.findOneAndUpdate(
          { _id: currentOrder._id, paymentStatus: PAYMENT_STATUS.REFUND_PENDING },
          {
            $set: { paymentStatus: revertedPaymentStatus },
            $push: {
              statusHistory: {
                status: currentOrder.orderStatus,
                updatedBy: null,
                note: 'Razorpay refund failed; previous payment status restored',
              },
            },
          },
          { new: true }
        );
        if (revertedOrder) {
          const customerRecipient = await resolveUserRecipient(revertedOrder.customerId);
          await createNotification({
            userId: revertedOrder.customerId,
            title: 'Refund Failed',
            message: `Your refund for order ${revertedOrder.orderNumber} failed at the payment gateway. Our team will review it shortly.`,
            category: 'REFUND_UPDATE',
            relatedOrderId: revertedOrder._id,
            relatedUrl: `/account/orders/${revertedOrder._id}`,
            emailTo: customerRecipient.email,
            recipientName: customerRecipient.name,
            dedupeKey: `refund_failed:${refundEntity.id || payment._id.toString()}`,
            templateKey: 'REFUND_UPDATE',
            templateData: {
              orderNumber: revertedOrder.orderNumber,
              paymentStatus: 'FAILED',
              reason: 'Payment gateway could not complete refund transfer.',
            },
          });
          emitCommittedOrderLifecycle(revertedOrder, SOCKET_EVENTS.ORDER_STATUS);
        }
      }
    }
  }

  return sendSuccess(res, { message: 'Webhook processed.', data: { received: true } });
});

export const requestCustomerRefund = asyncHandler(async (req, res) => {
  const { orderId, amount, reason } = req.body;
  const order = await Order.findOne({ _id: orderId, customerId: req.user._id });
  if (!order) throw new ApiError(404, 'Order not found.');

  if (![PAYMENT_STATUS.PAID, PAYMENT_STATUS.PARTIALLY_REFUNDED].includes(order.paymentStatus)) {
    throw new ApiError(400, 'Refund requests are only allowed for paid orders.');
  }

  const payment = await Payment.findOne({
    orderId: order._id,
    paymentStatus: { $in: ['CAPTURED', 'PARTIALLY_REFUNDED'] },
  });
  const capturedTotal = payment ? payment.amount : order.total;
  const alreadyRefunded = payment?.refundedAmount || 0;
  const remaining = roundCurrency(capturedTotal - alreadyRefunded);

  if (remaining <= 0) {
    throw new ApiError(400, 'This order has already been fully refunded.');
  }

  const requestedAmount = amount !== undefined ? roundCurrency(amount) : remaining;
  if (requestedAmount <= 0 || requestedAmount > remaining) {
    throw new ApiError(400, `Refund amount must be between ₹1 and ₹${remaining}.`);
  }

  const refund = await runWithOptionalTransaction(async (session) => {
    const sessionOpts = session ? { session } : {};
    const existingRefund = await Refund.findOne({ orderId: order._id }, null, sessionOpts);
    if (existingRefund && existingRefund.status === 'PENDING') {
      throw new ApiError(409, 'A refund request is already pending for this order.');
    }

    let refundDoc;
    if (existingRefund) {
      refundDoc = await Refund.findByIdAndUpdate(
        existingRefund._id,
        {
          $set: {
            amount: requestedAmount,
            refundType: requestedAmount < remaining ? 'PARTIAL' : 'FULL',
            reason,
            status: 'PENDING',
          },
        },
        { new: true, ...sessionOpts }
      );
    } else {
      const [created] = await Refund.create(
        [
          {
            orderId: order._id,
            paymentId: payment?._id || null,
            customerId: req.user._id,
            amount: requestedAmount,
            refundType: requestedAmount < remaining ? 'PARTIAL' : 'FULL',
            reason,
            status: 'PENDING',
          },
        ],
        sessionOpts
      );
      refundDoc = created;
    }

    const updatedOrder = await Order.findByIdAndUpdate(
      order._id,
      {
        $set: { paymentStatus: PAYMENT_STATUS.REFUND_PENDING },
        $push: {
          statusHistory: {
            status: order.orderStatus,
            updatedBy: req.user._id,
            note: `Refund of ₹${requestedAmount} requested: ${reason}`,
          },
        },
      },
      { new: true, ...sessionOpts }
    );

    return { refundDoc, updatedOrder };
  });

  await createNotification({
    userId: req.user._id,
    title: 'Refund Request Received',
    message: `Your refund request of ₹${requestedAmount} for order ${order.orderNumber} is pending review.`,
    category: 'REFUND_UPDATE',
    relatedOrderId: order._id,
    relatedUrl: `/account/orders/${order._id}`,
    emailTo: req.user.email,
    recipientName: req.user.name,
    dedupeKey: `refund_requested:${refund.refundDoc._id.toString()}:${new Date(
      refund.refundDoc.updatedAt || Date.now()
    ).getTime()}`,
    templateKey: 'REFUND_UPDATE',
    templateData: {
      orderNumber: order.orderNumber,
      refundAmount: requestedAmount,
      paymentStatus: PAYMENT_STATUS.REFUND_PENDING,
      reason,
    },
  });

  emitCommittedOrderLifecycle(refund.updatedOrder, SOCKET_EVENTS.ORDER_STATUS);

  return sendSuccess(res, {
    statusCode: 201,
    message: 'Refund request submitted.',
    data: { refund: refund.refundDoc },
  });
});

export const processRefund = asyncHandler(async (req, res) => {
  const { refundId, orderId, action = 'APPROVE_PROCESS', amount, adminNote = '' } = req.body;

  let claimedRefund = null;
  let directOrderLockKey = null;

  if (refundId) {
    claimedRefund = await Refund.findOneAndUpdate(
      { _id: refundId, status: 'PENDING' },
      { $set: { status: 'APPROVED' } },
      { new: true }
    );
    if (!claimedRefund) {
      const existing = await Refund.findById(refundId);
      if (!existing) throw new ApiError(404, 'Refund request not found.');
      throw new ApiError(400, 'This refund has already been finalized or is being processed.');
    }
    directOrderLockKey = claimedRefund.orderId.toString();
    if (inFlightOrderRefunds.has(directOrderLockKey)) {
      await Refund.updateOne(
        { _id: claimedRefund._id, status: 'APPROVED' },
        { $set: { status: 'PENDING' } }
      ).catch(() => {});
      directOrderLockKey = null;
      throw new ApiError(409, 'A refund for this order is already being processed.');
    }
    inFlightOrderRefunds.add(directOrderLockKey);
  } else {
    directOrderLockKey = orderId.toString();
    if (inFlightOrderRefunds.has(directOrderLockKey)) {
      throw new ApiError(409, 'A refund for this order is already being processed.');
    }
    inFlightOrderRefunds.add(directOrderLockKey);
  }

  const releaseLocks = async (restorePending = false) => {
    if (directOrderLockKey) inFlightOrderRefunds.delete(directOrderLockKey);
    if (restorePending && claimedRefund) {
      await Refund.updateOne(
        { _id: claimedRefund._id, status: 'APPROVED' },
        { $set: { status: 'PENDING' } }
      ).catch(() => {});
    }
  };

  try {
    const targetOrderId = claimedRefund ? claimedRefund.orderId : orderId;
    const order = await Order.findById(targetOrderId);
    if (!order) {
      await releaseLocks(true);
      throw new ApiError(404, 'Associated order not found.');
    }

    if (action === 'REJECT') {
      if (!claimedRefund) {
        await releaseLocks(false);
        throw new ApiError(400, 'refundId is required to reject a refund request.');
      }
      const { refund, updatedOrder } = await runWithOptionalTransaction(async (session) => {
        const sessionOpts = session ? { session } : {};
        const rejectedRefund = await Refund.findByIdAndUpdate(
          claimedRefund._id,
          {
            $set: {
              status: 'REJECTED',
              adminNote,
              processedBy: req.user._id,
              processedAt: new Date(),
            },
          },
          { new: true, ...sessionOpts }
        );

        let savedOrder = order;
        if (order.paymentStatus === PAYMENT_STATUS.REFUND_PENDING) {
          const paymentDoc = await Payment.findOne(
            { orderId: order._id, paymentStatus: { $in: ['CAPTURED', 'PARTIALLY_REFUNDED'] } },
            null,
            sessionOpts
          );
          const restoredPayStatus =
            (paymentDoc?.refundedAmount || 0) > 0
              ? PAYMENT_STATUS.PARTIALLY_REFUNDED
              : PAYMENT_STATUS.PAID;
          savedOrder = await Order.findByIdAndUpdate(
            order._id,
            {
              $set: { paymentStatus: restoredPayStatus },
              $push: {
                statusHistory: {
                  status: order.orderStatus,
                  updatedBy: req.user._id,
                  note: `Refund request rejected${adminNote ? `: ${adminNote}` : ''}`,
                },
              },
            },
            { new: true, ...sessionOpts }
          );
        }
        return { refund: rejectedRefund, updatedOrder: savedOrder };
      });

      await releaseLocks(false);
      const customerRecipient = await resolveUserRecipient(updatedOrder.customerId);
      await createNotification({
        userId: updatedOrder.customerId,
        title: 'Refund Request Rejected',
        message: `Your refund request for order ${updatedOrder.orderNumber} was declined${adminNote ? `: ${adminNote}` : '.'}`,
        category: 'REFUND_UPDATE',
        relatedOrderId: updatedOrder._id,
        relatedUrl: `/account/orders/${updatedOrder._id}`,
        emailTo: customerRecipient.email,
        recipientName: customerRecipient.name,
        dedupeKey: `refund_rejected:${refund._id.toString()}:${new Date(
          refund.processedAt || Date.now()
        ).getTime()}`,
        templateKey: 'REFUND_UPDATE',
        templateData: {
          orderNumber: updatedOrder.orderNumber,
          refundAmount: refund.amount,
          paymentStatus: 'REJECTED',
          reason: adminNote || 'Refund request declined after review',
        },
      });
      emitCommittedOrderLifecycle(updatedOrder, SOCKET_EVENTS.ORDER_STATUS);
      return sendSuccess(res, { message: 'Refund request rejected.', data: { refund } });
    }

    // APPROVE_PROCESS
    const payment = await Payment.findOne({
      orderId: order._id,
      paymentStatus: { $in: ['CAPTURED', 'PARTIALLY_REFUNDED'] },
    });

    if (order.paymentStatus === PAYMENT_STATUS.REFUNDED || payment?.paymentStatus === 'REFUNDED') {
      await releaseLocks(true);
      throw new ApiError(400, 'This order has already been fully refunded.');
    }

    if (
      !payment &&
      ![PAYMENT_STATUS.PAID, PAYMENT_STATUS.REFUND_PENDING, PAYMENT_STATUS.PARTIALLY_REFUNDED].includes(
        order.paymentStatus
      )
    ) {
      await releaseLocks(true);
      throw new ApiError(400, 'Only paid orders can be refunded.');
    }

    const capturedTotal = payment ? payment.amount : order.total;
    const alreadyRefunded = payment?.refundedAmount || 0;
    const remainingRefundable = roundCurrency(capturedTotal - alreadyRefunded);

    if (remainingRefundable <= 0) {
      await releaseLocks(true);
      throw new ApiError(400, 'No refundable balance remains for this order.');
    }

    const requestedAmount =
      amount !== undefined
        ? roundCurrency(amount)
        : claimedRefund
          ? roundCurrency(claimedRefund.amount)
          : remainingRefundable;

    if (requestedAmount <= 0 || requestedAmount > remainingRefundable) {
      await releaseLocks(true);
      throw new ApiError(
        400,
        `Refund amount (₹${requestedAmount}) exceeds remaining refundable balance (₹${remainingRefundable}).`
      );
    }

    const newRefundedTotal = roundCurrency(alreadyRefunded + requestedAmount);
    const isFullRefund = newRefundedTotal >= roundCurrency(capturedTotal) - 0.01;

    if (isFullRefund) {
      assertValidOrderTransition(order.orderStatus, ORDER_STATUS.REFUNDED, 'refund');
    }

    let providerRefundId = '';
    if (payment?.provider === 'RAZORPAY' && payment.providerPaymentId && isRazorpayConfigured()) {
      const rzpRefund = await initiateRazorpayRefund({
        providerPaymentId: payment.providerPaymentId,
        amountInInr: requestedAmount,
        notes: {
          orderNumber: order.orderNumber,
          reason: claimedRefund?.reason || adminNote || 'Admin refund',
        },
      });
      providerRefundId = rzpRefund.id;
    }

    const finalized = await runWithOptionalTransaction(async (session) => {
      const sessionOpts = session ? { session } : {};
      const existingOrderRefund = claimedRefund
        ? claimedRefund
        : await Refund.findOne({ orderId: order._id }, null, sessionOpts);

      if (existingOrderRefund?.status === 'PROCESSED' && isFullRefund) {
        throw new ApiError(409, 'Refund already finalized for this order.');
      }

      let processedRefund;
      const partialEntry = {
        amount: requestedAmount,
        reason: claimedRefund?.reason || adminNote || 'Admin refund',
        providerRefundId,
        processedBy: req.user._id,
        processedAt: new Date(),
      };

      if (existingOrderRefund) {
        processedRefund = await Refund.findByIdAndUpdate(
          existingOrderRefund._id,
          {
            $set: {
              refundedAmount: newRefundedTotal,
              refundType: isFullRefund ? 'FULL' : 'PARTIAL',
              providerRefundId: providerRefundId || existingOrderRefund.providerRefundId,
              status: isFullRefund ? 'PROCESSED' : 'PARTIALLY_PROCESSED',
              adminNote,
              processedBy: req.user._id,
              processedAt: new Date(),
            },
            $push: { partialRefunds: partialEntry },
          },
          { new: true, ...sessionOpts }
        );
      } else {
        const [created] = await Refund.create(
          [
            {
              orderId: order._id,
              paymentId: payment?._id || null,
              customerId: order.customerId,
              amount: requestedAmount,
              refundedAmount: newRefundedTotal,
              refundType: isFullRefund ? 'FULL' : 'PARTIAL',
              reason: adminNote || 'Admin initiated refund',
              status: isFullRefund ? 'PROCESSED' : 'PARTIALLY_PROCESSED',
              providerRefundId,
              adminNote,
              processedBy: req.user._id,
              processedAt: new Date(),
              partialRefunds: [partialEntry],
            },
          ],
          sessionOpts
        );
        processedRefund = created;
      }

      if (payment) {
        const updatedPayment = await Payment.findOneAndUpdate(
          {
            _id: payment._id,
            refundedAmount: alreadyRefunded,
            $expr: { $lte: [{ $add: ['$refundedAmount', requestedAmount] }, '$amount'] },
          },
          {
            $set: {
              refundedAmount: newRefundedTotal,
              paymentStatus: isFullRefund ? 'REFUNDED' : 'PARTIALLY_REFUNDED',
            },
          },
          { new: true, ...sessionOpts }
        );
        if (!updatedPayment) {
          throw new ApiError(
            409,
            'Refundable balance changed concurrently. Total refunded cannot exceed captured amount.'
          );
        }
      }

      const nextPaymentStatus = isFullRefund
        ? PAYMENT_STATUS.REFUNDED
        : PAYMENT_STATUS.PARTIALLY_REFUNDED;

      const updatedOrder = await Order.findByIdAndUpdate(
        order._id,
        {
          $set: {
            paymentStatus: nextPaymentStatus,
            ...(isFullRefund ? { orderStatus: ORDER_STATUS.REFUNDED } : {}),
          },
          $push: {
            statusHistory: {
              status: isFullRefund ? ORDER_STATUS.REFUNDED : order.orderStatus,
              updatedBy: req.user._id,
              note: isFullRefund
                ? adminNote || 'Full refund processed'
                : `Partial refund of ₹${requestedAmount} processed${adminNote ? `: ${adminNote}` : ''}`,
            },
          },
        },
        { new: true, ...sessionOpts }
      );

      await Transaction.findOneAndUpdate(
        { orderId: order._id, type: 'REFUND' },
        {
          $inc: { amount: -Math.abs(requestedAmount) },
          $set: {
            status: 'COMPLETED',
            description: isFullRefund
              ? `Full refund processed for ${order.orderNumber}`
              : `Partial refund(s) totalling ₹${newRefundedTotal} processed for ${order.orderNumber}`,
          },
          $setOnInsert: {
            orderId: order._id,
            userId: order.customerId,
            type: 'REFUND',
            currency: 'INR',
          },
        },
        { upsert: true, new: true, ...sessionOpts }
      );

      return { refund: processedRefund, updatedOrder };
    });

    await releaseLocks(false);

    const customerRecipient = await resolveUserRecipient(finalized.updatedOrder.customerId);
    const refundDedupeKey = providerRefundId
      ? `refund_processed:${providerRefundId}`
      : `refund_processed:${finalized.refund._id.toString()}:part:${
          finalized.refund.partialRefunds?.length || 1
        }`;

    await createNotification({
      userId: finalized.updatedOrder.customerId,
      title: isFullRefund ? 'Refund Processed' : 'Partial Refund Processed',
      message: `Your refund of ₹${requestedAmount} for order ${finalized.updatedOrder.orderNumber} has been processed.`,
      category: 'REFUND_UPDATE',
      relatedOrderId: finalized.updatedOrder._id,
      relatedUrl: `/account/orders/${finalized.updatedOrder._id}`,
      emailTo: customerRecipient.email,
      recipientName: customerRecipient.name,
      dedupeKey: refundDedupeKey,
      templateKey: 'REFUND_UPDATE',
      templateData: {
        orderNumber: finalized.updatedOrder.orderNumber,
        refundAmount: requestedAmount,
        paymentStatus: isFullRefund
          ? PAYMENT_STATUS.REFUNDED
          : PAYMENT_STATUS.PARTIALLY_REFUNDED,
        reason: claimedRefund?.reason || adminNote || 'Refund processed',
      },
    });

    await recordActivity({
      actorId: req.user._id,
      actorRole: ROLES.ADMIN,
      action: isFullRefund ? 'REFUND_PROCESSED' : 'PARTIAL_REFUND_PROCESSED',
      targetType: 'Refund',
      targetId: finalized.refund._id,
      metadata: { amount: requestedAmount, isFullRefund, orderNumber: finalized.updatedOrder.orderNumber },
      req,
    });

    emitCommittedOrderLifecycle(finalized.updatedOrder, SOCKET_EVENTS.ORDER_STATUS);

    return sendSuccess(res, {
      message: isFullRefund
        ? 'Refund processed successfully.'
        : 'Partial refund processed successfully.',
      data: { refund: finalized.refund, order: finalized.updatedOrder },
    });
  } catch (err) {
    await releaseLocks(true);
    throw err;
  }
});

export const getPaymentConfigStatus = asyncHandler(async (req, res) => {
  const configured = isRazorpayConfigured();
  return sendSuccess(res, {
    message: 'Payment gateway configuration status.',
    data: {
      razorpayConfigured: configured,
      sandboxEnabled: !configured && isPaymentSandboxEnabled(),
      keyId: configured ? env.RAZORPAY_KEY_ID : '',
      currency: 'INR',
    },
  });
});
