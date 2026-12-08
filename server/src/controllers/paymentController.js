import { z } from 'zod';
import { Order } from '../models/Order.js';
import { Payment } from '../models/Payment.js';
import { Refund } from '../models/Refund.js';
import { Transaction } from '../models/Transaction.js';
import { ApiError } from '../utils/ApiError.js';
import { sendSuccess } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ORDER_STATUS, PAYMENT_METHOD, PAYMENT_STATUS, ROLES, SOCKET_EVENTS } from '../utils/constants.js';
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
import { runWithOptionalTransaction } from '../config/db.js';
import {
  assertValidOrderTransition,
  emitCommittedOrderLifecycle,
} from '../services/orderLifecycleService.js';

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
    const failedOrder = await Order.findByIdAndUpdate(
      order._id,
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
    emitCommittedOrderLifecycle(failedOrder, SOCKET_EVENTS.ORDER_STATUS);
    throw new ApiError(400, 'Payment signature verification failed.');
  }

  const updatedOrder = await runWithOptionalTransaction(async (session) => {
    const sessionOpts = session ? { session } : {};
    const claimedOrder = await Order.findOneAndUpdate(
      { _id: order._id, paymentStatus: { $ne: PAYMENT_STATUS.PAID } },
      {
        $set: { paymentStatus: PAYMENT_STATUS.PAID },
        $push: {
          statusHistory: {
            status: order.orderStatus,
            updatedBy: req.user._id,
            note: 'Online payment verified via Razorpay',
          },
        },
      },
      { new: true, ...sessionOpts }
    );
    if (!claimedOrder) {
      throw new ApiError(409, 'Payment already verified for this order.');
    }

    if (payment) {
      await Payment.findByIdAndUpdate(
        payment._id,
        {
          $set: {
            providerPaymentId: razorpayPaymentId,
            paymentStatus: 'CAPTURED',
            signatureVerified: true,
            paymentMethod: paymentMethod || 'RAZORPAY',
            transactionReference: razorpayPaymentId,
          },
        },
        sessionOpts
      );
    } else {
      await Payment.create(
        [
          {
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
          },
        ],
        sessionOpts
      );
    }

    await Transaction.create(
      [
        {
          orderId: claimedOrder._id,
          userId: req.user._id,
          restaurantId: claimedOrder.restaurantId,
          type: 'ORDER_PAYMENT',
          amount: claimedOrder.total,
          status: 'COMPLETED',
          description: `Razorpay payment captured for order ${claimedOrder.orderNumber}`,
        },
      ],
      sessionOpts
    );

    return claimedOrder;
  });

  await createNotification({
    userId: req.user._id,
    title: 'Payment Confirmed',
    message: `Your payment of ₹${updatedOrder.total} for order ${updatedOrder.orderNumber} was verified.`,
    category: 'PAYMENT_CONFIRMATION',
    relatedOrderId: updatedOrder._id,
    relatedUrl: `/account/orders/${updatedOrder._id}`,
  });

  emitCommittedOrderLifecycle(updatedOrder, SOCKET_EVENTS.ORDER_STATUS);

  return sendSuccess(res, {
    message: 'Payment verified successfully.',
    data: { order: updatedOrder },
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
    const payment = await Payment.findOneAndUpdate(
      { providerOrderId: paymentEntity.order_id, paymentStatus: { $ne: 'CAPTURED' } },
      {
        $set: {
          providerPaymentId: paymentEntity.id,
          paymentStatus: 'CAPTURED',
          signatureVerified: true,
          paymentMethod: paymentEntity.method?.toUpperCase() || 'RAZORPAY',
          transactionReference: paymentEntity.id,
          rawEvent: event,
        },
      },
      { new: true }
    );
    if (payment) {
      const updatedOrder = await Order.findOneAndUpdate(
        { _id: payment.orderId, paymentStatus: { $ne: PAYMENT_STATUS.PAID } },
        [
          {
            $set: {
              paymentStatus: PAYMENT_STATUS.PAID,
              statusHistory: {
                $concatArrays: [
                  '$statusHistory',
                  [
                    {
                      status: '$orderStatus',
                      updatedBy: null,
                      timestamp: new Date(),
                      note: 'Online payment captured via Razorpay webhook',
                    },
                  ],
                ],
              },
            },
          },
        ],
        { new: true }
      );
      if (updatedOrder) {
        emitCommittedOrderLifecycle(updatedOrder, SOCKET_EVENTS.ORDER_STATUS);
      }
    }
  } else if (eventType === 'payment.failed' && paymentEntity) {
    const payment = await Payment.findOneAndUpdate(
      { providerOrderId: paymentEntity.order_id, paymentStatus: { $ne: 'CAPTURED' } },
      {
        $set: {
          paymentStatus: 'FAILED',
          failureReason: paymentEntity.error_description || 'Payment failed',
          rawEvent: event,
        },
      },
      { new: true }
    );
    if (payment) {
      const updatedOrder = await Order.findOneAndUpdate(
        { _id: payment.orderId, paymentStatus: { $ne: PAYMENT_STATUS.PAID } },
        [
          {
            $set: {
              paymentStatus: PAYMENT_STATUS.FAILED,
              statusHistory: {
                $concatArrays: [
                  '$statusHistory',
                  [
                    {
                      status: '$orderStatus',
                      updatedBy: null,
                      timestamp: new Date(),
                      note: `Online payment failed: ${paymentEntity.error_description || 'Gateway failure'}`,
                    },
                  ],
                ],
              },
            },
          },
        ],
        { new: true }
      );
      if (updatedOrder) {
        emitCommittedOrderLifecycle(updatedOrder, SOCKET_EVENTS.ORDER_STATUS);
      }
    }
  }

  return sendSuccess(res, { message: 'Webhook processed.', data: { received: true } });
});

