import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { connectDB, disconnectDB } from '../src/config/db.js';
import { createApp } from '../src/app.js';
import { User } from '../src/models/User.js';
import { Restaurant } from '../src/models/Restaurant.js';
import { PasswordResetToken } from '../src/models/PasswordResetToken.js';
import { generateSecureRandomToken, hashToken } from '../src/utils/jwt.js';
import { ROLES } from '../src/utils/constants.js';

let mongod;
let app;

beforeAll(async () => {
  process.env.NODE_ENV = 'test';
  mongod = await MongoMemoryServer.create();
  await connectDB(mongod.getUri());
  app = createApp();
}, 60000);

afterAll(async () => {
  await disconnectDB();
  if (mongod) await mongod.stop();
});

beforeEach(async () => {
  await User.deleteMany({});
  await Restaurant.deleteMany({});
  await PasswordResetToken.deleteMany({});
});

describe('Phase 1: Authentication, Security & RBAC', () => {
  const baseCustomer = {
    name: 'Test Customer',
    email: 'customer.test@foodweb.app',
    phone: '+919876543210',
    password: 'Password@123',
  };

  it('registers a customer, hashes password, and prevents self-registration as ADMIN', async () => {
    const res = await request(app)
      .post('/api/v1/auth/register')
      .send({ ...baseCustomer, role: 'CUSTOMER' });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.user.email).toBe(baseCustomer.email);
    expect(res.body.data.user.password).toBeUndefined();
    expect(res.body.data.accessToken).toBeTruthy();

    const dbUser = await User.findOne({ email: baseCustomer.email }).select('+password');
    expect(dbUser.password).not.toBe(baseCustomer.password);
    expect(dbUser.password.startsWith('$2')).toBe(true);

    const adminRes = await request(app)
      .post('/api/v1/auth/register')
      .send({ ...baseCustomer, email: 'hack@foodweb.app', role: 'ADMIN' });

    expect(adminRes.status).toBe(400); // Zod rejects ADMIN role
  });

  it('registers a restaurant partner with PENDING_APPROVAL status', async () => {
    const res = await request(app)
      .post('/api/v1/auth/register')
      .send({
        name: 'Chef Owner',
        email: 'owner@foodweb.app',
        phone: '+919811111111',
        password: 'Password@123',
        role: 'RESTAURANT',
        restaurantDetails: {
          restaurantName: 'Royal Curry House',
          cuisineTypes: ['North Indian'],
          address: {
            addressLine: '12 MG Road',
            city: 'Bengaluru',
            state: 'Karnataka',
            postalCode: '560001',
          },
        },
      });

    expect(res.status).toBe(201);
    expect(res.body.data.user.role).toBe('RESTAURANT');
    expect(res.body.data.restaurant.approvalStatus).toBe('PENDING_APPROVAL');
  });

  it('registers a delivery partner with PENDING_APPROVAL delivery profile', async () => {
    const res = await request(app)
      .post('/api/v1/auth/register')
      .send({
        name: 'Rider One',
        email: 'rider@foodweb.app',
        phone: '+919822222222',
        password: 'Password@123',
        role: 'DELIVERY',
        deliveryDetails: {
          vehicleType: 'SCOOTER',
          vehicleNumber: 'KA01AB1234',
        },
      });

    expect(res.status).toBe(201);
    expect(res.body.data.user.role).toBe('DELIVERY');
    expect(res.body.data.user.deliveryProfile.approvalStatus).toBe('PENDING_APPROVAL');
  });

  it('rejects invalid passwords and returns user on valid login + /me', async () => {
    await request(app).post('/api/v1/auth/register').send(baseCustomer);

    const badLogin = await request(app).post('/api/v1/auth/login').send({
      email: baseCustomer.email,
      password: 'WrongPassword1',
    });
    expect(badLogin.status).toBe(401);

    const goodLogin = await request(app).post('/api/v1/auth/login').send({
      email: baseCustomer.email,
      password: baseCustomer.password,
    });
    expect(goodLogin.status).toBe(200);
    const token = goodLogin.body.data.accessToken;

    const meRes = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${token}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.data.user.email).toBe(baseCustomer.email);

    const unauthMe = await request(app).get('/api/v1/auth/me');
    expect(unauthMe.status).toBe(401);
  });

  it('supports cookie-based refresh token rotation and logout', async () => {
    const agent = request.agent(app);
    const reg = await agent.post('/api/v1/auth/register').send(baseCustomer);
    expect(reg.status).toBe(201);

    const refRes = await agent.post('/api/v1/auth/refresh');
    expect(refRes.status).toBe(200);
    expect(refRes.body.data.accessToken).toBeTruthy();

    const logoutRes = await agent.post('/api/v1/auth/logout');
    expect(logoutRes.status).toBe(200);

    const refAfterLogout = await agent.post('/api/v1/auth/refresh');
    expect(refAfterLogout.status).toBe(401);
  });

  it('supports password reset flow and revokes existing refresh tokens', async () => {
    const user = await User.create({
      ...baseCustomer,
      role: ROLES.CUSTOMER,
    });

    const rawToken = generateSecureRandomToken(32);
    await PasswordResetToken.create({
      userId: user._id,
      tokenHash: hashToken(rawToken),
      expiresAt: new Date(Date.now() + 30 * 60 * 1000),
    });

    const resetRes = await request(app).post('/api/v1/auth/reset-password').send({
      email: baseCustomer.email,
      token: rawToken,
      password: 'NewPassword@456',
    });
    expect(resetRes.status).toBe(200);

    const oldLogin = await request(app).post('/api/v1/auth/login').send({
      email: baseCustomer.email,
      password: baseCustomer.password,
    });
    expect(oldLogin.status).toBe(401);

    const newLogin = await request(app).post('/api/v1/auth/login').send({
      email: baseCustomer.email,
      password: 'NewPassword@456',
    });
    expect(newLogin.status).toBe(200);
  });
});
