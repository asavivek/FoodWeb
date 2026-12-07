import http from 'http';
import express from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import {
  connectDB,
  disconnectDB,
  ensureSafeIndexes,
  getDatabaseHealth,
  runWithOptionalTransaction,
} from '../src/config/db.js';
import { setupGracefulShutdown } from '../src/server.js';
import { createApp } from '../src/app.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { env } from '../src/config/env.js';
import { User } from '../src/models/User.js';
import { Restaurant } from '../src/models/Restaurant.js';
import { Category } from '../src/models/Category.js';
import { MenuItem } from '../src/models/MenuItem.js';
import { Address } from '../src/models/Address.js';
import { Order } from '../src/models/Order.js';
import { DeliveryAssignment } from '../src/models/DeliveryAssignment.js';
import { Refund } from '../src/models/Refund.js';
import { Transaction } from '../src/models/Transaction.js';
import { APPROVAL_STATUS, ORDER_STATUS, PAYMENT_METHOD, ROLES } from '../src/utils/constants.js';

let mongod;
let mongoUri;
let app;

beforeAll(async () => {
  process.env.NODE_ENV = 'test';
  mongod = await MongoMemoryServer.create();
  mongoUri = mongod.getUri();
  await connectDB(mongoUri);
  await Promise.all([
    User.createIndexes(),
    Restaurant.createIndexes(),
    DeliveryAssignment.createIndexes(),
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
  if (mongoose.connection.readyState !== 1) {
    await connectDB(mongoUri);
  }
  await Promise.all([
    User.deleteMany({}),
    Restaurant.deleteMany({}),
    Category.deleteMany({}),
    MenuItem.deleteMany({}),
    Address.deleteMany({}),
    Order.deleteMany({}),
    DeliveryAssignment.deleteMany({}),
    Refund.deleteMany({}),
    Transaction.deleteMany({}),
  ]);
});

async function registerUser(role, email, extra = {}) {
  const res = await request(app)
    .post('/api/v1/auth/register')
    .send({
      name: `${role} User`,
      email,
      password: 'Password@123',
      phone: '9876543210',
      role,
      ...extra,
    });
  return {
    res,
    user: res.body?.data?.user,
    token: res.body?.data?.accessToken,
  };
}

describe('Phase 4 - Database Reliability & Resilience', () => {
  it('handles connection failures safely and redacts MongoDB credentials from errors', async () => {
    await disconnectDB();
    let caughtError = null;
    try {
      await connectDB('mongodb://produser:SuperSecretPass987@127.0.0.1:59999/foodweb', {
        maxRetries: 1,
        serverSelectionTimeoutMS: 250,
      });
    } catch (err) {
      caughtError = err;
    }

    expect(caughtError).toBeTruthy();
    expect(caughtError.message).not.toContain('SuperSecretPass987');
    const health = getDatabaseHealth();
    expect(health.connected).toBe(false);
    expect(health.status).toBe('DISCONNECTED');
    if (health.lastError) {
      expect(health.lastError).not.toContain('SuperSecretPass987');
    }

    // Restore connection for subsequent tests
    await connectDB(mongoUri);
  });

  it('reports HTTP 200 on /api/v1/health when connected and HTTP 503 when database is disconnected', async () => {
    const healthyRes = await request(app).get('/api/v1/health');
    expect(healthyRes.status).toBe(200);
    expect(healthyRes.body.success).toBe(true);
    expect(healthyRes.body.data.status).toBe('OK');
    expect(healthyRes.body.data.database).toBe('CONNECTED');
    expect(healthyRes.body.data.dbState.readyState).toBe(1);

    await disconnectDB();
    const degradedRes = await request(app).get('/api/v1/health');
    expect(degradedRes.status).toBe(503);
    expect(degradedRes.body.success).toBe(false);
    expect(degradedRes.body.data.status).toBe('DEGRADED');
    expect(degradedRes.body.data.database).toBe('DISCONNECTED');
    expect(degradedRes.body.data.dbState.readyState).toBe(0);

    await connectDB(mongoUri);
  });

  it('tracks Mongoose reconnection and error monitoring state cleanly', async () => {
    const before = getDatabaseHealth();
    mongoose.connection.emit('disconnected');
    mongoose.connection.emit('reconnected');
    mongoose.connection.emit(
      'error',
      new Error('Failed on mongodb+srv://admin:SecretToken@cluster0.example.mongodb.net/foodweb')
    );

    const after = getDatabaseHealth();
    expect(after.reconnectCount).toBeGreaterThanOrEqual(before.reconnectCount + 1);
    expect(after.lastDisconnectedAt).toBeTruthy();
    expect(after.lastError).toContain('mongodb+srv://<redacted>@');
    expect(after.lastError).not.toContain('SecretToken');
  });

  it('executes graceful shutdown cleanly for HTTP server and MongoDB connections', async () => {
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    expect(server.listening).toBe(true);

    const exitCodes = [];
    const shutdown = setupGracefulShutdown(server, {
      onExit: (code) => exitCodes.push(code),
    });

    await shutdown('SIGTERM');
    // Second call should be ignored while already shutting down
    await shutdown('SIGINT');

    expect(server.listening).toBe(false);
    expect(mongoose.connection.readyState).toBe(0);
    expect(exitCodes).toEqual([0]);

    await connectDB(mongoUri);
  });

  it('enforces unique database constraints to prevent duplicate assignments, refunds, restaurants, and order transactions', async () => {
    const ownerId = new mongoose.Types.ObjectId();
    const customerId = new mongoose.Types.ObjectId();
    const orderId = new mongoose.Types.ObjectId();

    await Restaurant.create({
      ownerId,
      restaurantName: 'Alpha Kitchen',
      slug: 'alpha-kitchen',
      address: {
        addressLine: '10 Main St',
        city: 'Bengaluru',
        state: 'KA',
        postalCode: '560001',
      },
    });

    await expect(
      Restaurant.create({
        ownerId,
        restaurantName: 'Beta Kitchen',
        slug: 'beta-kitchen',
        address: {
          addressLine: '11 Main St',
          city: 'Bengaluru',
          state: 'KA',
          postalCode: '560001',
        },
      })
    ).rejects.toMatchObject({ code: 11000 });

    await DeliveryAssignment.create({ orderId, assignmentStatus: 'OPEN', deliveryEarning: 40 });
    await expect(
      DeliveryAssignment.create({ orderId, assignmentStatus: 'OPEN', deliveryEarning: 45 })
    ).rejects.toMatchObject({ code: 11000 });

    await Refund.create({
      orderId,
      customerId,
      amount: 250,
      reason: 'Customer cancelled',
    });
    await expect(
      Refund.create({
        orderId,
        customerId,
        amount: 250,
        reason: 'Duplicate refund attempt',
      })
    ).rejects.toMatchObject({ code: 11000 });

    await Transaction.insertMany([
      { orderId, type: 'DELIVERY_PAYOUT', amount: 40 },
      { orderId, type: 'PLATFORM_COMMISSION', amount: 30 },
      { orderId, type: 'RESTAURANT_PAYOUT', amount: 170 },
    ]);

    await expect(
      Transaction.create({ orderId, type: 'DELIVERY_PAYOUT', amount: 40 })
    ).rejects.toMatchObject({ code: 11000 });

    // Partial filter allows multiple null-orderId transactions of same type
    await Transaction.create({ orderId: null, type: 'ORDER_PAYMENT', amount: 100 });
    await Transaction.create({ orderId: null, type: 'ORDER_PAYMENT', amount: 200 });
  });

  it('runs transactional unit of work cleanly and prevents concurrent cancel vs accept status corruption', async () => {
    const owner = await registerUser(ROLES.RESTAURANT, 'owner-atomic@test.com');
    const customer = await registerUser(ROLES.CUSTOMER, 'cust-atomic@test.com');

    const restaurant = await Restaurant.create({
      ownerId: owner.user._id,
      restaurantName: 'Atomic Spice',
      slug: 'atomic-spice',
      approvalStatus: APPROVAL_STATUS.APPROVED,
      address: {
        addressLine: '22 MG Road',
        city: 'Bengaluru',
        state: 'KA',
        postalCode: '560001',
      },
    });

    const category = await Category.create({ restaurantId: restaurant._id, name: 'Mains' });
    const dish = await MenuItem.create({
      restaurantId: restaurant._id,
      categoryId: category._id,
      name: 'Paneer Bowl',
      price: 220,
    });

    const addressRes = await request(app)
      .post('/api/v1/users/addresses')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        recipientName: 'Test Customer',
        phone: '9876543210',
        addressLine: '55 Indiranagar',
        city: 'Bengaluru',
        state: 'KA',
        postalCode: '560038',
        isDefault: true,
      });
    expect(addressRes.status).toBe(201);

    await request(app)
      .post('/api/v1/cart/items')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ menuItemId: dish._id.toString(), quantity: 2 });

    const orderRes = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        addressId: addressRes.body.data.address._id,
        paymentMethod: PAYMENT_METHOD.COD,
      });
    expect(orderRes.status).toBe(201);
    const orderId = orderRes.body.data.order._id;

    // Verify helper runs cleanly
    const txResult = await runWithOptionalTransaction(async (session) => {
      const found = await Order.findById(orderId, null, session ? { session } : {});
      return found.orderStatus;
    });
    expect(txResult).toBe(ORDER_STATUS.ORDER_PLACED);

    // Simulate concurrent restaurant accept vs reject race on ORDER_PLACED
    const [acceptRes, rejectRes] = await Promise.all([
      request(app)
        .patch(`/api/v1/restaurant/orders/${orderId}/accept`)
        .set('Authorization', `Bearer ${owner.token}`),
      request(app)
        .patch(`/api/v1/restaurant/orders/${orderId}/reject`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ reason: 'Kitchen closed' }),
    ]);

    const statuses = [acceptRes.status, rejectRes.status].sort();
    expect(statuses[0]).toBe(200);
    expect([400, 409]).toContain(statuses[1]);

    const finalOrder = await Order.findById(orderId);
    expect([ORDER_STATUS.RESTAURANT_ACCEPTED, ORDER_STATUS.RESTAURANT_REJECTED]).toContain(
      finalOrder.orderStatus
    );
    expect(finalOrder.statusHistory.length).toBe(2);
  });

  it('sanitizes transient and server MongoDB errors in errorHandler without exposing internals', async () => {
    const miniApp = express();
    miniApp.get('/network-err', (req, res, next) => {
      const err = new Error('connect ECONNREFUSED mongodb+srv://u:SecretPass@host/db');
      err.name = 'MongoNetworkError';
      next(err);
    });
    miniApp.get('/dup-err', (req, res, next) => {
      const err = new Error('E11000 duplicate key error collection');
      err.code = 11000;
      err.keyValue = { orderId: '123' };
      next(err);
    });
    miniApp.use(errorHandler);

    const prevNodeEnv = env.NODE_ENV;
    env.NODE_ENV = 'production';
    try {
      const netRes = await request(miniApp).get('/network-err');
      expect(netRes.status).toBe(503);
      expect(netRes.body.message).toBe('Database service temporarily unavailable. Please try again.');
      expect(netRes.body.message).not.toContain('SecretPass');
      expect(netRes.body.stack).toBeUndefined();

      const dupRes = await request(miniApp).get('/dup-err');
      expect(dupRes.status).toBe(409);
      expect(dupRes.body.message).toContain('orderId');
    } finally {
      env.NODE_ENV = prevNodeEnv;
    }
  });

  it('upgrades legacy non-unique indexes safely and refuses silent transaction fallback in production', async () => {
    // 1. Simulate legacy non-unique index on deliveryassignments.orderId
    await DeliveryAssignment.collection.dropIndexes().catch(() => {});
    await DeliveryAssignment.collection.createIndex({ orderId: 1 }, { name: 'orderId_1' });
    await ensureSafeIndexes([DeliveryAssignment, Refund, Restaurant, Transaction]);

    const indexesAfter = await DeliveryAssignment.collection.indexes();
    const orderIdx = indexesAfter.find((i) => JSON.stringify(i.key) === '{"orderId":1}');
    expect(orderIdx?.unique).toBe(true);

    // 2. Verify production mode never silently falls back on code-20 non-replica-set error
    const prevNodeEnv = env.NODE_ENV;
    env.NODE_ENV = 'production';
    let callbackCalls = 0;
    try {
      await expect(
        runWithOptionalTransaction(async () => {
          callbackCalls += 1;
          const err = new Error('Transaction numbers are only allowed on a replica set member or mongos');
          err.code = 20;
          throw err;
        })
      ).rejects.toMatchObject({
        statusCode: 503,
        message: 'Database replica-set transactions are required in production but unavailable.',
      });
      expect(callbackCalls).toBe(1);
    } finally {
      env.NODE_ENV = prevNodeEnv;
    }
  });
});
