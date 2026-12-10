import crypto from 'crypto';
import Razorpay from 'razorpay';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';

let cachedCredentials = { keyId: '', keySecret: '' };
let razorpayInstance = null;

export function isRazorpayConfigured() {
  return Boolean(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET);
}

export function isPaymentSandboxEnabled() {
  return !isRazorpayConfigured() && Boolean(env.ALLOW_PAYMENT_SANDBOX);
}

export function getRazorpayClient() {
  if (!isRazorpayConfigured()) {
    throw new ApiError(
      503,
      'Razorpay is not configured. Please provide RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in server environment.'
    );
  }
  if (
    !razorpayInstance ||
    cachedCredentials.keyId !== env.RAZORPAY_KEY_ID ||
    cachedCredentials.keySecret !== env.RAZORPAY_KEY_SECRET
  ) {
    cachedCredentials = {
      keyId: env.RAZORPAY_KEY_ID,
      keySecret: env.RAZORPAY_KEY_SECRET,
    };
    razorpayInstance = new Razorpay({
      key_id: env.RAZORPAY_KEY_ID,
      key_secret: env.RAZORPAY_KEY_SECRET,
    });
  }
  return razorpayInstance;
}

export async function createRazorpayOrder({
  amountInInr,
  currency = 'INR',
  receipt,
  notes = {},
}) {
  const client = getRazorpayClient();
  if (currency !== 'INR') {
    throw new ApiError(400, 'Unsupported payment currency. Only INR is accepted.');
  }
  const numericAmount = Number(amountInInr);
  if (!Number.isFinite(numericAmount)) {
    throw new ApiError(400, 'Invalid payment amount.');
  }
  const amountPaise = Math.round(numericAmount * 100);
  if (amountPaise < 100) {
    throw new ApiError(400, 'Minimum online payment amount is ₹1.');
  }

  return client.orders.create({
    amount: amountPaise,
    currency: 'INR',
    receipt,
    notes,
  });
}

export function verifyRazorpayPaymentSignature({
  razorpayOrderId,
  razorpayPaymentId,
  razorpaySignature,
  secretOverride = null,
}) {
  const secret = secretOverride || env.RAZORPAY_KEY_SECRET;
  if (!secret) {
    throw new ApiError(503, 'RAZORPAY_KEY_SECRET is not configured.');
  }
  if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
    return false;
  }

  const body = `${razorpayOrderId}|${razorpayPaymentId}`;
  const expected = crypto.createHmac('sha256', secret).update(body).digest('hex');

  const expectedBuf = Buffer.from(expected, 'utf8');
  const actualBuf = Buffer.from(String(razorpaySignature), 'utf8');
  if (expectedBuf.length !== actualBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

export function verifyRazorpayWebhookSignature(rawBody, signature, secretOverride = null) {
  const secret = secretOverride || env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret) {
    throw new ApiError(503, 'RAZORPAY_WEBHOOK_SECRET is not configured.');
  }
  if (!rawBody || !signature) {
    return false;
  }

  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  const expectedBuf = Buffer.from(expected, 'utf8');
  const actualBuf = Buffer.from(String(signature), 'utf8');
  if (expectedBuf.length !== actualBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

export async function initiateRazorpayRefund({ providerPaymentId, amountInInr, notes = {} }) {
  const client = getRazorpayClient();
  if (!providerPaymentId) {
    throw new ApiError(400, 'Missing Razorpay payment ID for refund.');
  }
  const numericAmount = Number(amountInInr);
  const amountPaise = Math.round(numericAmount * 100);
  if (!Number.isFinite(numericAmount) || amountPaise < 100) {
    throw new ApiError(400, 'Minimum refundable amount is ₹1.');
  }

  return client.payments.refund(providerPaymentId, {
    amount: amountPaise,
    notes,
  });
}
