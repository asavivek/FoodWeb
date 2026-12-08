import crypto from 'crypto';
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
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
import { DeliveryAssignment } from '../src/models/DeliveryAssignment.js';
import { Notification } from '../src/models/Notification.js';
import { APPROVAL_STATUS } from '../src/utils/constants.js';

let mongod;
let app;

beforeAll(async () => {
  process.env.NODE_ENV = 'test';
  env.RAZORPAY_KEY_ID = 'rzp_test_12345';
  env.RAZORPAY_KEY_SECRET = 'test_rzp_secret_12345';
  env.RAZORPAY_WEBHOOK_SECRET = 'test_rzp_webhook_12345';
  mongod = await MongoMemoryServer.create();
  await connectDB(mongod.getUri());
  app = createApp();
}, 60000);

afterAll(async () => {
  await disconnectDB();
  if (mongod) await mongod.stop();
});

beforeEach(async () => {
  await Promise.all([
    User.deleteMany({}),
    Restaurant.deleteMany({}),
    Category.deleteMany({}),
    MenuItem.deleteMany({}),
    Address.deleteMany({}),
    Cart.deleteMany({}),
    Order.deleteMany({}),
    Payment.deleteMany({}),
    DeliveryAssignment.deleteMany({}),
    Notification.deleteMany({}),
  ]);
});

