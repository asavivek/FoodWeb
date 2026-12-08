import http from 'http';
import crypto from 'crypto';
import request from 'supertest';
import { io as ioClient } from 'socket.io-client';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { connectDB, disconnectDB } from '../src/config/db.js';
import { createApp } from '../src/app.js';
import { initSocketServer, getIO } from '../src/sockets/index.js';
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
import { DeliveryAssignment } from '../src/models/DeliveryAssignment.js';
import { Transaction } from '../src/models/Transaction.js';
import {
  ACCOUNT_STATUS,
  APPROVAL_STATUS,
  ORDER_STATUS,
  PAYMENT_METHOD,
  PAYMENT_STATUS,
  ROLES,
} from '../src/utils/constants.js';

let mongod;
let app;
let httpServer;
let baseUrl;
const activeClients = [];

function trackClient(socket) {
  activeClients.push(socket);
  return socket;
}

function connectSocket(token) {
  return new Promise((resolve, reject) => {
    const client = trackClient(
      ioClient(baseUrl, {
        transports: ['websocket'],
        auth: token ? { token } : undefined,
        reconnection: false,
      })
    );
    client.once('connect', () => resolve(client));
    client.once('connect_error', (err) => reject(err));
  });
}

function waitForEvent(socket, eventName, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(eventName, handler);
      reject(new Error(`Timed out waiting for socket event "${eventName}"`));
    }, timeoutMs);
    const handler = (payload) => {
      clearTimeout(timer);
      resolve(payload);
    };
    socket.once(eventName, handler);
  });
}

function joinOrderRoom(socket, orderId) {
  return new Promise((resolve) => {
    socket.emit('order:join', orderId, (ack) => resolve(ack));
  });
}

