import crypto from 'crypto';
import request from 'supertest';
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
import { Coupon } from '../src/models/Coupon.js';
import { Order } from '../src/models/Order.js';
import { Payment } from '../src/models/Payment.js';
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

beforeAll(async () => {
  process.env.NODE_ENV = 'test';
  mongod = await MongoMemoryServer.create();
  await connectDB(mongod.getUri());
  await Promise.all([Order.createIndexes(), Coupon.createIndexes()]);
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
    Coupon.deleteMany({}),
    Order.deleteMany({}),
    Payment.deleteMany({}),
  ]);
});

async function registerCustomer(email) {
  const res = await request(app).post('/api/v1/auth/register').send({
    name: 'Customer Test',
    email,
    password: 'Password@123',
    phone: '9876543210',
    role: ROLES.CUSTOMER,
  });
  return { user: res.body.data.user, token: res.body.data.accessToken };
}

async function seedKitchenFixture() {
  const owner = await User.create({
    name: 'Chef Owner',
    email: `chef-${Date.now()}-${Math.random()}@test.com`,
    password: 'Password@123',
    phone: '9988776655',
    role: ROLES.RESTAURANT,
    isEmailVerified: true,
  });

  const restaurant = await Restaurant.create({
    ownerId: owner._id,
    restaurantName: 'Spice & C++ Bowl',
    slug: `spice-bowl-${Date.now()}`,
    description: 'Authentic artisanal bowls',
    cuisineTypes: ['North Indian', 'Biryani'],
    averageRating: 4.6,
    totalReviews: 18,
    priceForTwo: 500,
    minimumOrder: 150,
    estimatedDeliveryTime: 25,
    approvalStatus: APPROVAL_STATUS.APPROVED,
    isOpen: true,
    isDeliveryAvailable: true,
    isPureVeg: false,
    address: {
      addressLine: '14 Church St',
      city: 'Bengaluru',
      state: 'KA',
      postalCode: '560001',
    },
    deliverySettings: {
      baseFee: 30,
      freeDeliveryAbove: 499,
      deliveryRadiusKm: 10,
    },
  });

  const category = await Category.create({
    restaurantId: restaurant._id,
    name: 'Signature Bowls',
    displayOrder: 1,
    isActive: true,
  });

  const customizableDish = await MenuItem.create({
    restaurantId: restaurant._id,
    categoryId: category._id,
    name: 'Smoked Paneer Biryani',
    description: 'Slow cooked biryani',
    price: 220,
    foodType: 'VEG',
    availability: true,
    customizations: [
      {
        groupName: 'Portion Size',
        required: true,
        maxSelections: 1,
        options: [
          { name: 'Regular', priceDelta: 0 },
          { name: 'Large', priceDelta: 80 },
        ],
      },
    ],
    addOns: [{ name: 'Extra Raita', price: 30, isVeg: true }],
  });

  const soldOutDish = await MenuItem.create({
    restaurantId: restaurant._id,
    categoryId: category._id,
    name: 'Sold Out Kebab',
    price: 180,
    foodType: 'NON_VEG',
    availability: false,
  });

  return { owner, restaurant, category, customizableDish, soldOutDish };
}

