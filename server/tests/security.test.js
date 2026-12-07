import jwt from 'jsonwebtoken';
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { connectDB, disconnectDB } from '../src/config/db.js';
import { createApp } from '../src/app.js';
import { User } from '../src/models/User.js';
import { Restaurant } from '../src/models/Restaurant.js';
import { Category } from '../src/models/Category.js';
import { MenuItem } from '../src/models/MenuItem.js';
import { Address } from '../src/models/Address.js';
import { Order } from '../src/models/Order.js';
import { DeliveryAssignment } from '../src/models/DeliveryAssignment.js';
import { APPROVAL_STATUS, ORDER_STATUS, ROLES } from '../src/utils/constants.js';

let mongod;
let app;

beforeAll(async () => {
  process.env.NODE_ENV = 'test';
  mongod = await MongoMemoryServer.create();
  await connectDB(mongod.getUri());
  app = createApp();
}, 60000);

afterAll(async () => {
  delete process.env.FORCE_RATE_LIMIT_TEST;
  await disconnectDB();
  if (mongod) await mongod.stop();
});

beforeEach(async () => {
  delete process.env.FORCE_RATE_LIMIT_TEST;
  await Promise.all([
    User.deleteMany({}),
    Restaurant.deleteMany({}),
    Category.deleteMany({}),
    MenuItem.deleteMany({}),
    Address.deleteMany({}),
    Order.deleteMany({}),
    DeliveryAssignment.deleteMany({}),
  ]);
});

async function registerUser(role, email, extra = {}) {
  const res = await request(app).post('/api/v1/auth/register').send({
    name: `${role} User`,
    email,
    phone: '+919876543210',
    password: 'Password@123',
    role,
    ...extra,
  });
  return res.body.data;
}