describe('Phase 3: Order Lifecycle, Payments & Delivery Workflow', () => {
  async function setupScenario() {
    const restReg = await request(app).post('/api/v1/auth/register').send({
      name: 'Owner',
      email: 'rest@foodweb.app',
      phone: '9800000001',
      password: 'Password@123',
      role: 'RESTAURANT',
      restaurantDetails: {
        restaurantName: 'Spice Villa',
        cuisineTypes: ['Indian'],
        address: { addressLine: '10 Church St', city: 'Bengaluru', state: 'KA', postalCode: '560001' },
      },
    });
    const restaurantId = restReg.body.data.restaurant._id;
    await Restaurant.findByIdAndUpdate(restaurantId, { approvalStatus: APPROVAL_STATUS.APPROVED });

    const cat = await Category.create({ restaurantId, name: 'Mains' });
    const item = await MenuItem.create({
      restaurantId,
      categoryId: cat._id,
      name: 'Masala Dosa',
      price: 150,
    });

    const custReg = await request(app).post('/api/v1/auth/register').send({
      name: 'Customer',
      email: 'cust@foodweb.app',
      phone: '9800000002',
      password: 'Password@123',
      role: 'CUSTOMER',
    });

    const addrRes = await request(app)
      .post('/api/v1/users/addresses')
      .set('Authorization', `Bearer ${custReg.body.data.accessToken}`)
      .send({
        label: 'Home',
        recipientName: 'Customer',
        phone: '9800000002',
        addressLine: '42 Indiranagar',
        city: 'Bengaluru',
        state: 'KA',
        postalCode: '560038',
      });

    const riderReg = await request(app).post('/api/v1/auth/register').send({
      name: 'Rider',
      email: 'rider@foodweb.app',
      phone: '9800000003',
      password: 'Password@123',
      role: 'DELIVERY',
    });
    await User.findByIdAndUpdate(riderReg.body.data.user._id, {
      'deliveryProfile.approvalStatus': APPROVAL_STATUS.APPROVED,
    });

    await request(app)
      .post('/api/v1/cart/items')
      .set('Authorization', `Bearer ${custReg.body.data.accessToken}`)
      .send({ menuItemId: item._id, quantity: 2 });

    return {
      restToken: restReg.body.data.accessToken,
      custToken: custReg.body.data.accessToken,
      riderToken: riderReg.body.data.accessToken,
      addressId: addrRes.body.data.address._id,
      restaurantId,
      itemId: item._id,
    };
  }

  it('executes complete COD order lifecycle from placement to delivery', async () => {
    const { restToken, custToken, riderToken, addressId } = await setupScenario();

    // 1. Place order
    const orderRes = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${custToken}`)
      .send({ addressId, paymentMethod: 'COD' });
    expect(orderRes.status).toBe(201);
    const orderId = orderRes.body.data.order._id;
    expect(orderRes.body.data.order.orderStatus).toBe('ORDER_PLACED');

    // 2. Restaurant cannot skip straight to DELIVERED
    const invalidRest = await request(app)
      .patch(`/api/v1/restaurant/orders/${orderId}/status`)
      .set('Authorization', `Bearer ${restToken}`)
      .send({ status: 'DELIVERED' });
    expect(invalidRest.status).toBe(400);

    // 3. Restaurant accepts -> preparing -> ready for pickup
    const acc = await request(app)
      .patch(`/api/v1/restaurant/orders/${orderId}/accept`)
      .set('Authorization', `Bearer ${restToken}`);
    expect(acc.status).toBe(200);
    expect(acc.body.data.order.orderStatus).toBe('RESTAURANT_ACCEPTED');

    const prep = await request(app)
      .patch(`/api/v1/restaurant/orders/${orderId}/status`)
      .set('Authorization', `Bearer ${restToken}`)
      .send({ status: 'PREPARING' });
    expect(prep.status).toBe(200);

    const ready = await request(app)
      .patch(`/api/v1/restaurant/orders/${orderId}/status`)
      .set('Authorization', `Bearer ${restToken}`)
      .send({ status: 'READY_FOR_PICKUP' });
    expect(ready.status).toBe(200);

    // 4. Rider sees open assignment and accepts
    const listAssign = await request(app)
      .get('/api/v1/delivery/assignments')
      .set('Authorization', `Bearer ${riderToken}`);
    expect(listAssign.status).toBe(200);
    expect(listAssign.body.data.openAssignments.length).toBe(1);
    const assignmentId = listAssign.body.data.openAssignments[0]._id;

    const acceptAssign = await request(app)
      .post(`/api/v1/delivery/assignments/${assignmentId}/accept`)
      .set('Authorization', `Bearer ${riderToken}`);
    expect(acceptAssign.status).toBe(200);

    // 5. Rider updates: PICKED_UP -> OUT_FOR_DELIVERY -> DELIVERED
    for (const status of ['PICKED_UP', 'OUT_FOR_DELIVERY', 'DELIVERED']) {
      const stepRes = await request(app)
        .patch(`/api/v1/delivery/orders/${orderId}/status`)
        .set('Authorization', `Bearer ${riderToken}`)
        .send({ status });
      expect(stepRes.status).toBe(200);
      expect(stepRes.body.data.order.orderStatus).toBe(status);
    }

    const finalOrder = await Order.findById(orderId);
    expect(finalOrder.paymentStatus).toBe('PAID');

    // 6. Rider earnings reflect the completed delivery
    const earningsRes = await request(app)
      .get('/api/v1/delivery/earnings')
      .set('Authorization', `Bearer ${riderToken}`);
    expect(earningsRes.status).toBe(200);
    expect(earningsRes.body.data.summary.totalDeliveries).toBe(1);
    expect(earningsRes.body.data.summary.totalEarnings).toBe(40);
  });

  it('prevents restaurant from accepting an already cancelled order', async () => {
    const { restToken, custToken, addressId } = await setupScenario();

    const orderRes = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${custToken}`)
      .send({ addressId, paymentMethod: 'COD' });
    const orderId = orderRes.body.data.order._id;

    const cancelRes = await request(app)
      .patch(`/api/v1/orders/${orderId}/cancel`)
      .set('Authorization', `Bearer ${custToken}`)
      .send({ reason: 'Ordered by mistake' });
    expect(cancelRes.status).toBe(200);

    const acceptAfterCancel = await request(app)
      .patch(`/api/v1/restaurant/orders/${orderId}/accept`)
      .set('Authorization', `Bearer ${restToken}`);
    expect(acceptAfterCancel.status).toBe(400);
  });

  it('verifies Razorpay payment signatures, rejects tampering, prevents duplicates, and validates webhooks', async () => {
    const { custToken, addressId } = await setupScenario();

    const orderRes = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${custToken}`)
      .send({ addressId, paymentMethod: 'RAZORPAY' });
    const order = orderRes.body.data.order;

    const rzpOrderId = 'order_test_999';
    const rzpPaymentId = 'pay_test_999';
    await Payment.create({
      orderId: order._id,
      customerId: order.customerId,
      provider: 'RAZORPAY',
      providerOrderId: rzpOrderId,
      amount: order.total,
      paymentStatus: 'CREATED',
    });

    // Tampered signature -> 400
    const badVerify = await request(app)
      .post('/api/v1/payments/verify')
      .set('Authorization', `Bearer ${custToken}`)
      .send({
        orderId: order._id,
        razorpayOrderId: rzpOrderId,
        razorpayPaymentId: rzpPaymentId,
        razorpaySignature: 'tampered_sig',
      });
    expect(badVerify.status).toBe(400);

    // Valid HMAC-SHA256 signature -> 200
    const validSig = crypto
      .createHmac('sha256', env.RAZORPAY_KEY_SECRET)
      .update(`${rzpOrderId}|${rzpPaymentId}`)
      .digest('hex');

    const goodVerify = await request(app)
      .post('/api/v1/payments/verify')
      .set('Authorization', `Bearer ${custToken}`)
      .send({
        orderId: order._id,
        razorpayOrderId: rzpOrderId,
        razorpayPaymentId: rzpPaymentId,
        razorpaySignature: validSig,
      });
    expect(goodVerify.status).toBe(200);
    expect(goodVerify.body.data.order.paymentStatus).toBe('PAID');

    // Duplicate replay -> 409
    const dupVerify = await request(app)
      .post('/api/v1/payments/verify')
      .set('Authorization', `Bearer ${custToken}`)
      .send({
        orderId: order._id,
        razorpayOrderId: rzpOrderId,
        razorpayPaymentId: rzpPaymentId,
        razorpaySignature: validSig,
      });
    expect(dupVerify.status).toBe(409);

    // Webhook verification
    const webhookBody = JSON.stringify({
      event: 'payment.captured',
      payload: { payment: { entity: { id: 'pay_wh_1', order_id: 'order_wh_1', method: 'upi' } } },
    });
    const whSig = crypto
      .createHmac('sha256', env.RAZORPAY_WEBHOOK_SECRET)
      .update(webhookBody)
      .digest('hex');

    const whRes = await request(app)
      .post('/api/v1/payments/webhook')
      .set('x-razorpay-signature', whSig)
      .set('Content-Type', 'application/json')
      .send(webhookBody);
    expect(whRes.status).toBe(200);
  });
});