export const processRefund = asyncHandler(async (req, res) => {
  const { refundId, action, adminNote } = req.body;
  const claimedRefund = await Refund.findOneAndUpdate(
    { _id: refundId, status: 'PENDING' },
    { $set: { status: 'APPROVED' } },
    { new: true }
  );

  if (!claimedRefund) {
    const existing = await Refund.findById(refundId);
    if (!existing) throw new ApiError(404, 'Refund request not found.');
    throw new ApiError(400, 'This refund has already been finalized or is being processed.');
  }

  const restoreRefundPending = () =>
    Refund.updateOne({ _id: claimedRefund._id, status: 'APPROVED' }, { $set: { status: 'PENDING' } }).catch(
      () => {}
    );

  const order = await Order.findById(claimedRefund.orderId);
  if (!order) {
    await restoreRefundPending();
    throw new ApiError(404, 'Associated order not found.');
  }

  if (action === 'REJECT') {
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
        savedOrder = await Order.findByIdAndUpdate(
          order._id,
          {
            $set: { paymentStatus: PAYMENT_STATUS.PAID },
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

    emitCommittedOrderLifecycle(updatedOrder, SOCKET_EVENTS.ORDER_STATUS);
    return sendSuccess(res, { message: 'Refund request rejected.', data: { refund } });
  }

  try {
    assertValidOrderTransition(order.orderStatus, ORDER_STATUS.REFUNDED, 'refund');
  } catch (err) {
    await restoreRefundPending();
    throw err;
  }

  // APPROVE_PROCESS
  const payment = await Payment.findOne({
    orderId: order._id,
    paymentStatus: 'CAPTURED',
  });

  let providerRefundId = claimedRefund.providerRefundId || '';
  if (payment?.provider === 'RAZORPAY' && payment.providerPaymentId && isRazorpayConfigured()) {
    try {
      const rzpRefund = await initiateRazorpayRefund({
        providerPaymentId: payment.providerPaymentId,
        amountInInr: claimedRefund.amount,
        notes: { orderNumber: order.orderNumber, reason: claimedRefund.reason },
      });
      providerRefundId = rzpRefund.id;
    } catch (err) {
      await restoreRefundPending();
      throw err;
    }
  }

  let finalized;
  try {
    finalized = await runWithOptionalTransaction(async (session) => {
      const sessionOpts = session ? { session } : {};
      const processedRefund = await Refund.findByIdAndUpdate(
        claimedRefund._id,
        {
          $set: {
            status: 'PROCESSED',
            providerRefundId,
            adminNote,
            processedBy: req.user._id,
            processedAt: new Date(),
          },
        },
        { new: true, ...sessionOpts }
      );

      if (payment) {
        await Payment.findByIdAndUpdate(
          payment._id,
          { $set: { paymentStatus: 'REFUNDED' } },
          sessionOpts
        );
      }

      const refundedOrder = await Order.findByIdAndUpdate(
        order._id,
        {
          $set: {
            paymentStatus: PAYMENT_STATUS.REFUNDED,
            orderStatus: ORDER_STATUS.REFUNDED,
          },
          $push: {
            statusHistory: {
              status: ORDER_STATUS.REFUNDED,
              updatedBy: req.user._id,
              note: adminNote || 'Refund processed',
            },
          },
        },
        { new: true, ...sessionOpts }
      );

      await Transaction.create(
        [
          {
            orderId: order._id,
            userId: order.customerId,
            type: 'REFUND',
            amount: -Math.abs(claimedRefund.amount),
            status: 'COMPLETED',
            description: `Refund processed for ${order.orderNumber}`,
          },
        ],
        sessionOpts
      );

      return { refund: processedRefund, updatedOrder: refundedOrder };
    });
  } catch (err) {
    await restoreRefundPending();
    throw err;
  }

  await createNotification({
    userId: finalized.updatedOrder.customerId,
    title: 'Refund Processed',
    message: `Your refund of ₹${finalized.refund.amount} for order ${finalized.updatedOrder.orderNumber} has been processed.`,
    category: 'REFUND_UPDATE',
    relatedOrderId: finalized.updatedOrder._id,
    relatedUrl: `/account/orders/${finalized.updatedOrder._id}`,
  });

  await recordActivity({
    actorId: req.user._id,
    actorRole: ROLES.ADMIN,
    action: 'REFUND_PROCESSED',
    targetType: 'Refund',
    targetId: finalized.refund._id,
    req,
  });

  emitCommittedOrderLifecycle(finalized.updatedOrder, SOCKET_EVENTS.ORDER_STATUS);

  return sendSuccess(res, {
    message: 'Refund processed successfully.',
    data: { refund: finalized.refund },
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