describe('Phase 3: Comprehensive Authentication, Session, RBAC & Data Isolation', () => {
  it('authenticates all 4 roles (Customer, Restaurant, Delivery, Admin) and enforces secure HttpOnly cookies', async () => {
    // 1. Customer
    const cust = await registerUser('CUSTOMER', 'cust1@foodweb.app');
    expect(cust.user.role).toBe(ROLES.CUSTOMER);

    // 2. Restaurant
    const rest = await registerUser('RESTAURANT', 'rest1@foodweb.app', {
      restaurantDetails: {
        restaurantName: 'Auth Bistro',
        cuisineTypes: ['Cafe'],
        address: { addressLine: '1 Road', city: 'Blr', state: 'KA', postalCode: '560001' },
      },
    });
    expect(rest.user.role).toBe(ROLES.RESTAURANT);

    // 3. Delivery
    const del = await registerUser('DELIVERY', 'del1@foodweb.app');
    expect(del.user.role).toBe(ROLES.DELIVERY);

    // 4. Admin login & HttpOnly cookie flags
    await User.create({
      name: 'Admin User',
      email: 'admin.sec@foodweb.app',
      phone: '+919999999999',
      password: 'AdminStrong@123',
      role: ROLES.ADMIN,
      isEmailVerified: true,
    });

    const adminLogin = await request(app).post('/api/v1/auth/login').send({
      email: 'admin.sec@foodweb.app',
      password: 'AdminStrong@123',
    });
    expect(adminLogin.status).toBe(200);
    expect(adminLogin.body.data.user.role).toBe(ROLES.ADMIN);
    const setCookies = adminLogin.headers['set-cookie'] || [];
    expect(setCookies.some((c) => c.includes('accessToken=') && c.includes('HttpOnly'))).toBe(true);
    expect(setCookies.some((c) => c.includes('refreshToken=') && c.includes('HttpOnly'))).toBe(true);
  });

  it('rejects invalid credentials, suspended accounts, and expired access tokens', async () => {
    const cust = await registerUser('CUSTOMER', 'exp@foodweb.app');

    // Invalid password
    const bad = await request(app).post('/api/v1/auth/login').send({
      email: 'exp@foodweb.app',
      password: 'WrongPassword@1',
    });
    expect(bad.status).toBe(401);

    // Expired access token
    const expiredToken = jwt.sign(
      { sub: cust.user._id, role: ROLES.CUSTOMER, email: cust.user.email },
      process.env.JWT_ACCESS_SECRET || 'foodweb_dev_access_secret_do_not_use_in_prod',
      { expiresIn: '-10s' }
    );
    const expRes = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${expiredToken}`);
    expect(expRes.status).toBe(401);

    // Suspended account blocked on login & /me
    await User.findByIdAndUpdate(cust.user._id, { accountStatus: 'SUSPENDED' });
    const suspMe = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${cust.accessToken}`);
    expect(suspMe.status).toBe(403);

    const suspLogin = await request(app).post('/api/v1/auth/login').send({
      email: 'exp@foodweb.app',
      password: 'Password@123',
    });
    expect(suspLogin.status).toBe(403);
  });

  it('enforces refresh-token rotation, reuse detection, logout-all, and authenticated password rotation', async () => {
    const agent = request.agent(app);
    const reg = await agent.post('/api/v1/auth/register').send({
      name: 'Session User',
      email: 'sess@foodweb.app',
      phone: '+919876543210',
      password: 'Password@123',
    });
    expect(reg.status).toBe(201);
    const firstCookies = reg.headers['set-cookie'];

    // Rotate refresh token once
    const rot1 = await agent.post('/api/v1/auth/refresh');
    expect(rot1.status).toBe(200);

    // Replay the OLD first refresh token -> triggers reuse detection & revokes all sessions
    const replayRes = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', firstCookies);
    expect(replayRes.status).toBe(401);

    // Now even the rotated agent session should be invalidated
    const afterReplay = await agent.post('/api/v1/auth/refresh');
    expect(afterReplay.status).toBe(401);

    // Re-login & test change-password + logout-all
    const login2 = await agent.post('/api/v1/auth/login').send({
      email: 'sess@foodweb.app',
      password: 'Password@123',
    });
    expect(login2.status).toBe(200);

    const chgRes = await agent
      .post('/api/v1/auth/change-password')
      .set('Authorization', `Bearer ${login2.body.data.accessToken}`)
      .send({
        currentPassword: 'Password@123',
        newPassword: 'RotatedPassword@456',
      });
    expect(chgRes.status).toBe(200);

    const oldPwLogin = await request(app).post('/api/v1/auth/login').send({
      email: 'sess@foodweb.app',
      password: 'Password@123',
    });
    expect(oldPwLogin.status).toBe(401);

    const logoutAllRes = await agent
      .post('/api/v1/auth/logout-all')
      .set('Authorization', `Bearer ${chgRes.body.data.accessToken}`);
    expect(logoutAllRes.status).toBe(200);

    const refAfterLogoutAll = await agent.post('/api/v1/auth/refresh');
    expect(refAfterLogoutAll.status).toBe(401);
  });

  it('blocks unauthorized API access and enforces cross-role RBAC across all 4 roles', async () => {
    const cust = await registerUser('CUSTOMER', 'rbac-c@foodweb.app');
    const rest = await registerUser('RESTAURANT', 'rbac-r@foodweb.app');
    const del = await registerUser('DELIVERY', 'rbac-d@foodweb.app');

    // Unauthenticated -> 401
    expect((await request(app).get('/api/v1/orders')).status).toBe(401);
    expect((await request(app).get('/api/v1/admin/dashboard')).status).toBe(401);
    expect((await request(app).get('/api/v1/restaurant/orders')).status).toBe(401);
    expect((await request(app).get('/api/v1/delivery/assignments')).status).toBe(401);

    // Customer cannot access Admin, Restaurant, or Delivery endpoints
    expect(
      (await request(app).get('/api/v1/admin/users').set('Authorization', `Bearer ${cust.accessToken}`)).status
    ).toBe(403);
    expect(
      (await request(app).get('/api/v1/restaurant/orders').set('Authorization', `Bearer ${cust.accessToken}`)).status
    ).toBe(403);
    expect(
      (await request(app).get('/api/v1/delivery/assignments').set('Authorization', `Bearer ${cust.accessToken}`)).status
    ).toBe(403);

    // Restaurant & Delivery cannot access Admin or Customer Cart endpoints
    expect(
      (await request(app).get('/api/v1/admin/analytics').set('Authorization', `Bearer ${rest.accessToken}`)).status
    ).toBe(403);
    expect(
      (await request(app).get('/api/v1/cart').set('Authorization', `Bearer ${rest.accessToken}`)).status
    ).toBe(403);
    expect(
      (await request(app).get('/api/v1/admin/orders').set('Authorization', `Bearer ${del.accessToken}`)).status
    ).toBe(403);
  });

  it('enforces restaurant data isolation, unapproved menu/review hiding, delivery isolation, and customer ownership', async () => {
    const restA = await registerUser('RESTAURANT', 'ra@foodweb.app', {
      restaurantDetails: {
        restaurantName: 'Kitchen A',
        cuisineTypes: ['Indian'],
        address: { addressLine: '1 St', city: 'Blr', state: 'KA', postalCode: '560001' },
      },
    });
    const restB = await registerUser('RESTAURANT', 'rb@foodweb.app', {
      restaurantDetails: {
        restaurantName: 'Kitchen B',
        cuisineTypes: ['Italian'],
        address: { addressLine: '2 St', city: 'Blr', state: 'KA', postalCode: '560002' },
      },
    });

    // Unapproved restaurant A menu & reviews hidden from public, visible to Owner A
    expect((await request(app).get(`/api/v1/restaurants/${restA.restaurant._id}/menu`)).status).toBe(404);
    expect((await request(app).get(`/api/v1/reviews/restaurant/${restA.restaurant._id}`)).status).toBe(404);
    expect(
      (
        await request(app)
          .get(`/api/v1/restaurants/${restA.restaurant._id}/menu`)
          .set('Authorization', `Bearer ${restA.accessToken}`)
      ).status
    ).toBe(200);

    await Restaurant.findByIdAndUpdate(restA.restaurant._id, { approvalStatus: APPROVAL_STATUS.APPROVED });

    // Owner B cannot modify Owner A's restaurant
    const hijackRest = await request(app)
      .patch(`/api/v1/restaurants/${restA.restaurant._id}`)
      .set('Authorization', `Bearer ${restB.accessToken}`)
      .send({ restaurantName: 'Hacked Kitchen' });
    expect(hijackRest.status).toBe(403);

    const catA = await Category.create({ restaurantId: restA.restaurant._id, name: 'Mains' });
    const itemA = await MenuItem.create({
      restaurantId: restA.restaurant._id,
      categoryId: catA._id,
      name: 'Curry',
      price: 200,
    });

    // Owner B cannot toggle or delete Owner A's menu item
    expect(
      (
        await request(app)
          .patch(`/api/v1/menu/${itemA._id}/availability`)
          .set('Authorization', `Bearer ${restB.accessToken}`)
          .send({ availability: false })
      ).status
    ).toBe(404);

    // Customer ownership isolation
    const custA = await registerUser('CUSTOMER', 'ca@foodweb.app');
    const custB = await registerUser('CUSTOMER', 'cb@foodweb.app');

    // Customer cannot escalate own role via profile update
    await request(app)
      .patch('/api/v1/users/profile')
      .set('Authorization', `Bearer ${custA.accessToken}`)
      .send({ name: 'Cust A Updated', role: 'ADMIN' });
    const custADb = await User.findById(custA.user._id);
    expect(custADb.role).toBe(ROLES.CUSTOMER);

    const addrA = await Address.create({
      userId: custA.user._id,
      label: 'Home',
      recipientName: 'Cust A',
      phone: '9876543210',
      addressLine: '100 Feet Road',
      city: 'Blr',
      state: 'KA',
      postalCode: '560038',
    });

    // Customer B cannot modify or delete Customer A's address
    expect(
      (
        await request(app)
          .delete(`/api/v1/users/addresses/${addrA._id}`)
          .set('Authorization', `Bearer ${custB.accessToken}`)
      ).status
    ).toBe(404);

    // Order & Delivery isolation
    const delA = await registerUser('DELIVERY', 'da@foodweb.app');
    const delB = await registerUser('DELIVERY', 'db@foodweb.app');
    await User.updateMany(
      { _id: { $in: [delA.user._id, delB.user._id] } },
      { 'deliveryProfile.approvalStatus': APPROVAL_STATUS.APPROVED }
    );

    const orderA = await Order.create({
      orderNumber: 'FW-ISO-001',
      customerId: custA.user._id,
      restaurantId: restA.restaurant._id,
      deliveryPartnerId: delA.user._id,
      items: [{ menuItemId: itemA._id, name: 'Curry', basePrice: 200, quantity: 1, unitPrice: 200, lineTotal: 200 }],
      deliveryAddress: {
        recipientName: 'Cust A',
        phone: '9876543210',
        addressLine: '100 Feet Rd',
        city: 'Blr',
        state: 'KA',
        postalCode: '560038',
      },
      subtotal: 200,
      tax: 10,
      deliveryFee: 35,
      platformFee: 5,
      total: 250,
      paymentMethod: 'COD',
      orderStatus: ORDER_STATUS.READY_FOR_PICKUP,
    });

    // Customer B cannot view or cancel Customer A's order
    expect(
      (await request(app).get(`/api/v1/orders/${orderA._id}`).set('Authorization', `Bearer ${custB.accessToken}`)).status
    ).toBe(403);
    expect(
      (
        await request(app)
          .patch(`/api/v1/orders/${orderA._id}/cancel`)
          .set('Authorization', `Bearer ${custB.accessToken}`)
          .send({ reason: 'Not my order' })
      ).status
    ).toBe(404);

    // Delivery Partner B cannot update Delivery Partner A's assigned order
    expect(
      (
        await request(app)
          .patch(`/api/v1/delivery/orders/${orderA._id}/status`)
          .set('Authorization', `Bearer ${delB.accessToken}`)
          .send({ status: 'PICKED_UP' })
      ).status
    ).toBe(404);

    // Delivery Partner A receives order without customer's email address
    const delView = await request(app)
      .get(`/api/v1/orders/${orderA._id}`)
      .set('Authorization', `Bearer ${delA.accessToken}`);
    expect(delView.status).toBe(200);
    expect(delView.body.data.order.customerId.email).toBeUndefined();
    expect(delView.body.data.order.restaurantId.ownerId).toBeUndefined();
  });

  it('enforces login rate limiting after repeated failed login attempts', async () => {
    await registerUser('CUSTOMER', 'ratelimit@foodweb.app');
    process.env.FORCE_RATE_LIMIT_TEST = 'true';

    let lastStatus = 0;
    for (let i = 0; i < 12; i++) {
      const res = await request(app).post('/api/v1/auth/login').send({
        email: 'ratelimit@foodweb.app',
        password: 'WrongPassword@1',
      });
      lastStatus = res.status;
      if (lastStatus === 429) break;
    }
    expect(lastStatus).toBe(429);
  });
});
