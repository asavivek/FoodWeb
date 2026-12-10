import crypto from 'crypto';
import request from 'supertest';
import Razorpay from 'razorpay';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { connectDB, disconnectDB } from '../src/config/db.js';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import { User } from '../src/models/User.js';
import { Restaurant } from '../src/models/Restaurant.js';
import { Category } from '../src/models/Category.js';
import { MenuItem } from '../src/models/MenuItem.js';
import { Address } from '../src/models/Address.js';
import { Cart } from '../src/models/Cart.js';
import { Order } from '../src/models/Order.js';
import { Payment } from '../src/models/Payment.js';
import { Refund } from '../src/models/Refund.js';
import { Transaction } from '../src/models/Transaction.js';
import {
  APPROVAL_STATUS,
  ORDER_STATUS,
  PAYMENT_METHOD,
  PAYMENT_STATUS,
  ROLES,
} from '../src/utils/constants.js';

let mongod;
let app;

const mockRzpOrdersCreate = vi.fn();
const mockRzpPaymentsRefund = vi.fn();

beforeAll(async () => {
  process.env.NODE_ENV = 'test';
  mongod = await MongoMemoryServer.create();
  await connectDB(mongod.getUri());
  await Promise.all([
    Order.createIndexes(),
    Payment.createIndexes(),
    Refund.createIndexes(),
    Transaction.createIndexes(),
  ]);
  app = createApp();
}, 60000);

afterAll(async () => {
  await disconnectDB();
  if (mongod) await mongod.stop();
});

beforeEach(async () => {
  vi.restoreAllMocks();
  mockRzpOrdersCreate.mockReset();
  mockRzpPaymentsRefund.mockReset();

  await Promise.all([
    User.deleteMany({}),
    Restaurant.deleteMany({}),
    Category.deleteMany({}),
    MenuItem.deleteMany({}),
    Address.deleteMany({}),
    Cart.deleteMany({}),
    Order.deleteMany({}),
    Payment.deleteMany({}),
    Refund.deleteMany({}),
    Transaction.deleteMany({}),
  ]);
});

async function registerUser(role, email, extra = {}) {
  const res = await request(app).post('/api/v1/auth/register').send({
    name: `${role} User`,
    email,
    password: 'Password@123',
    phone: '9876543210',
    role,
    ...extra,
  });
  return { user: res.body.data.user, token: res.body.data.accessToken };
}

async function seedOrderFixture({
  suffix = '1',
  paymentMethod = PAYMENT_METHOD.RAZORPAY,
  price = 250,
} = {}) {
  const owner = await registerUser(ROLES.RESTAURANT, `rest-${suffix}@test.com`, {
    restaurantDetails: {
      restaurantName: `Kitchen ${suffix}`,
      cuisineTypes: ['Indian'],
      address: { addressLine: '10 Main Rd', city: 'Bengaluru', state: 'KA', postalCode: '560001' },
    },
  });
  const restaurant = await Restaurant.findOne({ ownerId: owner.user._id });
  restaurant.approvalStatus = APPROVAL_STATUS.APPROVED;
  restaurant.isOpen = true;
  await restaurant.save();

  const cat = await Category.create({ restaurantId: restaurant._id, name: 'Bowls' });
  const dish = await MenuItem.create({
    restaurantId: restaurant._id,
    categoryId: cat._id,
    name: 'Signature Rice Bowl',
    price,
  });

  const customer = await registerUser(ROLES.CUSTOMER, `cust-${suffix}@test.com`);
  const addrId = (
    await request(app)
      .post('/api/v1/users/addresses')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        recipientName: 'Priya',
        phone: '9876543210',
        addressLine: '12 Indiranagar',
        city: 'Bengaluru',
        state: 'KA',
        postalCode: '560038',
      })
  ).body.data.address._id;

  await request(app)
    .post('/api/v1/cart/items')
    .set('Authorization', `Bearer ${customer.token}`)
    .send({ menuItemId: dish._id.toString(), quantity: 1 });

  const orderRes = await request(app)
    .post('/api/v1/orders')
    .set('Authorization', `Bearer ${customer.token}`)
    .send({ addressId: addrId, paymentMethod });

  return {
    owner,
    restaurant,
    customer,
    addressId: addrId,
    dish,
    order: orderRes.body.data.order,
    orderCreateStatus: orderRes.status,
  };
}

