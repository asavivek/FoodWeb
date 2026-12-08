import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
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
import { DeliveryAssignment } from '../src/models/DeliveryAssignment.js';
import { APPROVAL_STATUS, ORDER_STATUS, PAYMENT_METHOD, ROLES } from '../src/utils/constants.js';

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
    Address.deleteMany({}),
    Cart.deleteMany({}),
    Order.deleteMany({}),
    DeliveryAssignment.deleteMany({}),
  ]);
});

async function createUserToken(role, email, extra = {}) {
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

describe('Phase 6 - Restaurant Management, Isolation, Validation & Analytics', () => {
  it('enforces onboarding approval before opening live and protects restaurant updates from tampering or suspension', async () => {
    const owner = await createUserToken(ROLES.RESTAURANT, 'onboard@test.com');
    const admin = await User.create({
      name: 'Admin',
      email: 'admin@test.com',
      password: 'Password@123',
      phone: '9999999999',
      role: ROLES.ADMIN,
    });
    const adminLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'admin@test.com', password: 'Password@123' });
    const adminToken = adminLogin.body.data.accessToken;

    // Create restaurant profile via partner onboarding endpoint
    const createRes = await request(app)
      .post('/api/v1/restaurants')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        restaurantName: 'Bombay Canteen',
        cuisineTypes: ['Coastal', 'Indian'],
        address: {
          addressLine: '10 Kamala Mills',
          city: 'Mumbai',
          state: 'MH',
          postalCode: '400013',
        },
        minimumOrder: 150,
      });
    expect(createRes.status).toBe(201);
    const restaurant = createRes.body.data.restaurant;
    expect(restaurant.approvalStatus).toBe(APPROVAL_STATUS.PENDING_APPROVAL);
    expect(restaurant.isOpen).toBe(false);

    // Pending owner cannot open for live orders
    const openWhilePending = await request(app)
      .patch(`/api/v1/restaurants/${restaurant._id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ isOpen: true });
    expect(openWhilePending.status).toBe(403);

    // Invalid time format & javascript: URL rejected
    const badTime = await request(app)
      .patch(`/api/v1/restaurants/${restaurant._id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ operatingHours: { openTime: '25:99' } });
    expect(badTime.status).toBe(400);

    const badLogo = await request(app)
      .patch(`/api/v1/restaurants/${restaurant._id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ logo: { url: 'javascript:alert(1)' } });
    expect(badLogo.status).toBe(400);

    // Approve via Admin
    const approveRes = await request(app)
      .patch(`/api/v1/admin/restaurants/${restaurant._id}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'APPROVE' });
    expect(approveRes.status).toBe(200);

    // Now owner can open and update operating hours + delivery settings (cannot tamper commissionRate)
    const openNow = await request(app)
      .patch(`/api/v1/restaurants/${restaurant._id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        isOpen: true,
        operatingHours: { openTime: '10:00', closeTime: '22:30', daysOpen: ['Mon', 'Tue'] },
        deliverySettings: { baseFee: 25, freeDeliveryAbove: 399 },
        commissionRate: 0,
      });
    expect(openNow.status).toBe(200);
    expect(openNow.body.data.restaurant.isOpen).toBe(true);
    expect(openNow.body.data.restaurant.commissionRate).toBe(15);

    // Suspend via Admin -> blocks further profile/menu mutations & order listing
    const suspendRes = await request(app)
      .patch(`/api/v1/admin/restaurants/${restaurant._id}/suspend`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(suspendRes.status).toBe(200);

    const editWhileSuspended = await request(app)
      .patch(`/api/v1/restaurants/${restaurant._id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ isOpen: false });
    expect(editWhileSuspended.status).toBe(403);

    const ordersWhileSuspended = await request(app)
      .get('/api/v1/restaurant/orders')
      .set('Authorization', `Bearer ${owner.token}`);
    expect(ordersWhileSuspended.status).toBe(403);

    expect(admin._id).toBeTruthy();
  });

  it('validates menu categories/customizations server-side and enforces strict cross-restaurant & cross-role isolation', async () => {
    const ownerA = await createUserToken(ROLES.RESTAURANT, 'ownera@test.com', {
      restaurantDetails: {
        restaurantName: 'Owner A Kitchen',
        cuisineTypes: ['North Indian'],
        address: { addressLine: '1 A St', city: 'Bengaluru', state: 'KA', postalCode: '560001' },
      },
    });
    const ownerB = await createUserToken(ROLES.RESTAURANT, 'ownerb@test.com', {
      restaurantDetails: {
        restaurantName: 'Owner B Kitchen',
        cuisineTypes: ['Chinese'],
        address: { addressLine: '2 B St', city: 'Bengaluru', state: 'KA', postalCode: '560002' },
      },
    });
    const customer = await createUserToken(ROLES.CUSTOMER, 'cust-p6@test.com');

    await Restaurant.updateMany({}, { approvalStatus: APPROVAL_STATUS.APPROVED });

    const catA = await request(app)
      .post('/api/v1/menu/categories')
      .set('Authorization', `Bearer ${ownerA.token}`)
      .send({ name: 'Curries', displayOrder: 1 });
    expect(catA.status).toBe(201);
    const catAId = catA.body.data.category._id;

    // Duplicate customization group or maxSelections > options.length rejected
    const badCustomRes = await request(app)
      .post('/api/v1/menu')
      .set('Authorization', `Bearer ${ownerA.token}`)
      .send({
        categoryId: catAId,
        name: 'Dal Makhani',
        price: 260,
        customizations: [
          {
            groupName: 'Size',
            required: true,
            maxSelections: 3,
            options: [{ name: 'Half', priceDelta: 0 }],
          },
        ],
      });
    expect(badCustomRes.status).toBe(400);

    // Valid menu item created by Owner A
    const itemRes = await request(app)
      .post('/api/v1/menu')
      .set('Authorization', `Bearer ${ownerA.token}`)
      .send({
        categoryId: catAId,
        name: 'Dal Makhani',
        price: 260,
        foodType: 'VEG',
        customizations: [
          {
            groupName: 'Portion',
            required: true,
            maxSelections: 1,
            options: [
              { name: 'Half', priceDelta: 0 },
              { name: 'Full', priceDelta: 120 },
            ],
          },
        ],
        addOns: [{ name: 'Butter Naan', price: 45, isVeg: true }],
      });
    expect(itemRes.status).toBe(201);
    const itemAId = itemRes.body.data.item._id;

    // Cannot delete category while items exist inside it
    const delNonEmptyCat = await request(app)
      .delete(`/api/v1/menu/categories/${catAId}`)
      .set('Authorization', `Bearer ${ownerA.token}`);
    expect(delNonEmptyCat.status).toBe(400);

    // Cross-restaurant isolation: Owner B cannot mutate Owner A's restaurant, category, or menu item
    const crossUpdateRest = await request(app)
      .patch(`/api/v1/restaurants/${catA.body.data.category.restaurantId}`)
      .set('Authorization', `Bearer ${ownerB.token}`)
      .send({ restaurantName: 'Hacked' });
    expect(crossUpdateRest.status).toBe(403);

    const crossEditItem = await request(app)
      .patch(`/api/v1/menu/${itemAId}`)
      .set('Authorization', `Bearer ${ownerB.token}`)
      .send({ price: 1 });
    expect(crossEditItem.status).toBe(404);

    // Role isolation: restaurant partner cannot verify customer payment or accept delivery tasks
    const payForbidden = await request(app)
      .post('/api/v1/payments/verify')
      .set('Authorization', `Bearer ${ownerA.token}`)
      .send({
        orderId: '65c000000000000000000001',
        razorpayOrderId: 'rzp_o',
        razorpayPaymentId: 'rzp_p',
        razorpaySignature: 'sig',
      });
    expect(payForbidden.status).toBe(403);

    const deliveryForbidden = await request(app)
      .get('/api/v1/delivery/assignments')
      .set('Authorization', `Bearer ${ownerA.token}`);
    expect(deliveryForbidden.status).toBe(403);

    // Customer cannot access restaurant partner routes
    const custForbidden = await request(app)
      .get('/api/v1/restaurants/me/analytics')
      .set('Authorization', `Bearer ${customer.token}`);
    expect(custForbidden.status).toBe(403);
  });

  it('processes order prep workflow, enforces analytics from real DB orders, and reports upload status safely', async () => {
    const owner = await createUserToken(ROLES.RESTAURANT, 'analytics-owner@test.com', {
      restaurantDetails: {
        restaurantName: 'Analytics Kitchen',
        cuisineTypes: ['South Indian'],
        address: { addressLine: '9 Indiranagar', city: 'Bengaluru', state: 'KA', postalCode: '560038' },
      },
    });
    const restaurant = await Restaurant.findOne({ ownerId: owner.user._id });
    restaurant.approvalStatus = APPROVAL_STATUS.APPROVED;
    restaurant.isOpen = true;
    await restaurant.save();

    const category = await Category.create({ restaurantId: restaurant._id, name: 'Dosa' });
    const dish = await MenuItem.create({
      restaurantId: restaurant._id,
      categoryId: category._id,
      name: 'Masala Dosa',
      price: 150,
    });

    const cust = await createUserToken(ROLES.CUSTOMER, 'analytics-cust@test.com');
    const addrRes = await request(app)
      .post('/api/v1/users/addresses')
      .set('Authorization', `Bearer ${cust.token}`)
      .send({
        recipientName: 'Cust',
        phone: '9876543210',
        addressLine: '20 Road',
        city: 'Bengaluru',
        state: 'KA',
        postalCode: '560038',
      });
    const addrId = addrRes.body.data.address._id;

    // Place real COD order
    await request(app)
      .post('/api/v1/cart/items')
      .set('Authorization', `Bearer ${cust.token}`)
      .send({ menuItemId: dish._id.toString(), quantity: 2 });

    const orderRes = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${cust.token}`)
      .send({ addressId: addrId, paymentMethod: PAYMENT_METHOD.COD });
    const orderId = orderRes.body.data.order._id;

    // Invalid jump ORDER_PLACED -> READY_FOR_PICKUP rejected
    const badJump = await request(app)
      .patch(`/api/v1/restaurant/orders/${orderId}/status`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ status: ORDER_STATUS.READY_FOR_PICKUP });
    expect(badJump.status).toBe(400);

    // Proper workflow: ACCEPT -> PREPARING -> READY_FOR_PICKUP
    expect(
      (
        await request(app)
          .patch(`/api/v1/restaurant/orders/${orderId}/accept`)
          .set('Authorization', `Bearer ${owner.token}`)
      ).status
    ).toBe(200);
    expect(
      (
        await request(app)
          .patch(`/api/v1/restaurant/orders/${orderId}/status`)
          .set('Authorization', `Bearer ${owner.token}`)
          .send({ status: ORDER_STATUS.PREPARING })
      ).status
    ).toBe(200);
    expect(
      (
        await request(app)
          .patch(`/api/v1/restaurant/orders/${orderId}/status`)
          .set('Authorization', `Bearer ${owner.token}`)
          .send({ status: ORDER_STATUS.READY_FOR_PICKUP })
      ).status
    ).toBe(200);

    // Assignment created automatically
    const assignment = await DeliveryAssignment.findOne({ orderId });
    expect(assignment).toBeTruthy();

    // Mark order delivered in DB (simulating rider delivery) & verify analytics match real DB records
    await Order.findByIdAndUpdate(orderId, { orderStatus: ORDER_STATUS.DELIVERED });

    const analyticsRes = await request(app)
      .get('/api/v1/restaurants/me/analytics')
      .set('Authorization', `Bearer ${owner.token}`);
    expect(analyticsRes.status).toBe(200);
    const { summary, popularItems } = analyticsRes.body.data;
    expect(summary.completedOrders).toBe(1);
    expect(summary.totalRevenue).toBe(300);
    expect(summary.netEarnings).toBe(255); // 300 - 15% commission
    expect(summary.averageOrderValue).toBe(300);
    expect(popularItems[0]._id).toBe('Masala Dosa');

    // Cloudinary upload config status endpoint & safe 503 when unconfigured
    const prevName = env.CLOUDINARY_CLOUD_NAME;
    const prevKey = env.CLOUDINARY_API_KEY;
    const prevSecret = env.CLOUDINARY_API_SECRET;
    env.CLOUDINARY_CLOUD_NAME = '';
    env.CLOUDINARY_API_KEY = '';
    env.CLOUDINARY_API_SECRET = '';
    try {
      const statusRes = await request(app)
        .get('/api/v1/uploads/status')
        .set('Authorization', `Bearer ${owner.token}`);
      expect(statusRes.status).toBe(200);
      expect(statusRes.body.data.cloudinaryConfigured).toBe(false);

      const uploadRes = await request(app)
        .post('/api/v1/uploads/image')
        .set('Authorization', `Bearer ${owner.token}`)
        .attach('image', Buffer.from('fake-png-bytes'), {
          filename: 'dish.png',
          contentType: 'image/png',
        });
      expect(uploadRes.status).toBe(503);
    } finally {
      env.CLOUDINARY_CLOUD_NAME = prevName;
      env.CLOUDINARY_API_KEY = prevKey;
      env.CLOUDINARY_API_SECRET = prevSecret;
    }
  });
});
