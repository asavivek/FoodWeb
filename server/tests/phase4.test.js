import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { connectDB, disconnectDB } from '../src/config/db.js';
import { createApp } from '../src/app.js';
import { User } from '../src/models/User.js';
import { Restaurant } from '../src/models/Restaurant.js';
import { Category } from '../src/models/Category.js';
import { MenuItem } from '../src/models/MenuItem.js';
import { Order } from '../src/models/Order.js';
import { Coupon } from '../src/models/Coupon.js';
import { Review } from '../src/models/Review.js';
import { SupportTicket } from '../src/models/SupportTicket.js';
import { ActivityLog } from '../src/models/ActivityLog.js';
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
  await disconnectDB();
  if (mongod) await mongod.stop();
});

beforeEach(async () => {
  await Promise.all([
    User.deleteMany({}),
    Restaurant.deleteMany({}),
    Category.deleteMany({}),
    MenuItem.deleteMany({}),
    Order.deleteMany({}),
    Coupon.deleteMany({}),
    Review.deleteMany({}),
    SupportTicket.deleteMany({}),
    ActivityLog.deleteMany({}),
  ]);
});

describe('Phase 4: Admin Management, Reviews, Support & Analytics', () => {
  async function createAdminAndLogin() {
    await User.create({
      name: 'Super Admin',
      email: 'admin@foodweb.app',
      phone: '+919999999999',
      password: 'Admin@Password123',
      role: ROLES.ADMIN,
      isEmailVerified: true,
    });
    const res = await request(app).post('/api/v1/auth/login').send({
      email: 'admin@foodweb.app',
      password: 'Admin@Password123',
    });
    return res.body.data.accessToken;
  }

  it('allows admin to approve/suspend restaurants, approve delivery partners, and denies customers', async () => {
    const adminToken = await createAdminAndLogin();

    const custReg = await request(app).post('/api/v1/auth/register').send({
      name: 'Cust',
      email: 'c@foodweb.app',
      phone: '9800000010',
      password: 'Password@123',
    });
    const custToken = custReg.body.data.accessToken;

    // Customer cannot access admin routes
    const denied = await request(app)
      .get('/api/v1/admin/dashboard')
      .set('Authorization', `Bearer ${custToken}`);
    expect(denied.status).toBe(403);

    const restReg = await request(app).post('/api/v1/auth/register').send({
      name: 'Owner',
      email: 'r@foodweb.app',
      phone: '9800000011',
      password: 'Password@123',
      role: 'RESTAURANT',
      restaurantDetails: {
        restaurantName: 'Admin Test Kitchen',
        cuisineTypes: ['South Indian'],
        address: { addressLine: '1 Road', city: 'Bengaluru', state: 'KA', postalCode: '560001' },
      },
    });
    const restId = restReg.body.data.restaurant._id;

    // Approve restaurant
    const approveRes = await request(app)
      .patch(`/api/v1/admin/restaurants/${restId}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'APPROVED' });
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.data.restaurant.approvalStatus).toBe(APPROVAL_STATUS.APPROVED);

    // Suspend restaurant
    const suspendRes = await request(app)
      .patch(`/api/v1/admin/restaurants/${restId}/suspend`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(suspendRes.status).toBe(200);
    expect(suspendRes.body.data.restaurant.approvalStatus).toBe(APPROVAL_STATUS.SUSPENDED);

    // Delivery partner approval
    const riderReg = await request(app).post('/api/v1/auth/register').send({
      name: 'Rider',
      email: 'd@foodweb.app',
      phone: '9800000012',
      password: 'Password@123',
      role: 'DELIVERY',
    });
    const riderId = riderReg.body.data.user._id;
    const riderApprove = await request(app)
      .patch(`/api/v1/admin/delivery-partners/${riderId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'APPROVED' });
    expect(riderApprove.status).toBe(200);
    expect(riderApprove.body.data.partner.deliveryProfile.approvalStatus).toBe('APPROVED');
  });

  it('enforces review eligibility (delivered only, no duplicates) and computes restaurant rating', async () => {
    const custReg = await request(app).post('/api/v1/auth/register').send({
      name: 'Reviewer',
      email: 'rev@foodweb.app',
      phone: '9800000020',
      password: 'Password@123',
    });
    const custToken = custReg.body.data.accessToken;
    const custId = custReg.body.data.user._id;

    const restReg = await request(app).post('/api/v1/auth/register').send({
      name: 'Owner',
      email: 'ro@foodweb.app',
      phone: '9800000021',
      password: 'Password@123',
      role: 'RESTAURANT',
      restaurantDetails: {
        restaurantName: 'Review Cafe',
        cuisineTypes: ['Cafe'],
        address: { addressLine: '1 Road', city: 'Bengaluru', state: 'KA', postalCode: '560001' },
      },
    });
    const restId = restReg.body.data.restaurant._id;
    const cat = await Category.create({ restaurantId: restId, name: 'Coffee' });
    const item = await MenuItem.create({ restaurantId: restId, categoryId: cat._id, name: 'Latte', price: 180 });

    const order = await Order.create({
      orderNumber: 'FW-TEST-001',
      customerId: custId,
      restaurantId: restId,
      items: [{ menuItemId: item._id, name: 'Latte', basePrice: 180, quantity: 1, unitPrice: 180, lineTotal: 180 }],
      deliveryAddress: { recipientName: 'R', phone: '9800000020', addressLine: '1 St', city: 'Blr', state: 'KA', postalCode: '560001' },
      subtotal: 180,
      tax: 9,
      deliveryFee: 35,
      platformFee: 5,
      total: 229,
      paymentMethod: 'COD',
      orderStatus: ORDER_STATUS.PREPARING,
    });

    // Cannot review while PREPARING
    const earlyRev = await request(app)
      .post('/api/v1/reviews')
      .set('Authorization', `Bearer ${custToken}`)
      .send({ orderId: order._id, rating: 5, comment: 'Great!' });
    expect(earlyRev.status).toBe(400);

    // Mark DELIVERED -> review succeeds
    order.orderStatus = ORDER_STATUS.DELIVERED;
    await order.save();

    const okRev = await request(app)
      .post('/api/v1/reviews')
      .set('Authorization', `Bearer ${custToken}`)
      .send({ orderId: order._id, rating: 5, comment: 'Amazing coffee!' });
    expect(okRev.status).toBe(201);

    const updatedRest = await Restaurant.findById(restId);
    expect(updatedRest.averageRating).toBe(5);
    expect(updatedRest.totalReviews).toBe(1);

    // Duplicate review prevented
    const dupRev = await request(app)
      .post('/api/v1/reviews')
      .set('Authorization', `Bearer ${custToken}`)
      .send({ orderId: order._id, rating: 4 });
    expect(dupRev.status).toBe(409);
  });

  it('handles support tickets, admin coupons, analytics aggregations, and CSV export', async () => {
    const adminToken = await createAdminAndLogin();
    const custReg = await request(app).post('/api/v1/auth/register').send({
      name: 'Ticket User',
      email: 'ticket@foodweb.app',
      phone: '9800000030',
      password: 'Password@123',
    });
    const custToken = custReg.body.data.accessToken;

    const ticketRes = await request(app)
      .post('/api/v1/support/tickets')
      .set('Authorization', `Bearer ${custToken}`)
      .send({
        category: 'ORDER_ISSUE',
        subject: 'Missing beverage in bag',
        description: 'My order arrived without the mango lassi.',
      });
    expect(ticketRes.status).toBe(201);
    const ticketId = ticketRes.body.data.ticket._id;

    const adminTicketRes = await request(app)
      .patch(`/api/v1/admin/support/${ticketId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'RESOLVED', reply: 'Refunded ₹80 to your payment source.' });
    expect(adminTicketRes.status).toBe(200);
    expect(adminTicketRes.body.data.ticket.status).toBe('RESOLVED');

    const couponRes = await request(app)
      .post('/api/v1/admin/coupons')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        code: 'ADMIN100',
        discountType: 'FLAT',
        discountValue: 100,
        minimumOrderAmount: 400,
        validUntil: new Date(Date.now() + 86400000).toISOString(),
      });
    expect(couponRes.status).toBe(201);

    const analyticsRes = await request(app)
      .get('/api/v1/admin/analytics')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(analyticsRes.status).toBe(200);
    expect(analyticsRes.body.data.overview.totalCustomers).toBe(1);

    const exportRes = await request(app)
      .get('/api/v1/admin/export/orders')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(exportRes.status).toBe(200);
    expect(exportRes.headers['content-type']).toContain('text/csv');
  });
});