describe('Phase 5 - Customer Ordering Journey, Validation & Security', () => {
  it('supports discovery, regex-safe search (C++), filtering, sorting, and restaurant menu loading', async () => {
    const { restaurant, owner } = await seedKitchenFixture();

    // Closed/different cuisine restaurant
    const owner2 = await User.create({
      name: 'Owner 2',
      email: 'owner2@test.com',
      password: 'Password@123',
      phone: '9111222333',
      role: ROLES.RESTAURANT,
    });
    await Restaurant.create({
      ownerId: owner2._id,
      restaurantName: 'Green Leaf Cafe',
      slug: 'green-leaf-cafe',
      cuisineTypes: ['Healthy', 'Salads'],
      averageRating: 4.9,
      priceForTwo: 350,
      estimatedDeliveryTime: 18,
      isPureVeg: true,
      approvalStatus: APPROVAL_STATUS.APPROVED,
      address: { addressLine: '1', city: 'Mumbai', state: 'MH', postalCode: '400001' },
    });

    // Regex metacharacter search must never crash (C++)
    const regexSearchRes = await request(app).get('/api/v1/restaurants?q=C%2B%2B');
    expect(regexSearchRes.status).toBe(200);
    expect(regexSearchRes.body.data.restaurants.length).toBe(1);
    expect(regexSearchRes.body.data.restaurants[0]._id).toBe(restaurant._id.toString());

    const catalogSearchRes = await request(app).get('/api/v1/restaurants/search?q=C%2B%2B');
    expect(catalogSearchRes.status).toBe(200);
    expect(catalogSearchRes.body.data.restaurants.length).toBe(1);

    // Filter + sort check
    const vegSortedRes = await request(app).get(
      '/api/v1/restaurants?pureVeg=true&sort=deliveryTime'
    );
    expect(vegSortedRes.status).toBe(200);
    expect(vegSortedRes.body.data.restaurants.map((r) => r.slug)).toEqual(['green-leaf-cafe']);

    // Load restaurant details & categories
    const detailRes = await request(app).get(`/api/v1/restaurants/${restaurant.slug}`);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.data.categories.length).toBe(1);
    expect(detailRes.body.data.menuItems.length).toBe(2);
    expect(owner._id).toBeTruthy();
  });

  it('rejects unavailable items, invalid customizations, closed restaurants, and price tampering', async () => {
    const { restaurant, customizableDish, soldOutDish } = await seedKitchenFixture();
    const customer = await registerCustomer('cust-validation@test.com');

    // Unavailable item rejected
    const soldOutRes = await request(app)
      .post('/api/v1/cart/items')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ menuItemId: soldOutDish._id.toString(), quantity: 1 });
    expect(soldOutRes.status).toBe(404);

    // Missing required customization rejected
    const missingCustRes = await request(app)
      .post('/api/v1/cart/items')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ menuItemId: customizableDish._id.toString(), quantity: 1 });
    expect(missingCustRes.status).toBe(400);

    // Invalid customization option rejected
    const badOptRes = await request(app)
      .post('/api/v1/cart/items')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        menuItemId: customizableDish._id.toString(),
        quantity: 1,
        selectedCustomizations: [{ groupName: 'Portion Size', optionName: 'MegaFake' }],
      });
    expect(badOptRes.status).toBe(400);

    // Valid customization + attempted price tampering ignored by backend
    const validAddRes = await request(app)
      .post('/api/v1/cart/items')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        menuItemId: customizableDish._id.toString(),
        quantity: 2,
        selectedCustomizations: [{ groupName: 'Portion Size', optionName: 'Large' }],
        selectedAddOns: [{ name: 'Extra Raita' }],
        price: 1, // tamper attempt
        total: 1, // tamper attempt
      });
    expect(validAddRes.status).toBe(200);
    // 220 base + 80 Large + 30 Extra Raita = 330 each -> 660 subtotal
    expect(validAddRes.body.data.cart.subtotal).toBe(660);
    // >= 499 free delivery threshold
    expect(validAddRes.body.data.cart.deliveryFee).toBe(0);

    // Selling out the dish blocks increasing quantity
    const cartItemId = validAddRes.body.data.cart.items[0]._id;
    await MenuItem.findByIdAndUpdate(customizableDish._id, { availability: false });
    const qtyFail = await request(app)
      .patch(`/api/v1/cart/items/${cartItemId}`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ quantity: 3 });
    expect(qtyFail.status).toBe(400);

    // Closed restaurant blocks new cart additions
    await MenuItem.findByIdAndUpdate(customizableDish._id, { availability: true });
    await Restaurant.findByIdAndUpdate(restaurant._id, { isOpen: false });
    const closedRes = await request(app)
      .post('/api/v1/cart/items')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        menuItemId: customizableDish._id.toString(),
        quantity: 1,
        selectedCustomizations: [{ groupName: 'Portion Size', optionName: 'Regular' }],
      });
    expect(closedRes.status).toBe(400);
  });

  it('enforces coupon expiry, minimum order, per-user limits, address ownership, idempotent COD checkout, history, reorder, and cancellation rules', async () => {
    const { customizableDish } = await seedKitchenFixture();
    const customer = await registerCustomer('cust-journey@test.com');
    const otherCustomer = await registerCustomer('other-customer@test.com');

    // Create coupons: expired + valid once-per-user
    await Coupon.create([
      {
        code: 'EXPIRED50',
        description: 'Expired',
        discountType: 'FLAT',
        discountValue: 50,
        minimumOrderAmount: 100,
        validFrom: new Date(Date.now() - 86400000 * 10),
        validUntil: new Date(Date.now() - 86400000),
        usageLimit: 100,
        perUserLimit: 1,
        isActive: true,
      },
      {
        code: 'SAVE100',
        description: 'Flat 100 off above 300',
        discountType: 'FLAT',
        discountValue: 100,
        minimumOrderAmount: 300,
        validFrom: new Date(Date.now() - 86400000),
        validUntil: new Date(Date.now() + 86400000 * 5),
        usageLimit: 50,
        perUserLimit: 1,
        isActive: true,
      },
    ]);

    // Other user's address
    const otherAddrRes = await request(app)
      .post('/api/v1/users/addresses')
      .set('Authorization', `Bearer ${otherCustomer.token}`)
      .send({
        recipientName: 'Other User',
        phone: '9876543211',
        addressLine: '99 Other St',
        city: 'Bengaluru',
        state: 'KA',
        postalCode: '560002',
      });
    const otherAddressId = otherAddrRes.body.data.address._id;

    // Customer's own address
    const myAddrRes = await request(app)
      .post('/api/v1/users/addresses')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        recipientName: 'My Name',
        phone: '9876543210',
        addressLine: '12 Indiranagar',
        city: 'Bengaluru',
        state: 'KA',
        postalCode: '560038',
        isDefault: true,
      });
    const myAddressId = myAddrRes.body.data.address._id;

    // Add 1 Regular Biryani (220 < 300 minimum for SAVE100)
    const add1 = await request(app)
      .post('/api/v1/cart/items')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        menuItemId: customizableDish._id.toString(),
        quantity: 1,
        selectedCustomizations: [{ groupName: 'Portion Size', optionName: 'Regular' }],
      });
    expect(add1.status).toBe(200);
    const cartItemId = add1.body.data.cart.items[0]._id;

    // Expired coupon rejected
    const expiredCouponRes = await request(app)
      .post('/api/v1/cart/coupon')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ code: 'EXPIRED50' });
    expect(expiredCouponRes.status).toBe(400);

    // Below minimum order rejected
    const minCouponRes = await request(app)
      .post('/api/v1/cart/coupon')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ code: 'SAVE100' });
    expect(minCouponRes.status).toBe(400);

    // Increase quantity to 2 (440 >= 300) and apply valid coupon
    await request(app)
      .patch(`/api/v1/cart/items/${cartItemId}`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ quantity: 2 });

    const validCouponRes = await request(app)
      .post('/api/v1/cart/coupon')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ code: 'SAVE100' });
    expect(validCouponRes.status).toBe(200);
    expect(validCouponRes.body.data.cart.discount).toBe(100);

    // Address ownership check: cannot use other customer's address
    const wrongAddrOrder = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        addressId: otherAddressId,
        paymentMethod: PAYMENT_METHOD.COD,
      });
    expect(wrongAddrOrder.status).toBe(404);

    // Unconfigured Razorpay (with sandbox disabled) must be rejected instead of creating orphan unpaid orders
    const prevKeyId = env.RAZORPAY_KEY_ID;
    const prevSecret = env.RAZORPAY_KEY_SECRET;
    const prevSandbox = env.ALLOW_PAYMENT_SANDBOX;
    env.RAZORPAY_KEY_ID = '';
    env.RAZORPAY_KEY_SECRET = '';
    env.ALLOW_PAYMENT_SANDBOX = false;
    const unconfiguredRzp = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        addressId: myAddressId,
        paymentMethod: PAYMENT_METHOD.RAZORPAY,
      });
    expect(unconfiguredRzp.status).toBe(503);
    env.RAZORPAY_KEY_ID = prevKeyId;
    env.RAZORPAY_KEY_SECRET = prevSecret;
    env.ALLOW_PAYMENT_SANDBOX = prevSandbox;

    // Duplicate/idempotent COD order submission with idempotencyKey + concurrent double click
    const idemKey = 'checkout-idem-key-123456';
    const [placeA, placeB] = await Promise.all([
      request(app)
        .post('/api/v1/orders')
        .set('Authorization', `Bearer ${customer.token}`)
        .send({
          addressId: myAddressId,
          paymentMethod: PAYMENT_METHOD.COD,
          discount: 9999, // tamper ignored
          idempotencyKey: idemKey,
        }),
      request(app)
        .post('/api/v1/orders')
        .set('Authorization', `Bearer ${customer.token}`)
        .send({
          addressId: myAddressId,
          paymentMethod: PAYMENT_METHOD.COD,
          idempotencyKey: idemKey,
        }),
    ]);

    expect([200, 201]).toContain(placeA.status);
    expect([200, 201]).toContain(placeB.status);
    expect(await Order.countDocuments({ customerId: customer.user._id })).toBe(1);

    const createdOrder = placeA.body.data.order;
    expect(createdOrder.discount).toBe(100);
    // 440 - 100 = 340 taxable -> 17 GST; subtotal 440 < 499 so 30 deliveryFee; 5 platformFee => 392
    expect(createdOrder.total).toBe(392);

    // Sequential idempotency retry returns same order cleanly
    const replayRes = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        addressId: myAddressId,
        paymentMethod: PAYMENT_METHOD.COD,
        idempotencyKey: idemKey,
      });
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.data.order._id).toBe(createdOrder._id);

    // Order history & unauthorized other-customer access check
    const historyRes = await request(app)
      .get('/api/v1/orders')
      .set('Authorization', `Bearer ${customer.token}`);
    expect(historyRes.status).toBe(200);
    expect(historyRes.body.data.orders.length).toBe(1);

    const unauthView = await request(app)
      .get(`/api/v1/orders/${createdOrder._id}`)
      .set('Authorization', `Bearer ${otherCustomer.token}`);
    expect(unauthView.status).toBe(403);

    // Cancel eligible order
    const cancelRes = await request(app)
      .patch(`/api/v1/orders/${createdOrder._id}/cancel`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ reason: 'Changed my mind' });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.data.order.orderStatus).toBe(ORDER_STATUS.CANCELLED);

    // Ineligible second cancellation fails cleanly
    const secondCancel = await request(app)
      .patch(`/api/v1/orders/${createdOrder._id}/cancel`)
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ reason: 'Cancel again' });
    expect(secondCancel.status).toBe(400);

    // Reorder recomputes current MenuItem prices & verifies perUserLimit=1 rejects reusing SAVE100
    await MenuItem.findByIdAndUpdate(customizableDish._id, { price: 250 });
    const reorderRes = await request(app)
      .post(`/api/v1/orders/${createdOrder._id}/reorder`)
      .set('Authorization', `Bearer ${customer.token}`);
    expect(reorderRes.status).toBe(200);

    const cartAfterReorder = await request(app)
      .get('/api/v1/cart')
      .set('Authorization', `Bearer ${customer.token}`);
    expect(cartAfterReorder.body.data.cart.subtotal).toBe(500);

    const reuseCouponRes = await request(app)
      .post('/api/v1/cart/coupon')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ code: 'SAVE100' });
    expect(reuseCouponRes.status).toBe(400);
  });

  it('preserves cart on transaction failure and protects global coupon usageLimit under concurrent requests', async () => {
    const { customizableDish } = await seedKitchenFixture();
    const custA = await registerCustomer('race-a@test.com');
    const custB = await registerCustomer('race-b@test.com');

    await Coupon.create({
      code: 'ONLYONE',
      description: 'Single global slot coupon',
      discountType: 'FLAT',
      discountValue: 50,
      minimumOrderAmount: 200,
      validFrom: new Date(Date.now() - 86400000),
      validUntil: new Date(Date.now() + 86400000 * 5),
      usageLimit: 1,
      perUserLimit: 1,
      isActive: true,
    });

    const addrA = (
      await request(app)
        .post('/api/v1/users/addresses')
        .set('Authorization', `Bearer ${custA.token}`)
        .send({
          recipientName: 'Race A',
          phone: '9876543210',
          addressLine: '1 Road',
          city: 'Bengaluru',
          state: 'KA',
          postalCode: '560001',
        })
    ).body.data.address._id;

    const addrB = (
      await request(app)
        .post('/api/v1/users/addresses')
        .set('Authorization', `Bearer ${custB.token}`)
        .send({
          recipientName: 'Race B',
          phone: '9876543211',
          addressLine: '2 Road',
          city: 'Bengaluru',
          state: 'KA',
          postalCode: '560001',
        })
    ).body.data.address._id;

    for (const c of [custA, custB]) {
      await request(app)
        .post('/api/v1/cart/items')
        .set('Authorization', `Bearer ${c.token}`)
        .send({
          menuItemId: customizableDish._id.toString(),
          quantity: 1,
          selectedCustomizations: [{ groupName: 'Portion Size', optionName: 'Regular' }],
        });
      await request(app)
        .post('/api/v1/cart/coupon')
        .set('Authorization', `Bearer ${c.token}`)
        .send({ code: 'ONLYONE' });
    }

    // 1. Concurrent global coupon limit race -> strictly 1 succeeds, loser retains cart & coupon unchanged
    const [resA, resB] = await Promise.all([
      request(app)
        .post('/api/v1/orders')
        .set('Authorization', `Bearer ${custA.token}`)
        .send({ addressId: addrA, paymentMethod: PAYMENT_METHOD.COD }),
      request(app)
        .post('/api/v1/orders')
        .set('Authorization', `Bearer ${custB.token}`)
        .send({ addressId: addrB, paymentMethod: PAYMENT_METHOD.COD }),
    ]);

    const sorted = [resA.status, resB.status].sort();
    expect(sorted).toEqual([201, 409]);

    const loser = resA.status === 409 ? custA : custB;
    const loserCart = await Cart.findOne({ userId: loser.user._id });
    expect(loserCart.items.length).toBe(1);
    expect(loserCart.couponCode).toBe('ONLYONE');

    // 2. Remove exhausted coupon, then simulate Order.create DB failure -> rolls back & preserves cart
    await request(app)
      .delete('/api/v1/cart/coupon')
      .set('Authorization', `Bearer ${loser.token}`);

    const orderCreateSpy = vi
      .spyOn(Order, 'create')
      .mockRejectedValueOnce(new Error('Simulated DB write failure'));

    try {
      const loserAddr = resA.status === 409 ? addrA : addrB;
      const failRes = await request(app)
        .post('/api/v1/orders')
        .set('Authorization', `Bearer ${loser.token}`)
        .send({ addressId: loserAddr, paymentMethod: PAYMENT_METHOD.COD });
      expect(failRes.status).toBe(500);

      const preservedCart = await Cart.findOne({ userId: loser.user._id });
      expect(preservedCart.items.length).toBe(1);
    } finally {
      orderCreateSpy.mockRestore();
    }
  });

  it('prevents unpaid Razorpay capture, verifies webhook against exact rawBody bytes, and blocks duplicate Transactions', async () => {
    const prevKeyId = env.RAZORPAY_KEY_ID;
    const prevSecret = env.RAZORPAY_KEY_SECRET;
    const prevWebhookSecret = env.RAZORPAY_WEBHOOK_SECRET;
    env.RAZORPAY_KEY_ID = 'rzp_test_safety';
    env.RAZORPAY_KEY_SECRET = 'rzp_secret_safety_123';
    env.RAZORPAY_WEBHOOK_SECRET = 'rzp_webhook_safety_123';

    try {
      const { customizableDish } = await seedKitchenFixture();
      const customer = await registerCustomer('pay-safety@test.com');

      const addrId = (
        await request(app)
          .post('/api/v1/users/addresses')
          .set('Authorization', `Bearer ${customer.token}`)
          .send({
            recipientName: 'Pay Test',
            phone: '9876543210',
            addressLine: '12 Main Rd',
            city: 'Bengaluru',
            state: 'KA',
            postalCode: '560001',
          })
      ).body.data.address._id;

      await request(app)
        .post('/api/v1/cart/items')
        .set('Authorization', `Bearer ${customer.token}`)
        .send({
          menuItemId: customizableDish._id.toString(),
          quantity: 1,
          selectedCustomizations: [{ groupName: 'Portion Size', optionName: 'Regular' }],
        });

      const orderRes = await request(app)
        .post('/api/v1/orders')
        .set('Authorization', `Bearer ${customer.token}`)
        .send({ addressId: addrId, paymentMethod: PAYMENT_METHOD.RAZORPAY });
      expect(orderRes.status).toBe(201);
      const orderId = orderRes.body.data.order._id;

      const rzpOrderId = 'order_safety_001';
      const rzpPaymentId = 'pay_safety_001';
      await Payment.create({
        orderId,
        customerId: customer.user._id,
        provider: 'RAZORPAY',
        providerOrderId: rzpOrderId,
        amount: orderRes.body.data.order.total,
        paymentStatus: 'CREATED',
      });

      // Invalid/dismissed payment signature cannot mark order PAID
      const badVerify = await request(app)
        .post('/api/v1/payments/verify')
        .set('Authorization', `Bearer ${customer.token}`)
        .send({
          orderId,
          razorpayOrderId: rzpOrderId,
          razorpayPaymentId: rzpPaymentId,
          razorpaySignature: 'invalid_sig',
        });
      expect(badVerify.status).toBe(400);
      expect((await Order.findById(orderId)).paymentStatus).toBe(PAYMENT_STATUS.FAILED);

      // Verify rawBody webhook validation using non-compact whitespace (JSON.stringify would differ!)
      const rawWebhookString = `{  "event":  "payment.captured", "payload": { "payment": { "entity": { "id": "${rzpPaymentId}", "order_id": "${rzpOrderId}", "method": "upi" } } } }`;
      const rawWebhookSig = crypto
        .createHmac('sha256', env.RAZORPAY_WEBHOOK_SECRET)
        .update(rawWebhookString)
        .digest('hex');

      const webhookRes = await request(app)
        .post('/api/v1/payments/webhook')
        .set('Content-Type', 'application/json')
        .set('x-razorpay-signature', rawWebhookSig)
        .send(rawWebhookString);
      expect(webhookRes.status).toBe(200);
      expect((await Order.findById(orderId)).paymentStatus).toBe(PAYMENT_STATUS.PAID);

      // Duplicate /verify after PAID -> 409 and zero duplicate Transaction records
      const validSig = crypto
        .createHmac('sha256', env.RAZORPAY_KEY_SECRET)
        .update(`${rzpOrderId}|${rzpPaymentId}`)
        .digest('hex');
      const dupVerify = await request(app)
        .post('/api/v1/payments/verify')
        .set('Authorization', `Bearer ${customer.token}`)
        .send({
          orderId,
          razorpayOrderId: rzpOrderId,
          razorpayPaymentId: rzpPaymentId,
          razorpaySignature: validSig,
        });
      expect(dupVerify.status).toBe(409);
      expect(await Transaction.countDocuments({ orderId, type: 'ORDER_PAYMENT' })).toBe(1);
    } finally {
      env.RAZORPAY_KEY_ID = prevKeyId;
      env.RAZORPAY_KEY_SECRET = prevSecret;
      env.RAZORPAY_WEBHOOK_SECRET = prevWebhookSecret;
    }
  });
});
