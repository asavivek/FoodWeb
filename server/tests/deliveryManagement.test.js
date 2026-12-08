import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { connectDB, disconnectDB } from '../src/config/db.js';
import { createApp } from '../src/app.js';
import { User } from '../src/models/User.js';
import { Restaurant } from '../src/models/Restaurant.js';
import { Category } from '../src/models/Category.js';
import { MenuItem } from '../src/models/MenuItem.js';
import { Address } from '../src/models/Address.js';
import { Cart } from '../src/models/Cart.js';
import { Order } from '../src/models/Order.js';
import { DeliveryAssignment } from '../src/models/DeliveryAssignment.js';
import { Transaction } from '../src/models/Transaction.js';
import { APPROVAL_STATUS, ORDER_STATUS, PAYMENT_METHOD, ROLES } from '../src/utils/constants.js';

let mongod;
let app;

beforeAll(async () => {
  process.env.NODE_ENV = 'test';
  mongod = await MongoMemoryServer.create();
  await connectDB(mongod.getUri());
  await DeliveryAssignment.createIndexes();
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
    DeliveryAssignment.deleteMany({}),
    Transaction.deleteMany({}),
  ]);
});

async function registerRole(role, email, extra = {}) {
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

async function seedReadyOrder(suffix = '1') {
  const owner = await registerRole(ROLES.RESTAURANT, `owner-${suffix}@test.com`, {
    restaurantDetails: {
      restaurantName: `Kitchen ${suffix}`,
      cuisineTypes: ['Indian'],
      address: { addressLine: '10 Main', city: 'Bengaluru', state: 'KA', postalCode: '560001' },
    },
  });
  await Restaurant.findByIdAndUpdate(owner.user._id ? undefined : null);
  const restaurant = await Restaurant.findOne({ ownerId: owner.user._id });
  restaurant.approvalStatus = APPROVAL_STATUS.APPROVED;
  restaurant.isOpen = true;
  await restaurant.save();

  const category = await Category.create({ restaurantId: restaurant._id, name: 'Mains' });
  const dish = await MenuItem.create({
    restaurantId: restaurant._id,
    categoryId: category._id,
    name: 'Butter Chicken',
    price: 300,
  });

  const cust = await registerRole(ROLES.CUSTOMER, `cust-${suffix}@test.com`);
  const addrRes = await request(app)
    .post('/api/v1/users/addresses')
    .set('Authorization', `Bearer ${cust.token}`)
    .send({
      recipientName: 'Secret Recipient Name',
      phone: '9911223344',
      addressLine: 'Flat 9B Secret Tower',
      city: 'Bengaluru',
      state: 'KA',
      postalCode: '560038',
    });

  await request(app)
    .post('/api/v1/cart/items')
    .set('Authorization', `Bearer ${cust.token}`)
    .send({ menuItemId: dish._id.toString(), quantity: 1 });

  const orderRes = await request(app)
    .post('/api/v1/orders')
    .set('Authorization', `Bearer ${cust.token}`)
    .send({
      addressId: addrRes.body.data.address._id,
      paymentMethod: PAYMENT_METHOD.COD,
    });
  const orderId = orderRes.body.data.order._id;

  await request(app)
    .patch(`/api/v1/restaurant/orders/${orderId}/accept`)
    .set('Authorization', `Bearer ${owner.token}`);
  await request(app)
    .patch(`/api/v1/restaurant/orders/${orderId}/status`)
    .set('Authorization', `Bearer ${owner.token}`)
    .send({ status: ORDER_STATUS.PREPARING });
  await request(app)
    .patch(`/api/v1/restaurant/orders/${orderId}/status`)
    .set('Authorization', `Bearer ${owner.token}`)
    .send({ status: ORDER_STATUS.READY_FOR_PICKUP });

  const assignment = await DeliveryAssignment.findOne({ orderId });
  return { orderId, assignment, cust, owner };
}

describe('Phase 7 - Delivery Management, Onboarding, Concurrency, PII & GPS Security', () => {
  it('enforces onboarding approval, profile document updates, availability toggles, and suspension lockouts', async () => {
    const rider = await registerRole(ROLES.DELIVERY, 'rider-onboard@test.com', {
      deliveryDetails: {
        vehicleType: 'SCOOTER',
        vehicleNumber: 'KA-01-XY-9999',
        licenseNumber: 'DL-2026-12345',
      },
    });
    expect(rider.user.deliveryProfile.approvalStatus).toBe(APPROVAL_STATUS.PENDING_APPROVAL);

    await User.create({
      name: 'Admin User',
      email: 'admin-p7@test.com',
      password: 'Password@123',
      phone: '9999999999',
      role: ROLES.ADMIN,
    });
    const adminLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'admin-p7@test.com', password: 'Password@123' });
    const adminToken = adminLogin.body.data.accessToken;

    // Unapproved rider blocked from availability, assignments, and location
    expect(
      (
        await request(app)
          .patch('/api/v1/delivery/availability')
          .set('Authorization', `Bearer ${rider.token}`)
          .send({ isOnline: true })
      ).status
    ).toBe(403);
    expect(
      (
        await request(app)
          .get('/api/v1/delivery/assignments')
          .set('Authorization', `Bearer ${rider.token}`)
      ).status
    ).toBe(403);

    // Rider updates KYC profile & documents safely; unsafe URL & approvalStatus escalation blocked/ignored
    const badDoc = await request(app)
      .patch('/api/v1/delivery/profile')
      .set('Authorization', `Bearer ${rider.token}`)
      .send({
        documents: [{ label: 'License', url: 'javascript:alert(1)' }],
      });
    expect(badDoc.status).toBe(400);

    const okProfile = await request(app)
      .patch('/api/v1/delivery/profile')
      .set('Authorization', `Bearer ${rider.token}`)
      .send({
        aadharOrIdNumber: '1234-5678-9012',
        documents: [{ label: 'Driving License', url: 'https://example.com/dl.jpg' }],
        approvalStatus: 'APPROVED', // tamper attempt ignored
      });
    expect(okProfile.status).toBe(200);
    expect(okProfile.body.data.user.deliveryProfile.approvalStatus).toBe(
      APPROVAL_STATUS.PENDING_APPROVAL
    );
    expect(okProfile.body.data.user.deliveryProfile.documents.length).toBe(1);

    // Admin approves rider -> can go online and offline
    const approveRes = await request(app)
      .patch(`/api/v1/admin/delivery-partners/${rider.user._id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: APPROVAL_STATUS.APPROVED });
    expect(approveRes.status).toBe(200);

    const onlineRes = await request(app)
      .patch('/api/v1/delivery/availability')
      .set('Authorization', `Bearer ${rider.token}`)
      .send({ isOnline: true });
    expect(onlineRes.status).toBe(200);
    expect(onlineRes.body.data.isOnline).toBe(true);

    // Admin suspends rider -> automatically set offline & profile/availability blocked
    await request(app)
      .patch(`/api/v1/admin/delivery-partners/${rider.user._id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: APPROVAL_STATUS.SUSPENDED, reason: 'Expired license' });

    const suspendedUser = await User.findById(rider.user._id);
    expect(suspendedUser.deliveryProfile.isOnline).toBe(false);

    const editSuspended = await request(app)
      .patch('/api/v1/delivery/profile')
      .set('Authorization', `Bearer ${rider.token}`)
      .send({ vehicleNumber: 'KA-02-AB-1111' });
    expect(editSuspended.status).toBe(403);
  });

  it('masks customer PII on open assignments, prevents simultaneous multi-rider claim races, and supports release/reassignment', async () => {
    const { orderId, assignment } = await seedReadyOrder('race');
    const riderA = await registerRole(ROLES.DELIVERY, 'rider-a@test.com');
    const riderB = await registerRole(ROLES.DELIVERY, 'rider-b@test.com');
    await User.updateMany(
      { _id: { $in: [riderA.user._id, riderB.user._id] } },
      {
        'deliveryProfile.approvalStatus': APPROVAL_STATUS.APPROVED,
        'deliveryProfile.isOnline': true,
      }
    );

    // Open assignment hides customer street address, phone, and recipient name
    const listBefore = await request(app)
      .get('/api/v1/delivery/assignments')
      .set('Authorization', `Bearer ${riderA.token}`);
    expect(listBefore.status).toBe(200);
    const openOrder = listBefore.body.data.openAssignments[0].orderId;
    expect(openOrder.deliveryAddress.city).toBe('Bengaluru');
    expect(openOrder.deliveryAddress.addressLine).toBeUndefined();
    expect(openOrder.deliveryAddress.phone).toBeUndefined();
    expect(openOrder.deliveryAddress.recipientName).toBeUndefined();

    // Concurrent claim race: Rider A vs Rider B -> strictly 1 wins (200), loser gets 409
    const [claimA, claimB] = await Promise.all([
      request(app)
        .post(`/api/v1/delivery/assignments/${assignment._id}/accept`)
        .set('Authorization', `Bearer ${riderA.token}`),
      request(app)
        .post(`/api/v1/delivery/assignments/${assignment._id}/accept`)
        .set('Authorization', `Bearer ${riderB.token}`),
    ]);

    const sortedStatuses = [claimA.status, claimB.status].sort();
    expect(sortedStatuses).toEqual([200, 409]);

    const winner = claimA.status === 200 ? riderA : riderB;
    const loser = claimA.status === 200 ? riderB : riderA;

    // Cross-account isolation: loser cannot transition, release, or view winner's order
    expect(
      (
        await request(app)
          .patch(`/api/v1/delivery/orders/${orderId}/status`)
          .set('Authorization', `Bearer ${loser.token}`)
          .send({ status: ORDER_STATUS.PICKED_UP })
      ).status
    ).toBe(404);
    expect(
      (
        await request(app)
          .post(`/api/v1/delivery/assignments/${assignment._id}/release`)
          .set('Authorization', `Bearer ${loser.token}`)
      ).status
    ).toBe(400);

    // Active assignment reveals customer dropoff address & phone cleanly to winner
    const activeRes = await request(app)
      .get('/api/v1/delivery/assignments')
      .set('Authorization', `Bearer ${winner.token}`);
    expect(activeRes.body.data.activeAssignment.orderId.deliveryAddress.addressLine).toBe(
      'Flat 9B Secret Tower'
    );

    // Winner releases task for reassignment before pickup
    const releaseRes = await request(app)
      .post(`/api/v1/delivery/assignments/${assignment._id}/release`)
      .set('Authorization', `Bearer ${winner.token}`);
    expect(releaseRes.status).toBe(200);
    expect(releaseRes.body.data.assignment.assignmentStatus).toBe('OPEN');

    // Winner declined list prevents winner from seeing released assignment again; loser claims it!
    const winnerListAfter = await request(app)
      .get('/api/v1/delivery/assignments')
      .set('Authorization', `Bearer ${winner.token}`);
    expect(winnerListAfter.body.data.openAssignments.length).toBe(0);

    const loserClaim = await request(app)
      .post(`/api/v1/delivery/assignments/${assignment._id}/accept`)
      .set('Authorization', `Bearer ${loser.token}`);
    expect(loserClaim.status).toBe(200);
  });

  it('validates GPS coords, enforces step-by-step transitions, records delivery issues, updates earnings/history, and blocks payment/admin tampering', async () => {
    const { orderId, assignment } = await seedReadyOrder('flow');
    const rider = await registerRole(ROLES.DELIVERY, 'rider-flow@test.com');
    await User.findByIdAndUpdate(rider.user._id, {
      'deliveryProfile.approvalStatus': APPROVAL_STATUS.APPROVED,
      'deliveryProfile.isOnline': true,
    });

    // GPS validation checks (invalid ranges & (0,0) rejected)
    expect(
      (
        await request(app)
          .patch('/api/v1/delivery/location')
          .set('Authorization', `Bearer ${rider.token}`)
          .send({ lat: 95, lng: 77.5 })
      ).status
    ).toBe(400);
    expect(
      (
        await request(app)
          .patch('/api/v1/delivery/location')
          .set('Authorization', `Bearer ${rider.token}`)
          .send({ lat: 0, lng: 0 })
      ).status
    ).toBe(400);

    // Accept assignment
    await request(app)
      .post(`/api/v1/delivery/assignments/${assignment._id}/accept`)
      .set('Authorization', `Bearer ${rider.token}`);

    // Invalid jump READY_FOR_PICKUP -> DELIVERED rejected
    expect(
      (
        await request(app)
          .patch(`/api/v1/delivery/orders/${orderId}/status`)
          .set('Authorization', `Bearer ${rider.token}`)
          .send({ status: ORDER_STATUS.DELIVERED })
      ).status
    ).toBe(400);

    // Picked up -> release now blocked -> issue reported -> GPS shared -> Out for delivery -> Delivered
    expect(
      (
        await request(app)
          .patch(`/api/v1/delivery/orders/${orderId}/status`)
          .set('Authorization', `Bearer ${rider.token}`)
          .send({ status: ORDER_STATUS.PICKED_UP })
      ).status
    ).toBe(200);

    expect(
      (
        await request(app)
          .post(`/api/v1/delivery/assignments/${assignment._id}/release`)
          .set('Authorization', `Bearer ${rider.token}`)
      ).status
    ).toBe(400);

    const gpsOk = await request(app)
      .patch('/api/v1/delivery/location')
      .set('Authorization', `Bearer ${rider.token}`)
      .send({ lat: 12.9716, lng: 77.5946 });
    expect(gpsOk.status).toBe(200);
    expect(gpsOk.body.data.sharedWithOrder).toBe(true);

    const issueRes = await request(app)
      .post(`/api/v1/delivery/orders/${orderId}/issue`)
      .set('Authorization', `Bearer ${rider.token}`)
      .send({ reason: 'Gate security delayed entry by 5 mins' });
    expect(issueRes.status).toBe(200);

    expect(
      (
        await request(app)
          .patch(`/api/v1/delivery/orders/${orderId}/status`)
          .set('Authorization', `Bearer ${rider.token}`)
          .send({ status: ORDER_STATUS.OUT_FOR_DELIVERY })
      ).status
    ).toBe(200);

    expect(
      (
        await request(app)
          .patch(`/api/v1/delivery/orders/${orderId}/status`)
          .set('Authorization', `Bearer ${rider.token}`)
          .send({ status: ORDER_STATUS.DELIVERED })
      ).status
    ).toBe(200);

    // History & earnings updated cleanly (and history masks customer phone/street)
    const historyRes = await request(app)
      .get('/api/v1/delivery/history')
      .set('Authorization', `Bearer ${rider.token}`);
    expect(historyRes.status).toBe(200);
    expect(historyRes.body.data.history.length).toBe(1);
    expect(historyRes.body.data.history[0].orderId.deliveryAddress.phone).toBeUndefined();

    const earningsRes = await request(app)
      .get('/api/v1/delivery/earnings')
      .set('Authorization', `Bearer ${rider.token}`);
    expect(earningsRes.status).toBe(200);
    expect(earningsRes.body.data.summary.totalDeliveries).toBe(1);
    expect(earningsRes.body.data.summary.totalEarnings).toBe(40);

    // Delivery partner blocked from payment & restaurant admin endpoints
    expect(
      (
        await request(app)
          .post('/api/v1/payments/verify')
          .set('Authorization', `Bearer ${rider.token}`)
          .send({
            orderId,
            razorpayOrderId: 'x',
            razorpayPaymentId: 'y',
            razorpaySignature: 'z',
          })
      ).status
    ).toBe(403);
    expect(
      (
        await request(app)
          .patch(`/api/v1/restaurant/orders/${orderId}/accept`)
          .set('Authorization', `Bearer ${rider.token}`)
      ).status
    ).toBe(403);
  });
});