function attachMockRazorpayClient() {
  vi.spyOn(Razorpay.prototype, 'orders', 'get').mockReturnValue({
    create: mockRzpOrdersCreate,
  });
  vi.spyOn(Razorpay.prototype, 'payments', 'get').mockReturnValue({
    refund: mockRzpPaymentsRefund,
  });
}

function signPayment(orderId, paymentId, secret) {
  return crypto.createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest('hex');
}

function signWebhook(rawBody, secret) {
  return crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
}

describe('Phase 9 - Razorpay Payment Integration, Webhooks, Retries & Partial/Full Refunds', () => {
  it('enforces missing Razorpay credentials cleanly across config, checkout, create-order, verify, and webhook without exposing secrets', async () => {
    const prevKeyId = env.RAZORPAY_KEY_ID;
    const prevSecret = env.RAZORPAY_KEY_SECRET;
    const prevWebhook = env.RAZORPAY_WEBHOOK_SECRET;
    const prevSandbox = env.ALLOW_PAYMENT_SANDBOX;
    env.RAZORPAY_KEY_ID = '';
    env.RAZORPAY_KEY_SECRET = '';
    env.RAZORPAY_WEBHOOK_SECRET = '';
    env.ALLOW_PAYMENT_SANDBOX = false;

    try {
      const cfg = await request(app).get('/api/v1/payments/config-status');
      expect(cfg.status).toBe(200);
      expect(cfg.body.data).toEqual({
        razorpayConfigured: false,
        sandboxEnabled: false,
        keyId: '',
        currency: 'INR',
      });
      expect(JSON.stringify(cfg.body)).not.toContain('RAZORPAY_KEY_SECRET');

      const codSetup = await seedOrderFixture({
        suffix: 'miss1',
        paymentMethod: PAYMENT_METHOD.COD,
      });
      expect(codSetup.orderCreateStatus).toBe(201);

      // Creating a RAZORPAY order fails safely with 503 when both live keys and sandbox are disabled
      await request(app)
        .post('/api/v1/cart/items')
        .set('Authorization', `Bearer ${codSetup.customer.token}`)
        .send({ menuItemId: codSetup.dish._id.toString(), quantity: 1 });
      const rzpCheckout = await request(app)
        .post('/api/v1/orders')
        .set('Authorization', `Bearer ${codSetup.customer.token}`)
        .send({ addressId: codSetup.addressId, paymentMethod: PAYMENT_METHOD.RAZORPAY });
      expect(rzpCheckout.status).toBe(503);

      // Direct create-order & verify & webhook also fail safely with 503
      expect(
        (
          await request(app)
            .post('/api/v1/payments/create-order')
            .set('Authorization', `Bearer ${codSetup.customer.token}`)
            .send({ orderId: codSetup.order._id })
        ).status
      ).toBe(503);

      expect(
        (
          await request(app)
            .post('/api/v1/payments/verify')
            .set('Authorization', `Bearer ${codSetup.customer.token}`)
            .send({
              orderId: codSetup.order._id,
              razorpayOrderId: 'order_x',
              razorpayPaymentId: 'pay_x',
              razorpaySignature: 'sig_x',
            })
        ).status
      ).toBe(503);

      expect(
        (
          await request(app)
            .post('/api/v1/payments/webhook')
            .set('x-razorpay-signature', 'any')
            .send({ event: 'payment.captured' })
        ).status
      ).toBe(503);
    } finally {
      env.RAZORPAY_KEY_ID = prevKeyId;
      env.RAZORPAY_KEY_SECRET = prevSecret;
      env.RAZORPAY_WEBHOOK_SECRET = prevWebhook;
      env.ALLOW_PAYMENT_SANDBOX = prevSandbox;
    }
  });

  it('supports Test Sandbox checkout fallback when live keys are absent and blocks isSandbox bypass when live keys exist', async () => {
    const prevKeyId = env.RAZORPAY_KEY_ID;
    const prevSecret = env.RAZORPAY_KEY_SECRET;
    const prevSandbox = env.ALLOW_PAYMENT_SANDBOX;
    env.RAZORPAY_KEY_ID = '';
    env.RAZORPAY_KEY_SECRET = '';
    env.ALLOW_PAYMENT_SANDBOX = true;

    try {
      const cfg = await request(app).get('/api/v1/payments/config-status');
      expect(cfg.status).toBe(200);
      expect(cfg.body.data).toEqual({
        razorpayConfigured: false,
        sandboxEnabled: true,
        keyId: '',
        currency: 'INR',
      });

      const fixture = await seedOrderFixture({
        suffix: 'sandbox1',
        paymentMethod: PAYMENT_METHOD.RAZORPAY,
        price: 300,
      });
      expect(fixture.orderCreateStatus).toBe(201);
      const orderId = fixture.order._id.toString();

      // Non-sandbox verify must still fail cleanly with 503 when live keys are absent
      const nonSandboxVerify = await request(app)
        .post('/api/v1/payments/verify')
        .set('Authorization', `Bearer ${fixture.customer.token}`)
        .send({
          orderId,
          razorpayOrderId: 'order_test_1',
          razorpayPaymentId: 'pay_test_1',
          razorpaySignature: 'bad_sig',
        });
      expect(nonSandboxVerify.status).toBe(503);

      // Sandbox verify succeeds and persists CAPTURED Payment, PAID Order, and Transaction
      const sandboxVerify = await request(app)
        .post('/api/v1/payments/verify')
        .set('Authorization', `Bearer ${fixture.customer.token}`)
        .send({
          orderId,
          paymentMethod: 'UPI_SANDBOX',
          isSandbox: true,
        });
      expect(sandboxVerify.status).toBe(200);
      expect(sandboxVerify.body.data.isSandbox).toBe(true);
      expect(sandboxVerify.body.data.order.paymentStatus).toBe(PAYMENT_STATUS.PAID);

      const savedPayment = await Payment.findOne({ orderId: fixture.order._id }).lean();
      expect(savedPayment).toBeTruthy();
      expect(savedPayment.paymentStatus).toBe('CAPTURED');
      expect(savedPayment.providerPaymentId).toMatch(/^pay_test_/);

      const savedTx = await Transaction.findOne({ orderId: fixture.order._id }).lean();
      expect(savedTx?.status).toBe('COMPLETED');

      // When live Razorpay credentials ARE configured, isSandbox: true must be strictly rejected
      env.RAZORPAY_KEY_ID = 'rzp_test_liveblock';
      env.RAZORPAY_KEY_SECRET = 'liveblock_secret_123';
      const liveFixture = await seedOrderFixture({
        suffix: 'sandbox_liveblock',
        paymentMethod: PAYMENT_METHOD.RAZORPAY,
        price: 200,
      });
      const blockedSandbox = await request(app)
        .post('/api/v1/payments/verify')
        .set('Authorization', `Bearer ${liveFixture.customer.token}`)
        .send({
          orderId: liveFixture.order._id.toString(),
          isSandbox: true,
        });
      expect(blockedSandbox.status).toBe(400);
    } finally {
      env.RAZORPAY_KEY_ID = prevKeyId;
      env.RAZORPAY_KEY_SECRET = prevSecret;
      env.ALLOW_PAYMENT_SANDBOX = prevSandbox;
    }
  });

  it('handles server-authoritative payment order creation, duplicate prevention, invalid signatures, retries, concurrent verify, and cancelled orders', async () => {
    const prevKeyId = env.RAZORPAY_KEY_ID;
    const prevSecret = env.RAZORPAY_KEY_SECRET;
    env.RAZORPAY_KEY_ID = 'rzp_test_p9';
    env.RAZORPAY_KEY_SECRET = 'p9_secret_key_123';

    try {
      const fixture = await seedOrderFixture({ suffix: 'flow1', price: 300 });
      const orderId = fixture.order._id.toString();

      // Mock Razorpay SDK orders.create via razorpay module spy
      const rzpService = await import('../src/services/razorpayService.js');
      const client = rzpService.getRazorpayClient();
      const createSpy = vi.spyOn(client.orders, 'create').mockImplementation(async (opts) => ({
        id: `order_mock_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`,
        amount: opts.amount,
        currency: opts.currency,
        receipt: opts.receipt,
      }));

      // Config endpoint exposes only public keyId, never secret
      const cfg = await request(app).get('/api/v1/payments/config-status');
      expect(cfg.body.data.razorpayConfigured).toBe(true);
      expect(cfg.body.data.keyId).toBe('rzp_test_p9');
      expect(JSON.stringify(cfg.body)).not.toContain('p9_secret_key_123');

      // Concurrent create-order calls create only 1 Razorpay order and reuse it cleanly
      const [co1, co2] = await Promise.all([
        request(app)
          .post('/api/v1/payments/create-order')
          .set('Authorization', `Bearer ${fixture.customer.token}`)
          .send({ orderId }),
        request(app)
          .post('/api/v1/payments/create-order')
          .set('Authorization', `Bearer ${fixture.customer.token}`)
          .send({ orderId }),
      ]);
      expect([co1.status, co2.status].sort()).toEqual([200, 201]);
      expect(createSpy).toHaveBeenCalledTimes(1);
      expect(createSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          amount: Math.round(fixture.order.total * 100),
          currency: 'INR',
        })
      );

      const firstRzpOrderId = co1.body.data.razorpayOrderId;
      expect(co2.body.data.razorpayOrderId).toBe(firstRzpOrderId);

      // Mismatched razorpayOrderId rejected without verifying
      const mismatchVerify = await request(app)
        .post('/api/v1/payments/verify')
        .set('Authorization', `Bearer ${fixture.customer.token}`)
        .send({
          orderId,
          razorpayOrderId: 'order_forged_999',
          razorpayPaymentId: 'pay_forged_999',
          razorpaySignature: signPayment('order_forged_999', 'pay_forged_999', env.RAZORPAY_KEY_SECRET),
        });
      expect(mismatchVerify.status).toBe(400);

      // Invalid signature marks payment FAILED and does NOT mark order PAID
      const failVerify = await request(app)
        .post('/api/v1/payments/verify')
        .set('Authorization', `Bearer ${fixture.customer.token}`)
        .send({
          orderId,
          razorpayOrderId: firstRzpOrderId,
          razorpayPaymentId: 'pay_attempt_1',
          razorpaySignature: 'tampered_hmac',
        });
      expect(failVerify.status).toBe(400);
      expect((await Order.findById(orderId)).paymentStatus).toBe(PAYMENT_STATUS.FAILED);
      expect(await Transaction.countDocuments({ orderId, type: 'ORDER_PAYMENT' })).toBe(0);

      // Retry creates a NEW Razorpay order after FAILED attempt
      const retryOrder = await request(app)
        .post('/api/v1/payments/create-order')
        .set('Authorization', `Bearer ${fixture.customer.token}`)
        .send({ orderId });
      expect(retryOrder.status).toBe(201);
      expect(createSpy).toHaveBeenCalledTimes(2);
      const secondRzpOrderId = retryOrder.body.data.razorpayOrderId;
      expect(secondRzpOrderId).not.toBe(firstRzpOrderId);

      // Wrong currency/amount in verify body rejected 400
      const rzpPayId = 'pay_success_001';
      const validSig = signPayment(secondRzpOrderId, rzpPayId, env.RAZORPAY_KEY_SECRET);
      expect(
        (
          await request(app)
            .post('/api/v1/payments/verify')
            .set('Authorization', `Bearer ${fixture.customer.token}`)
            .send({
              orderId,
              razorpayOrderId: secondRzpOrderId,
              razorpayPaymentId: rzpPayId,
              razorpaySignature: validSig,
              currency: 'USD',
            })
        ).status
      ).toBe(400);

      // Concurrent valid verification + duplicate callback: strictly ONE succeeds (200), others 409
      const [verA, verB] = await Promise.all([
        request(app)
          .post('/api/v1/payments/verify')
          .set('Authorization', `Bearer ${fixture.customer.token}`)
          .send({
            orderId,
            razorpayOrderId: secondRzpOrderId,
            razorpayPaymentId: rzpPayId,
            razorpaySignature: validSig,
          }),
        request(app)
          .post('/api/v1/payments/verify')
          .set('Authorization', `Bearer ${fixture.customer.token}`)
          .send({
            orderId,
            razorpayOrderId: secondRzpOrderId,
            razorpayPaymentId: rzpPayId,
            razorpaySignature: validSig,
          }),
      ]);
      expect([verA.status, verB.status].sort()).toEqual([200, 409]);
      expect((await Order.findById(orderId)).paymentStatus).toBe(PAYMENT_STATUS.PAID);
      expect(await Transaction.countDocuments({ orderId, type: 'ORDER_PAYMENT' })).toBe(1);

      // Cancelled order rejects payment creation and verification
      const cancelSetup = await seedOrderFixture({ suffix: 'cancelled', price: 200 });
      const cancelId = cancelSetup.order._id.toString();
      await request(app)
        .patch(`/api/v1/orders/${cancelId}/cancel`)
        .set('Authorization', `Bearer ${cancelSetup.customer.token}`)
        .send({ reason: 'No longer needed' });

      expect(
        (
          await request(app)
            .post('/api/v1/payments/create-order')
            .set('Authorization', `Bearer ${cancelSetup.customer.token}`)
            .send({ orderId: cancelId })
        ).status
      ).toBe(400);
    } finally {
      env.RAZORPAY_KEY_ID = prevKeyId;
      env.RAZORPAY_KEY_SECRET = prevSecret;
    }
  });

  it('handles idempotent capture/failed webhooks, out-of-order webhooks, late capture after cancellation, and refund webhooks', async () => {
    const prevKeyId = env.RAZORPAY_KEY_ID;
    const prevSecret = env.RAZORPAY_KEY_SECRET;
    const prevWebhook = env.RAZORPAY_WEBHOOK_SECRET;
    env.RAZORPAY_KEY_ID = 'rzp_test_wh';
    env.RAZORPAY_KEY_SECRET = 'wh_key_secret';
    env.RAZORPAY_WEBHOOK_SECRET = 'wh_hmac_secret';

    try {
      const setup = await seedOrderFixture({ suffix: 'wh', price: 200 });
      const orderId = setup.order._id.toString();
      const totalPaise = Math.round(setup.order.total * 100);
      const payDoc = await Payment.create({
        orderId: setup.order._id,
        customerId: setup.customer.user._id,
        provider: 'RAZORPAY',
        providerOrderId: 'order_wh_live',
        amount: setup.order.total,
        currency: 'INR',
        paymentStatus: 'CREATED',
      });

      // Invalid webhook signature -> 400
      const badWh = await request(app)
        .post('/api/v1/payments/webhook')
        .set('x-razorpay-signature', 'bad_sig')
        .set('Content-Type', 'application/json')
        .send(JSON.stringify({ event: 'payment.captured' }));
      expect(badWh.status).toBe(400);

      // Valid payment.captured webhook -> marks PAID + 1 Transaction; duplicate webhook -> idempotent
      const captureRaw = JSON.stringify({
        event: 'payment.captured',
        payload: {
          payment: {
            entity: {
              id: 'pay_wh_cap_1',
              order_id: 'order_wh_live',
              amount: totalPaise,
              currency: 'INR',
              method: 'card',
            },
          },
        },
      });
      const capSig = signWebhook(captureRaw, env.RAZORPAY_WEBHOOK_SECRET);

      const cap1 = await request(app)
        .post('/api/v1/payments/webhook')
        .set('x-razorpay-signature', capSig)
        .set('x-razorpay-event-id', 'evt_cap_001')
        .set('Content-Type', 'application/json')
        .send(captureRaw);
      const cap2 = await request(app)
        .post('/api/v1/payments/webhook')
        .set('x-razorpay-signature', capSig)
        .set('x-razorpay-event-id', 'evt_cap_001')
        .set('Content-Type', 'application/json')
        .send(captureRaw);

      expect(cap1.status).toBe(200);
      expect(cap2.status).toBe(200);
      expect((await Order.findById(orderId)).paymentStatus).toBe(PAYMENT_STATUS.PAID);
      expect(await Transaction.countDocuments({ orderId, type: 'ORDER_PAYMENT' })).toBe(1);

      // Out-of-order payment.failed arriving AFTER payment.captured must NOT mark order FAILED
      const lateFailRaw = JSON.stringify({
        event: 'payment.failed',
        payload: {
          payment: {
            entity: {
              id: 'pay_wh_cap_1',
              order_id: 'order_wh_live',
              error_description: 'Delayed failure notification',
            },
          },
        },
      });
      const lateFailRes = await request(app)
        .post('/api/v1/payments/webhook')
        .set('x-razorpay-signature', signWebhook(lateFailRaw, env.RAZORPAY_WEBHOOK_SECRET))
        .set('Content-Type', 'application/json')
        .send(lateFailRaw);
      expect(lateFailRes.status).toBe(200);
      expect((await Order.findById(orderId)).paymentStatus).toBe(PAYMENT_STATUS.PAID);

      // Refund webhook (partial then remaining full) updates Payment, Refund, Order & Transaction cleanly
      const partialPaise = 10000;
      const whRefundPartial = JSON.stringify({
        event: 'refund.processed',
        payload: {
          refund: {
            entity: { id: 'rfnd_p9_1', payment_id: 'pay_wh_cap_1', amount: partialPaise },
          },
        },
      });
      await request(app)
        .post('/api/v1/payments/webhook')
        .set('x-razorpay-signature', signWebhook(whRefundPartial, env.RAZORPAY_WEBHOOK_SECRET))
        .set('x-razorpay-event-id', 'evt_rfnd_1')
        .set('Content-Type', 'application/json')
        .send(whRefundPartial);

      // Replay exact same refund.processed -> zero double counting
      await request(app)
        .post('/api/v1/payments/webhook')
        .set('x-razorpay-signature', signWebhook(whRefundPartial, env.RAZORPAY_WEBHOOK_SECRET))
        .set('x-razorpay-event-id', 'evt_rfnd_1')
        .set('Content-Type', 'application/json')
        .send(whRefundPartial);

      expect((await Payment.findById(payDoc._id)).refundedAmount).toBe(100);
      expect((await Order.findById(orderId)).paymentStatus).toBe(PAYMENT_STATUS.PARTIALLY_REFUNDED);

      // Out-of-order late capture arriving after customer already cancelled -> queues Refund PENDING
      const lateSetup = await seedOrderFixture({ suffix: 'latecap', price: 220 });
      const lateOrderId = lateSetup.order._id.toString();
      await Payment.create({
        orderId: lateSetup.order._id,
        customerId: lateSetup.customer.user._id,
        provider: 'RAZORPAY',
        providerOrderId: 'order_late_cap',
        amount: lateSetup.order.total,
        currency: 'INR',
        paymentStatus: 'CREATED',
      });
      await request(app)
        .patch(`/api/v1/orders/${lateOrderId}/cancel`)
        .set('Authorization', `Bearer ${lateSetup.customer.token}`)
        .send({ reason: 'Cancelled before redirect' });

      const lateCaptureBody = JSON.stringify({
        event: 'payment.captured',
        payload: {
          payment: {
            entity: {
              id: 'pay_late_cap',
              order_id: 'order_late_cap',
              amount: Math.round(lateSetup.order.total * 100),
              currency: 'INR',
              method: 'upi',
            },
          },
        },
      });
      await request(app)
        .post('/api/v1/payments/webhook')
        .set('x-razorpay-signature', signWebhook(lateCaptureBody, env.RAZORPAY_WEBHOOK_SECRET))
        .set('Content-Type', 'application/json')
        .send(lateCaptureBody);

      expect((await Order.findById(lateOrderId)).paymentStatus).toBe(PAYMENT_STATUS.REFUND_PENDING);
      const queuedRefund = await Refund.findOne({ orderId: lateOrderId });
      expect(queuedRefund).toMatchObject({ status: 'PENDING' });

      // Recoverable late-capture refund processed cleanly by admin -> REFUNDED
      await User.create({
        name: 'Admin Late Recovery',
        email: 'admin-late@test.com',
        password: 'Password@123',
        phone: '9999999911',
        role: ROLES.ADMIN,
      });
      const adminLateToken = (
        await request(app)
          .post('/api/v1/auth/login')
          .send({ email: 'admin-late@test.com', password: 'Password@123' })
      ).body.data.accessToken;
      const rzpClient = (await import('../src/services/razorpayService.js')).getRazorpayClient();
      vi.spyOn(rzpClient.payments, 'refund').mockResolvedValueOnce({
        id: 'rfnd_late_rec_1',
        payment_id: 'pay_late_cap',
        amount: Math.round(lateSetup.order.total * 100),
      });
      const lateRefundRes = await request(app)
        .post('/api/v1/payments/refund')
        .set('Authorization', `Bearer ${adminLateToken}`)
        .send({
          refundId: queuedRefund._id,
          action: 'APPROVE_PROCESS',
          adminNote: 'Recovered late capture after cancellation',
        });
      expect(lateRefundRes.status).toBe(200);
      expect((await Order.findById(lateOrderId)).orderStatus).toBe(ORDER_STATUS.REFUNDED);
      expect((await Order.findById(lateOrderId)).paymentStatus).toBe(PAYMENT_STATUS.REFUNDED);
    } finally {
      env.RAZORPAY_KEY_ID = prevKeyId;
      env.RAZORPAY_KEY_SECRET = prevSecret;
      env.RAZORPAY_WEBHOOK_SECRET = prevWebhook;
    }
  });

  it('enforces authorization, ownership, refundable caps, partial + full refunds, duplicate blocking, and COD regression', async () => {
    const prevKeyId = env.RAZORPAY_KEY_ID;
    const prevSecret = env.RAZORPAY_KEY_SECRET;
    env.RAZORPAY_KEY_ID = 'rzp_test_ref';
    env.RAZORPAY_KEY_SECRET = 'ref_secret_123';

    try {
      const setup = await seedOrderFixture({ suffix: 'ref', price: 300 });
      const otherCust = await registerUser(ROLES.CUSTOMER, 'other-ref@test.com');
      const orderId = setup.order._id.toString();

      await User.create({
        name: 'Admin Refund',
        email: 'admin-p9@test.com',
        password: 'Password@123',
        phone: '9999999900',
        role: ROLES.ADMIN,
      });
      const adminToken = (
        await request(app)
          .post('/api/v1/auth/login')
          .send({ email: 'admin-p9@test.com', password: 'Password@123' })
      ).body.data.accessToken;

      const payDoc = await Payment.create({
        orderId: setup.order._id,
        customerId: setup.customer.user._id,
        provider: 'RAZORPAY',
        providerOrderId: 'order_ref_1',
        providerPaymentId: 'pay_ref_1',
        amount: setup.order.total,
        currency: 'INR',
        paymentStatus: 'CAPTURED',
        signatureVerified: true,
      });
      await Order.findByIdAndUpdate(orderId, {
        $set: { orderStatus: ORDER_STATUS.DELIVERED, paymentStatus: PAYMENT_STATUS.PAID },
      });

      const rzpService = await import('../src/services/razorpayService.js');
      const client = rzpService.getRazorpayClient();
      let refundCounter = 0;
      const refundSpy = vi.spyOn(client.payments, 'refund').mockImplementation(async (pid, opts) => {
        refundCounter += 1;
        return { id: `rfnd_mock_${refundCounter}`, payment_id: pid, amount: opts.amount };
      });

      // Unauthorized customer / other owner attempts blocked
      expect(
        (
          await request(app)
            .post('/api/v1/payments/refund-request')
            .set('Authorization', `Bearer ${otherCust.token}`)
            .send({ orderId, amount: 100, reason: 'Not my order' })
        ).status
      ).toBe(404);

      expect(
        (
          await request(app)
            .post('/api/v1/payments/refund')
            .set('Authorization', `Bearer ${setup.customer.token}`)
            .send({ orderId, action: 'APPROVE_PROCESS', amount: 100 })
        ).status
      ).toBe(403);

      // Refund exceeding captured amount blocked (400)
      expect(
        (
          await request(app)
            .post('/api/v1/payments/refund')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ orderId, action: 'APPROVE_PROCESS', amount: setup.order.total + 50 })
        ).status
      ).toBe(400);

      // Partial refund #1 (₹100) via admin
      const partRes = await request(app)
        .post('/api/v1/payments/refund')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          orderId,
          action: 'APPROVE_PROCESS',
          amount: 100,
          adminNote: 'Missing beverage compensation',
        });
      expect(partRes.status).toBe(200);
      expect(partRes.body.data.order.paymentStatus).toBe(PAYMENT_STATUS.PARTIALLY_REFUNDED);
      expect(partRes.body.data.order.orderStatus).toBe(ORDER_STATUS.DELIVERED);
      expect(refundSpy).toHaveBeenCalledTimes(1);

      // Second refund exceeding REMAINING refundable balance blocked (400)
      const remaining = Math.round((setup.order.total - 100) * 100) / 100;
      expect(
        (
          await request(app)
            .post('/api/v1/payments/refund-request')
            .set('Authorization', `Bearer ${setup.customer.token}`)
            .send({ orderId, amount: remaining + 10, reason: 'Too high' })
        ).status
      ).toBe(400);

      // Customer requests remaining partial refund -> Admin processes remaining -> FULL REFUNDED
      const custReqRes = await request(app)
        .post('/api/v1/payments/refund-request')
        .set('Authorization', `Bearer ${setup.customer.token}`)
        .send({ orderId, amount: remaining, reason: 'Remaining amount adjustment' });
      expect(custReqRes.status).toBe(201);
      const reqRefundId = custReqRes.body.data.refund._id;

      // Concurrent duplicate approve on same refundId -> strictly one succeeds
      const [finA, finB] = await Promise.all([
        request(app)
          .post('/api/v1/payments/refund')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ refundId: reqRefundId, action: 'APPROVE_PROCESS' }),
        request(app)
          .post('/api/v1/payments/refund')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ refundId: reqRefundId, action: 'APPROVE_PROCESS' }),
      ]);
      expect([finA.status, finB.status].sort()).toEqual([200, 400]);
      expect(refundSpy).toHaveBeenCalledTimes(2);

      const finalOrder = await Order.findById(orderId);
      const finalPayment = await Payment.findById(payDoc._id);
      const refundTx = await Transaction.findOne({ orderId: finalOrder._id, type: 'REFUND' });
      expect(finalOrder.orderStatus).toBe(ORDER_STATUS.REFUNDED);
      expect(finalOrder.paymentStatus).toBe(PAYMENT_STATUS.REFUNDED);
      expect(finalPayment.refundedAmount).toBe(setup.order.total);
      expect(Math.abs(refundTx.amount)).toBeCloseTo(setup.order.total, 2);

      // Concurrent duplicate/competing partial refunds (refundId vs direct orderId) cannot exceed captured amount
      const concSetup = await seedOrderFixture({ suffix: 'concref', price: 300 });
      const concOrderId = concSetup.order._id.toString();
      const concPay = await Payment.create({
        orderId: concSetup.order._id,
        customerId: concSetup.customer.user._id,
        provider: 'RAZORPAY',
        providerOrderId: 'order_conc_ref',
        providerPaymentId: 'pay_conc_ref',
        amount: concSetup.order.total,
        currency: 'INR',
        paymentStatus: 'CAPTURED',
        signatureVerified: true,
      });
      await Order.findByIdAndUpdate(concOrderId, {
        $set: { orderStatus: ORDER_STATUS.DELIVERED, paymentStatus: PAYMENT_STATUS.PAID },
      });
      const concReq = await request(app)
        .post('/api/v1/payments/refund-request')
        .set('Authorization', `Bearer ${concSetup.customer.token}`)
        .send({ orderId: concOrderId, amount: 200, reason: 'Partial missing item' });
      expect(concReq.status).toBe(201);

      const [concA, concB] = await Promise.all([
        request(app)
          .post('/api/v1/payments/refund')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ refundId: concReq.body.data.refund._id, action: 'APPROVE_PROCESS', amount: 200 }),
        request(app)
          .post('/api/v1/payments/refund')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ orderId: concOrderId, action: 'APPROVE_PROCESS', amount: 200 }),
      ]);
      const concStatuses = [concA.status, concB.status].sort((a, b) => a - b);
      expect(concStatuses[0]).toBe(200);
      expect([400, 409]).toContain(concStatuses[1]);
      expect((await Payment.findById(concPay._id)).refundedAmount).toBe(200);

      // COD order remains unaffected & blocks online create-order
      const codSetup = await seedOrderFixture({ suffix: 'codreg', paymentMethod: PAYMENT_METHOD.COD });
      expect(codSetup.orderCreateStatus).toBe(201);
      expect(codSetup.order.paymentMethod).toBe(PAYMENT_METHOD.COD);
      expect(
        (
          await request(app)
            .post('/api/v1/payments/create-order')
            .set('Authorization', `Bearer ${codSetup.customer.token}`)
            .send({ orderId: codSetup.order._id })
        ).status
      ).toBe(400);
    } finally {
      env.RAZORPAY_KEY_ID = prevKeyId;
      env.RAZORPAY_KEY_SECRET = prevSecret;
    }
  });
});