beforeAll(async () => {
  process.env.NODE_ENV = 'test';
  mongod = await MongoMemoryServer.create();
  await connectDB(mongod.getUri());
  await Promise.all([
    Order.createIndexes(),
    DeliveryAssignment.createIndexes(),
    Refund.createIndexes(),
    Transaction.createIndexes(),
  ]);

  app = createApp();
  httpServer = http.createServer(app);
  initSocketServer(httpServer);
  await new Promise((resolve) => {
    httpServer.listen(0, '127.0.0.1', () => {
      const addr = httpServer.address();
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
}, 60000);

afterAll(async () => {
  activeClients.forEach((s) => s.disconnect());
  const io = getIO();
  if (io) {
    await new Promise((resolve) => io.close(() => resolve()));
  }
  if (httpServer?.listening) {
    await new Promise((resolve) => httpServer.close(() => resolve()));
  }
  await disconnectDB();
  if (mongod) await mongod.stop();
});

beforeEach(async () => {
  while (activeClients.length > 0) {
    activeClients.pop().disconnect();
  }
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
    DeliveryAssignment.deleteMany({}),
    Transaction.deleteMany({}),
  ]);
});

async function registerRole(role, email, extra = {}) {
  const res = await request(app).post('/api/v1/auth/register').send({
    name: `${role}-${email.split('@')[0]}`,
    email,
    password: 'Password@123',
    phone: '9876543210',
    role,
    ...extra,
  });
  return { user: res.body.data.user, token: res.body.data.accessToken, restaurant: res.body.data.restaurant };
}

async function seedOrderableSetup(suffix = '1', paymentMethod = PAYMENT_METHOD.COD) {
  const restOwner = await registerRole(ROLES.RESTAURANT, `rest-${suffix}@test.com`, {
    restaurantDetails: {
      restaurantName: `Kitchen ${suffix}`,
      cuisineTypes: ['Indian'],
      address: { addressLine: '10 Main St', city: 'Bengaluru', state: 'KA', postalCode: '560001' },
    },
  });
  const restaurant = await Restaurant.findOne({ ownerId: restOwner.user._id });
  restaurant.approvalStatus = APPROVAL_STATUS.APPROVED;
  restaurant.isOpen = true;
  await restaurant.save();

  const cat = await Category.create({ restaurantId: restaurant._id, name: 'Mains' });
  const dish = await MenuItem.create({
    restaurantId: restaurant._id,
    categoryId: cat._id,
    name: 'Signature Biryani',
    price: 250,
  });

  const customer = await registerRole(ROLES.CUSTOMER, `cust-${suffix}@test.com`);
  const addrRes = await request(app)
    .post('/api/v1/users/addresses')
    .set('Authorization', `Bearer ${customer.token}`)
    .send({
      recipientName: 'Customer Name',
      phone: '9876500001',
      addressLine: '22 Residency Rd',
      city: 'Bengaluru',
      state: 'KA',
      postalCode: '560025',
    });

  await request(app)
    .post('/api/v1/cart/items')
    .set('Authorization', `Bearer ${customer.token}`)
    .send({ menuItemId: dish._id.toString(), quantity: 1 });

  const createRes = await request(app)
    .post('/api/v1/orders')
    .set('Authorization', `Bearer ${customer.token}`)
    .send({
      addressId: addrRes.body.data.address._id,
      paymentMethod,
    });

  return {
    restOwner,
    restaurant,
    customer,
    addressId: addrRes.body.data.address._id,
    dish,
    order: createRes.body.data.order,
  };
}

describe('Phase 8 - Order Lifecycle, State Machine, Concurrency & Socket.IO Integration', () => {
  it('enforces full lifecycle transitions, statusHistory, and authenticated Socket.IO isolation across roles', async () => {
    // Reject unauthenticated & suspended socket connections
    await expect(connectSocket(null)).rejects.toThrow();

    const suspendedUser = await User.create({
      name: 'Suspended',
      email: 'susp@test.com',
      password: 'Password@123',
      phone: '9000000001',
      role: ROLES.CUSTOMER,
      accountStatus: ACCOUNT_STATUS.SUSPENDED,
    });
    const { generateAccessToken } = await import('../src/utils/jwt.js');
    const suspToken = generateAccessToken(suspendedUser);
    await expect(connectSocket(suspToken)).rejects.toThrow(/Suspended/);

    // Setup Order A stakeholders + unrelated spectators
    const restOwnerA = await registerRole(ROLES.RESTAURANT, 'ra@test.com', {
      restaurantDetails: {
        restaurantName: 'Kitchen Alpha',
        cuisineTypes: ['Indian'],
        address: { addressLine: '1 Rd', city: 'Bengaluru', state: 'KA', postalCode: '560001' },
      },
    });
    const restaurantA = await Restaurant.findOne({ ownerId: restOwnerA.user._id });
    restaurantA.approvalStatus = APPROVAL_STATUS.APPROVED;
    restaurantA.isOpen = true;
    await restaurantA.save();

    const restOwnerB = await registerRole(ROLES.RESTAURANT, 'rb@test.com', {
      restaurantDetails: {
        restaurantName: 'Kitchen Beta',
        cuisineTypes: ['Italian'],
        address: { addressLine: '2 Rd', city: 'Mumbai', state: 'MH', postalCode: '400001' },
      },
    });

    const catA = await Category.create({ restaurantId: restaurantA._id, name: 'Bowls' });
    const dishA = await MenuItem.create({ restaurantId: restaurantA._id, categoryId: catA._id, name: 'Paneer Bowl', price: 240 });

    const custA = await registerRole(ROLES.CUSTOMER, 'custa@test.com');
    const custB = await registerRole(ROLES.CUSTOMER, 'custb@test.com');

    const addrRes = await request(app)
      .post('/api/v1/users/addresses')
      .set('Authorization', `Bearer ${custA.token}`)
      .send({
        recipientName: 'Asha',
        phone: '9876543210',
        addressLine: '42 Indiranagar',
        city: 'Bengaluru',
        state: 'KA',
        postalCode: '560038',
      });

    await request(app)
      .post('/api/v1/cart/items')
      .set('Authorization', `Bearer ${custA.token}`)
      .send({ menuItemId: dishA._id.toString(), quantity: 1 });

    // Approved rider A & unapproved rider B
    const riderA = await registerRole(ROLES.DELIVERY, 'ridera@test.com');
    await User.findByIdAndUpdate(riderA.user._id, {
      'deliveryProfile.approvalStatus': APPROVAL_STATUS.APPROVED,
      'deliveryProfile.isOnline': true,
    });
    const riderB = await registerRole(ROLES.DELIVERY, 'riderb@test.com'); // stays PENDING_APPROVAL

    await User.create({
      name: 'Admin',
      email: 'admin-s@test.com',
      password: 'Password@123',
      phone: '9999999999',
      role: ROLES.ADMIN,
    });
    const adminLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'admin-s@test.com', password: 'Password@123' });

    const [sockCustA, sockCustB, sockRestA, sockRestB, sockRiderA, sockRiderB, sockAdmin] =
      await Promise.all([
        connectSocket(custA.token),
        connectSocket(custB.token),
        connectSocket(restOwnerA.token),
        connectSocket(restOwnerB.token),
        connectSocket(riderA.token),
        connectSocket(riderB.token),
        connectSocket(adminLogin.body.data.accessToken),
      ]);

    // Track unauthorized leakage on spectators
    const leakedToCustB = [];
    const leakedToRestB = [];
    const leakedToUnapprovedRiderB = [];
    const leakedLocationToAdmin = [];
    ['order:created', 'order:accepted', 'order:status', 'delivery:assigned', 'delivery:location', 'delivery:completed'].forEach((ev) => {
      sockCustB.on(ev, (p) => leakedToCustB.push({ ev, p }));
      sockRestB.on(ev, (p) => leakedToRestB.push({ ev, p }));
      sockRiderB.on(ev, (p) => leakedToUnapprovedRiderB.push({ ev, p }));
    });
    sockAdmin.on('delivery:location', (p) => leakedLocationToAdmin.push(p));

    // 1. Place order -> order:created received by CustA, RestA, Admin
    const custCreatedP = waitForEvent(sockCustA, 'order:created');
    const restCreatedP = waitForEvent(sockRestA, 'order:created');
    const adminCreatedP = waitForEvent(sockAdmin, 'order:created');

    const orderRes = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${custA.token}`)
      .send({ addressId: addrRes.body.data.address._id, paymentMethod: PAYMENT_METHOD.COD });
    expect(orderRes.status).toBe(201);
    const orderId = orderRes.body.data.order._id;

    const [evCustCreated, evRestCreated, evAdminCreated] = await Promise.all([
      custCreatedP,
      restCreatedP,
      adminCreatedP,
    ]);
    expect(evCustCreated.orderStatus).toBe(ORDER_STATUS.ORDER_PLACED);
    expect(evRestCreated.orderId).toBe(orderId);
    expect(evAdminCreated.eventId).toBeTruthy();

    // Room join verification: authorized succeed, cross-user/unassigned fail cleanly
    expect((await joinOrderRoom(sockCustA, orderId)).ok).toBe(true);
    expect((await joinOrderRoom(sockRestA, orderId)).ok).toBe(true);
    expect((await joinOrderRoom(sockCustB, orderId)).ok).toBe(false);
    expect((await joinOrderRoom(sockRestB, orderId)).ok).toBe(false);
    expect((await joinOrderRoom(sockRiderB, orderId)).ok).toBe(false);
    expect((await joinOrderRoom(sockRiderA, orderId)).ok).toBe(false); // Not assigned yet
    expect((await joinOrderRoom(sockCustB, 'not-an-object-id')).ok).toBe(false);

    // 2. Accept -> Preparing -> Ready for Pickup
    const custAcceptP = waitForEvent(sockCustA, 'order:accepted');
    const acceptRes = await request(app)
      .patch(`/api/v1/restaurant/orders/${orderId}/accept`)
      .set('Authorization', `Bearer ${restOwnerA.token}`);
    expect(acceptRes.status).toBe(200);
    expect((await custAcceptP).orderStatus).toBe(ORDER_STATUS.RESTAURANT_ACCEPTED);

    const custPrepP = waitForEvent(sockCustA, 'order:status');
    const prepRes = await request(app)
      .patch(`/api/v1/restaurant/orders/${orderId}/status`)
      .set('Authorization', `Bearer ${restOwnerA.token}`)
      .send({ status: ORDER_STATUS.PREPARING });
    expect(prepRes.status).toBe(200);
    expect((await custPrepP).orderStatus).toBe(ORDER_STATUS.PREPARING);

    const riderOfferP = waitForEvent(sockRiderA, 'delivery:assigned');
    const restReadyP = waitForEvent(sockRestA, 'order:status');
    const readyRes = await request(app)
      .patch(`/api/v1/restaurant/orders/${orderId}/status`)
      .set('Authorization', `Bearer ${restOwnerA.token}`)
      .send({ status: ORDER_STATUS.READY_FOR_PICKUP });
    expect(readyRes.status).toBe(200);
    const [offerPayload, readyPayload] = await Promise.all([riderOfferP, restReadyP]);
    expect(offerPayload.orderId).toBe(orderId);
    expect(readyPayload.orderStatus).toBe(ORDER_STATUS.READY_FOR_PICKUP);

    // 3. Rider A claims assignment -> can now join order room
    const assignment = await DeliveryAssignment.findOne({ orderId });
    const acceptTaskRes = await request(app)
      .post(`/api/v1/delivery/assignments/${assignment._id}/accept`)
      .set('Authorization', `Bearer ${riderA.token}`);
    expect(acceptTaskRes.status).toBe(200);
    expect((await joinOrderRoom(sockRiderA, orderId)).ok).toBe(true);

    // 4. Picked Up -> Out for Delivery -> Live GPS -> Delivered
    expect(
      (
        await request(app)
          .patch(`/api/v1/delivery/orders/${orderId}/status`)
          .set('Authorization', `Bearer ${riderA.token}`)
          .send({ status: ORDER_STATUS.PICKED_UP })
      ).status
    ).toBe(200);

    expect(
      (
        await request(app)
          .patch(`/api/v1/delivery/orders/${orderId}/status`)
          .set('Authorization', `Bearer ${riderA.token}`)
          .send({ status: ORDER_STATUS.OUT_FOR_DELIVERY })
      ).status
    ).toBe(200);

    const locPromise = waitForEvent(sockCustA, 'delivery:location');
    const gpsRes = await request(app)
      .patch('/api/v1/delivery/location')
      .set('Authorization', `Bearer ${riderA.token}`)
      .send({ lat: 12.9716, lng: 77.5946 });
    expect(gpsRes.status).toBe(200);
    const locEv = await locPromise;
    expect(locEv.location.lat).toBe(12.9716);

    const completedCustP = waitForEvent(sockCustA, 'delivery:completed');
    const completedRestP = waitForEvent(sockRestA, 'delivery:completed');
    const deliveredRes = await request(app)
      .patch(`/api/v1/delivery/orders/${orderId}/status`)
      .set('Authorization', `Bearer ${riderA.token}`)
      .send({ status: ORDER_STATUS.DELIVERED });
    expect(deliveredRes.status).toBe(200);
    expect(deliveredRes.body.data.order.paymentStatus).toBe(PAYMENT_STATUS.PAID);
    await Promise.all([completedCustP, completedRestP]);

    // Verify full ordered statusHistory
    const finalOrder = await Order.findById(orderId);
    const recordedStatuses = finalOrder.statusHistory.map((h) => h.status);
    expect(recordedStatuses).toEqual([
      ORDER_STATUS.ORDER_PLACED,
      ORDER_STATUS.RESTAURANT_ACCEPTED,
      ORDER_STATUS.PREPARING,
      ORDER_STATUS.READY_FOR_PICKUP,
      ORDER_STATUS.READY_FOR_PICKUP, // Rider accepted log
      ORDER_STATUS.PICKED_UP,
      ORDER_STATUS.OUT_FOR_DELIVERY,
      ORDER_STATUS.DELIVERED,
    ]);

    // Wait a tick to ensure no delayed spectator leakage
    await new Promise((r) => setTimeout(r, 80));
    expect(leakedToCustB).toHaveLength(0);
    expect(leakedToRestB).toHaveLength(0);
    expect(leakedToUnapprovedRiderB).toHaveLength(0);
    expect(leakedLocationToAdmin).toHaveLength(0);
  });

  it('rejects invalid or duplicate transitions, prevents delivered cancellation, handles concurrency conflicts, and evicts released riders', async () => {
    const { restOwner, customer, order } = await seedOrderableSetup('conc');
    const orderId = order._id.toString();

    // Unauthorized role transitions blocked
    expect(
      (
        await request(app)
          .patch(`/api/v1/restaurant/orders/${orderId}/accept`)
          .set('Authorization', `Bearer ${customer.token}`)
      ).status
    ).toBe(403);

    // Invalid transition ORDER_PLACED -> READY_FOR_PICKUP blocked
    expect(
      (
        await request(app)
          .patch(`/api/v1/restaurant/orders/${orderId}/status`)
          .set('Authorization', `Bearer ${restOwner.token}`)
          .send({ status: ORDER_STATUS.READY_FOR_PICKUP })
      ).status
    ).toBe(400);

    // Accept order, then duplicate accept fails cleanly
    expect(
      (
        await request(app)
          .patch(`/api/v1/restaurant/orders/${orderId}/accept`)
          .set('Authorization', `Bearer ${restOwner.token}`)
      ).status
    ).toBe(200);
    expect(
      (
        await request(app)
          .patch(`/api/v1/restaurant/orders/${orderId}/accept`)
          .set('Authorization', `Bearer ${restOwner.token}`)
      ).status
    ).toBe(400);

    // Concurrent race: customer cancel vs restaurant PREPARING -> strictly one succeeds
    const [cancelRace, prepRace] = await Promise.all([
      request(app)
        .patch(`/api/v1/orders/${orderId}/cancel`)
        .set('Authorization', `Bearer ${customer.token}`)
        .send({ reason: 'Changed my mind' }),
      request(app)
        .patch(`/api/v1/restaurant/orders/${orderId}/status`)
        .set('Authorization', `Bearer ${restOwner.token}`)
        .send({ status: ORDER_STATUS.PREPARING }),
    ]);

    const statuses = [cancelRace.status, prepRace.status].sort((a, b) => a - b);
    expect(statuses[0]).toBe(200);
    expect([400, 409]).toContain(statuses[1]);

    // Build second ready order for assignment race & room eviction check
    const setup2 = await seedOrderableSetup('evict');
    const id2 = setup2.order._id.toString();
    await request(app)
      .patch(`/api/v1/restaurant/orders/${id2}/accept`)
      .set('Authorization', `Bearer ${setup2.restOwner.token}`);
    await request(app)
      .patch(`/api/v1/restaurant/orders/${id2}/status`)
      .set('Authorization', `Bearer ${setup2.restOwner.token}`)
      .send({ status: ORDER_STATUS.PREPARING });
    await request(app)
      .patch(`/api/v1/restaurant/orders/${id2}/status`)
      .set('Authorization', `Bearer ${setup2.restOwner.token}`)
      .send({ status: ORDER_STATUS.READY_FOR_PICKUP });

    const rider1 = await registerRole(ROLES.DELIVERY, 'r1-race@test.com');
    const rider2 = await registerRole(ROLES.DELIVERY, 'r2-race@test.com');
    await User.updateMany(
      { _id: { $in: [rider1.user._id, rider2.user._id] } },
      { 'deliveryProfile.approvalStatus': APPROVAL_STATUS.APPROVED, 'deliveryProfile.isOnline': true }
    );

    const assignment = await DeliveryAssignment.findOne({ orderId: id2 });
    const [claim1, claim2] = await Promise.all([
      request(app)
        .post(`/api/v1/delivery/assignments/${assignment._id}/accept`)
        .set('Authorization', `Bearer ${rider1.token}`),
      request(app)
        .post(`/api/v1/delivery/assignments/${assignment._id}/accept`)
        .set('Authorization', `Bearer ${rider2.token}`),
    ]);
    expect([claim1.status, claim2.status].sort((a, b) => a - b)).toEqual([200, 409]);

    const winner = claim1.status === 200 ? rider1 : rider2;
    const loser = claim1.status === 200 ? rider2 : rider1;
    const sockWinner = await connectSocket(winner.token);
    const sockLoser = await connectSocket(loser.token);
    expect((await joinOrderRoom(sockWinner, id2)).ok).toBe(true);

    const winnerLeakedAfterRelease = [];
    sockWinner.on('delivery:assigned', (p) => winnerLeakedAfterRelease.push(p));
    sockWinner.on('delivery:location', (p) => winnerLeakedAfterRelease.push(p));

    const loserOfferP = waitForEvent(sockLoser, 'delivery:assigned');
    const releaseRes = await request(app)
      .post(`/api/v1/delivery/assignments/${assignment._id}/release`)
      .set('Authorization', `Bearer ${winner.token}`);
    expect(releaseRes.status).toBe(200);
    expect((await loserOfferP).orderId).toBe(id2);

    // Loser claims reassigned order and drives it to DELIVERED
    expect(
      (
        await request(app)
          .post(`/api/v1/delivery/assignments/${assignment._id}/accept`)
          .set('Authorization', `Bearer ${loser.token}`)
      ).status
    ).toBe(200);
    await request(app)
      .patch(`/api/v1/delivery/orders/${id2}/status`)
      .set('Authorization', `Bearer ${loser.token}`)
      .send({ status: ORDER_STATUS.PICKED_UP });
    await request(app)
      .patch(`/api/v1/delivery/orders/${id2}/status`)
      .set('Authorization', `Bearer ${loser.token}`)
      .send({ status: ORDER_STATUS.OUT_FOR_DELIVERY });
    await request(app)
      .patch('/api/v1/delivery/location')
      .set('Authorization', `Bearer ${loser.token}`)
      .send({ lat: 12.98, lng: 77.6 });
    expect(
      (
        await request(app)
          .patch(`/api/v1/delivery/orders/${id2}/status`)
          .set('Authorization', `Bearer ${loser.token}`)
          .send({ status: ORDER_STATUS.DELIVERED })
      ).status
    ).toBe(200);

    // Delivered order cannot be cancelled
    expect(
      (
        await request(app)
          .patch(`/api/v1/orders/${id2}/cancel`)
          .set('Authorization', `Bearer ${setup2.customer.token}`)
          .send({ reason: 'Too late' })
      ).status
    ).toBe(400);

    await new Promise((r) => setTimeout(r, 60));
    expect(winnerLeakedAfterRelease).toHaveLength(0);
  }, 35000);

  it('handles Razorpay payment failure, failed delivery refunds, concurrent refund protection, and reconnect state recovery', async () => {
    // Razorpay payment failure blocks restaurant acceptance
    const prevKeyId = env.RAZORPAY_KEY_ID;
    const prevSecret = env.RAZORPAY_KEY_SECRET;
    env.RAZORPAY_KEY_ID = 'rzp_test_phase8';
    env.RAZORPAY_KEY_SECRET = 'phase8_secret';

    try {
      const setupFail = await seedOrderableSetup('rzpfail', PAYMENT_METHOD.RAZORPAY);
      const orderFailId = setupFail.order._id.toString();

      await Payment.create({
        orderId: setupFail.order._id,
        customerId: setupFail.customer.user._id,
        provider: 'RAZORPAY',
        providerOrderId: 'order_rzp_1',
        amount: setupFail.order.total,
        currency: 'INR',
        paymentStatus: 'CREATED',
      });

      const badVerify = await request(app)
        .post('/api/v1/payments/verify')
        .set('Authorization', `Bearer ${setupFail.customer.token}`)
        .send({
          orderId: orderFailId,
          razorpayOrderId: 'order_rzp_1',
          razorpayPaymentId: 'pay_rzp_1',
          razorpaySignature: 'invalid_sig',
        });
      expect(badVerify.status).toBe(400);

      const acceptFailedPay = await request(app)
        .patch(`/api/v1/restaurant/orders/${orderFailId}/accept`)
        .set('Authorization', `Bearer ${setupFail.restOwner.token}`);
      expect(acceptFailedPay.status).toBe(400);

      // Valid Razorpay order -> PAID -> Accepted -> Ready -> Picked Up -> Delivery Failed -> Refund -> REFUNDED
      const setupPaid = await seedOrderableSetup('rzppaid', PAYMENT_METHOD.RAZORPAY);
      const orderPaidId = setupPaid.order._id.toString();
      const rzpOrderId = 'order_valid_p8';
      const rzpPayId = 'pay_valid_p8';
      await Payment.create({
        orderId: setupPaid.order._id,
        customerId: setupPaid.customer.user._id,
        provider: 'RAZORPAY',
        providerOrderId: rzpOrderId,
        amount: setupPaid.order.total,
        currency: 'INR',
        paymentStatus: 'CREATED',
      });
      const sig = crypto
        .createHmac('sha256', env.RAZORPAY_KEY_SECRET)
        .update(`${rzpOrderId}|${rzpPayId}`)
        .digest('hex');

      const custSock = await connectSocket(setupPaid.customer.token);
      expect((await joinOrderRoom(custSock, orderPaidId)).ok).toBe(true);

      const verifyRes = await request(app)
        .post('/api/v1/payments/verify')
        .set('Authorization', `Bearer ${setupPaid.customer.token}`)
        .send({
          orderId: orderPaidId,
          razorpayOrderId: rzpOrderId,
          razorpayPaymentId: rzpPayId,
          razorpaySignature: sig,
        });
      expect(verifyRes.status).toBe(200);
      expect(verifyRes.body.data.order.paymentStatus).toBe(PAYMENT_STATUS.PAID);

      // Restore offline Razorpay env so local refund processing does not call external network
      env.RAZORPAY_KEY_ID = prevKeyId;
      env.RAZORPAY_KEY_SECRET = prevSecret;

      // Reconnect test: Customer disconnects, restaurant advances states while customer offline
      custSock.disconnect();

      await request(app)
        .patch(`/api/v1/restaurant/orders/${orderPaidId}/accept`)
        .set('Authorization', `Bearer ${setupPaid.restOwner.token}`);
      await request(app)
        .patch(`/api/v1/restaurant/orders/${orderPaidId}/status`)
        .set('Authorization', `Bearer ${setupPaid.restOwner.token}`)
        .send({ status: ORDER_STATUS.PREPARING });

      // Customer reconnects, rejoins room, and recovers missed PREPARING state via API
      const reconnectedSock = await connectSocket(setupPaid.customer.token);
      const rejoinAck = await joinOrderRoom(reconnectedSock, orderPaidId);
      expect(rejoinAck.ok).toBe(true);
      expect(rejoinAck.orderStatus).toBe(ORDER_STATUS.PREPARING);

      const recoveredOrder = await request(app)
        .get(`/api/v1/orders/${orderPaidId}`)
        .set('Authorization', `Bearer ${setupPaid.customer.token}`);
      expect(recoveredOrder.status).toBe(200);
      expect(recoveredOrder.body.data.order.orderStatus).toBe(ORDER_STATUS.PREPARING);

      // Advance to READY -> Rider claims -> PICKED_UP -> Delivery Failed -> Refund PENDING -> Admin Concurrent Refund
      await request(app)
        .patch(`/api/v1/restaurant/orders/${orderPaidId}/status`)
        .set('Authorization', `Bearer ${setupPaid.restOwner.token}`)
        .send({ status: ORDER_STATUS.READY_FOR_PICKUP });

      const rider = await registerRole(ROLES.DELIVERY, 'rider-fail@test.com');
      await User.findByIdAndUpdate(rider.user._id, {
        'deliveryProfile.approvalStatus': APPROVAL_STATUS.APPROVED,
      });
      const assign = await DeliveryAssignment.findOne({ orderId: orderPaidId });
      await request(app)
        .post(`/api/v1/delivery/assignments/${assign._id}/accept`)
        .set('Authorization', `Bearer ${rider.token}`);
      await request(app)
        .patch(`/api/v1/delivery/orders/${orderPaidId}/status`)
        .set('Authorization', `Bearer ${rider.token}`)
        .send({ status: ORDER_STATUS.PICKED_UP });

      const failRes = await request(app)
        .post(`/api/v1/delivery/orders/${orderPaidId}/fail`)
        .set('Authorization', `Bearer ${rider.token}`)
        .send({ reason: 'Customer phone switched off at gate' });
      expect(failRes.status).toBe(200);
      expect(failRes.body.data.order.orderStatus).toBe(ORDER_STATUS.DELIVERY_FAILED);
      expect(failRes.body.data.order.paymentStatus).toBe(PAYMENT_STATUS.REFUND_PENDING);
      expect(failRes.body.data.refund.status).toBe('PENDING');

      const updatedAssign = await DeliveryAssignment.findById(assign._id);
      expect(updatedAssign.assignmentStatus).toBe('FAILED');

      // Cannot deliver a DELIVERY_FAILED order
      expect(
        (
          await request(app)
            .patch(`/api/v1/delivery/orders/${orderPaidId}/status`)
            .set('Authorization', `Bearer ${rider.token}`)
            .send({ status: ORDER_STATUS.DELIVERED })
        ).status
      ).toBe(400);

      // Admin concurrent refund calls: strictly one processes, the second gets 400
      await User.create({
        name: 'Admin Refund',
        email: 'admin-refund@test.com',
        password: 'Password@123',
        phone: '9999999988',
        role: ROLES.ADMIN,
      });
      const adminRes = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'admin-refund@test.com', password: 'Password@123' });
      const adminToken = adminRes.body.data.accessToken;

      const refundId = failRes.body.data.refund._id;
      const [refA, refB] = await Promise.all([
        request(app)
          .post('/api/v1/payments/refund')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ refundId, action: 'APPROVE_PROCESS', adminNote: 'Verified failed delivery' }),
        request(app)
          .post('/api/v1/payments/refund')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ refundId, action: 'APPROVE_PROCESS', adminNote: 'Duplicate click' }),
      ]);
      expect([refA.status, refB.status].sort((a, b) => a - b)).toEqual([200, 400]);

      const finalRefunded = await Order.findById(orderPaidId);
      expect(finalRefunded.orderStatus).toBe(ORDER_STATUS.REFUNDED);
      expect(finalRefunded.paymentStatus).toBe(PAYMENT_STATUS.REFUNDED);
      expect(await Refund.findById(refundId)).toMatchObject({ status: 'PROCESSED' });
      expect(await Transaction.countDocuments({ orderId: finalRefunded._id, type: 'REFUND' })).toBe(1);
    } finally {
      env.RAZORPAY_KEY_ID = prevKeyId;
      env.RAZORPAY_KEY_SECRET = prevSecret;
    }
  });

  it('enforces admin transition rules, disconnects suspended sockets, emits zero events on failed transitions, and maintains monotonic statusVersion', async () => {
    const setup = await seedOrderableSetup('finalchecks');
    const orderId = setup.order._id.toString();

    await User.create({
      name: 'Admin Final',
      email: 'admin-final@test.com',
      password: 'Password@123',
      phone: '9999999977',
      role: ROLES.ADMIN,
    });
    const adminLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'admin-final@test.com', password: 'Password@123' });
    const adminToken = adminLogin.body.data.accessToken;

    // Connect sockets for customer & restaurant
    const custSock = await connectSocket(setup.customer.token);
    const restSock = await connectSocket(setup.restOwner.token);
    expect((await joinOrderRoom(custSock, orderId)).ok).toBe(true);

    const emittedOrderStatuses = [];
    restSock.on('order:status', (p) => emittedOrderStatuses.push(p));

    // Check 3: Admin invalid transition ORDER_PLACED -> DELIVERY_FAILED blocked (emits 0 events)
    const invalidAdminRes = await request(app)
      .patch(`/api/v1/admin/orders/${orderId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: ORDER_STATUS.DELIVERY_FAILED, reason: 'Invalid transition test' });
    expect(invalidAdminRes.status).toBe(400);

    // Check 5 & 6: Concurrent accept calls -> strictly ONE succeeds & broadcasts ONE statusVersion=2 event
    const [acc1, acc2] = await Promise.all([
      request(app)
        .patch(`/api/v1/restaurant/orders/${orderId}/accept`)
        .set('Authorization', `Bearer ${setup.restOwner.token}`),
      request(app)
        .patch(`/api/v1/restaurant/orders/${orderId}/accept`)
        .set('Authorization', `Bearer ${setup.restOwner.token}`),
    ]);
    const accStatuses = [acc1.status, acc2.status].sort((a, b) => a - b);
    expect(accStatuses[0]).toBe(200);
    expect([400, 409]).toContain(accStatuses[1]);

    // Check 4: Suspending customer disconnects existing active socket & blocks further protected events
    const custDisconnected = new Promise((resolve) => custSock.once('disconnect', resolve));
    const custReceivedAfterSuspend = [];
    custSock.on('order:status', (p) => custReceivedAfterSuspend.push(p));
    custSock.on('order:cancelled', (p) => custReceivedAfterSuspend.push(p));

    const suspendRes = await request(app)
      .patch(`/api/v1/admin/users/${setup.customer.user._id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ accountStatus: ACCOUNT_STATUS.SUSPENDED });
    expect(suspendRes.status).toBe(200);
    await custDisconnected;
    await expect(connectSocket(setup.customer.token)).rejects.toThrow(/Suspended/);

    // Check 3 & 7: Mark PAID, advance to READY_FOR_PICKUP -> admin marks DELIVERY_FAILED -> cleans assignment & creates Refund
    await Order.findByIdAndUpdate(orderId, { $set: { paymentStatus: PAYMENT_STATUS.PAID } });
    await request(app)
      .patch(`/api/v1/restaurant/orders/${orderId}/status`)
      .set('Authorization', `Bearer ${setup.restOwner.token}`)
      .send({ status: ORDER_STATUS.PREPARING });
    await request(app)
      .patch(`/api/v1/restaurant/orders/${orderId}/status`)
      .set('Authorization', `Bearer ${setup.restOwner.token}`)
      .send({ status: ORDER_STATUS.READY_FOR_PICKUP });

    const adminFailRes = await request(app)
      .patch(`/api/v1/admin/orders/${orderId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: ORDER_STATUS.DELIVERY_FAILED, reason: 'Area flooded, undeliverable' });
    expect(adminFailRes.status).toBe(200);
    expect(adminFailRes.body.data.order.orderStatus).toBe(ORDER_STATUS.DELIVERY_FAILED);
    expect(adminFailRes.body.data.order.paymentStatus).toBe(PAYMENT_STATUS.REFUND_PENDING);
    expect(adminFailRes.body.data.refund?.status).toBe('PENDING');
    expect((await DeliveryAssignment.findOne({ orderId }))?.assignmentStatus).toBe('FAILED');

    await new Promise((r) => setTimeout(r, 80));
    // Suspended customer received zero events after disconnection
    expect(custReceivedAfterSuspend).toHaveLength(0);
    // statusVersion matches monotonic progression [2, 3, 4, 5] cleanly (failed/duplicate emitted nothing)
    expect(emittedOrderStatuses.map((e) => e.statusVersion)).toEqual([2, 3, 4, 5]);
  });
});
