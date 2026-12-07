import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { connectDB, disconnectDB } from '../src/config/db.js';
import { createApp } from '../src/app.js';
import { User } from '../src/models/User.js';
import { Restaurant } from '../src/models/Restaurant.js';
import { Category } from '../src/models/Category.js';
import { MenuItem } from '../src/models/MenuItem.js';
import { Cart } from '../src/models/Cart.js';
import { Coupon } from '../src/models/Coupon.js';
import { Address } from '../src/models/Address.js';
import { APPROVAL_STATUS } from '../src/utils/constants.js';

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
    Cart.deleteMany({}),
    Coupon.deleteMany({}),
    Address.deleteMany({}),
  ]);
});

describe('Phase 2: Restaurants, Menus, Cart, Pricing & Addresses', () => {
  async function registerAndGetToken(role, email, extra = {}) {
    const res = await request(app).post('/api/v1/auth/register').send({
      name: `${role} User`,
      email,
      phone: '+919800000000',
      password: 'Password@123',
      role,
      ...extra,
    });
    return { token: res.body.data.accessToken, user: res.body.data.user, restaurant: res.body.data.restaurant };
  }

  it('hides PENDING_APPROVAL restaurants from public listings and exposes APPROVED ones', async () => {
    const owner = await registerAndGetToken('RESTAURANT', 'r1@foodweb.app', {
      restaurantDetails: {
        restaurantName: 'Pending Bistro',
        cuisineTypes: ['Italian'],
        address: { addressLine: '1 Road', city: 'Bengaluru', state: 'KA', postalCode: '560001' },
      },
    });

    const list1 = await request(app).get('/api/v1/restaurants');
    expect(list1.status).toBe(200);
    expect(list1.body.data.restaurants.length).toBe(0);

    await Restaurant.findByIdAndUpdate(owner.restaurant._id, {
      approvalStatus: APPROVAL_STATUS.APPROVED,
    });

    const list2 = await request(app).get('/api/v1/restaurants?cuisine=Italian');
    expect(list2.status).toBe(200);
    expect(list2.body.data.restaurants.length).toBe(1);
    expect(list2.body.data.restaurants[0].restaurantName).toBe('Pending Bistro');
  });

  it('allows restaurant partner to CRUD categories and menu items with customizations', async () => {
    const owner = await registerAndGetToken('RESTAURANT', 'chef@foodweb.app', {
      restaurantDetails: {
        restaurantName: 'Chef Kitchen',
        cuisineTypes: ['North Indian'],
        address: { addressLine: '10 Main', city: 'Bengaluru', state: 'KA', postalCode: '560001' },
      },
    });

    const catRes = await request(app)
      .post('/api/v1/menu/categories')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ name: 'Starters', description: 'Hot appetizers' });
    expect(catRes.status).toBe(201);
    const categoryId = catRes.body.data.category._id;

    const itemRes = await request(app)
      .post('/api/v1/menu')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        categoryId,
        name: 'Paneer Tikka',
        description: 'Chargrilled cottage cheese',
        price: 240,
        foodType: 'VEG',
        customizations: [
          {
            groupName: 'Portion',
            required: true,
            maxSelections: 1,
            options: [
              { name: 'Half', priceDelta: 0 },
              { name: 'Full', priceDelta: 100 },
            ],
          },
        ],
        addOns: [{ name: 'Mint Chutney', price: 20, isVeg: true }],
      });
    expect(itemRes.status).toBe(201);
    const itemId = itemRes.body.data.item._id;

    const availRes = await request(app)
      .patch(`/api/v1/menu/${itemId}/availability`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ availability: false });
    expect(availRes.status).toBe(200);
    expect(availRes.body.data.item.availability).toBe(false);

    const delRes = await request(app)
      .delete(`/api/v1/menu/${itemId}`)
      .set('Authorization', `Bearer ${owner.token}`);
    expect(delRes.status).toBe(200);
  });

  it('enforces single-restaurant cart rule, server-side pricing, and coupons', async () => {
    const owner1 = await registerAndGetToken('RESTAURANT', 'o1@foodweb.app', {
      restaurantDetails: {
        restaurantName: 'Kitchen One',
        cuisineTypes: ['Indian'],
        address: { addressLine: '1 St', city: 'Bengaluru', state: 'KA', postalCode: '560001' },
      },
    });
    const owner2 = await registerAndGetToken('RESTAURANT', 'o2@foodweb.app', {
      restaurantDetails: {
        restaurantName: 'Kitchen Two',
        cuisineTypes: ['Pizza'],
        address: { addressLine: '2 St', city: 'Bengaluru', state: 'KA', postalCode: '560002' },
      },
    });
    await Restaurant.updateMany({}, { approvalStatus: APPROVAL_STATUS.APPROVED });

    const cat1 = await Category.create({ restaurantId: owner1.restaurant._id, name: 'Mains' });
    const cat2 = await Category.create({ restaurantId: owner2.restaurant._id, name: 'Pizzas' });

    const item1 = await MenuItem.create({
      restaurantId: owner1.restaurant._id,
      categoryId: cat1._id,
      name: 'Biryani',
      price: 300,
      customizations: [
        { groupName: 'Size', required: true, options: [{ name: 'Large', priceDelta: 50 }] },
      ],
      addOns: [{ name: 'Raita', price: 30 }],
    });
    const item2 = await MenuItem.create({
      restaurantId: owner2.restaurant._id,
      categoryId: cat2._id,
      name: 'Margherita',
      price: 250,
    });

    await Coupon.create({
      code: 'SAVE50',
      discountType: 'FLAT',
      discountValue: 50,
      minimumOrderAmount: 200,
      validUntil: new Date(Date.now() + 86400000),
      isActive: true,
    });

    const customer = await registerAndGetToken('CUSTOMER', 'cust@foodweb.app');

    // Add item1 with Size: Large (+50) and AddOn: Raita (+30) => unitPrice 380
    const add1 = await request(app)
      .post('/api/v1/cart/items')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        menuItemId: item1._id,
        quantity: 2,
        selectedCustomizations: [{ groupName: 'Size', optionName: 'Large' }],
        selectedAddOns: [{ name: 'Raita' }],
      });
    expect(add1.status).toBe(200);
    expect(add1.body.data.cart.subtotal).toBe(760);

    // Apply coupon SAVE50
    const couponRes = await request(app)
      .post('/api/v1/cart/coupon')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ code: 'SAVE50' });
    expect(couponRes.status).toBe(200);
    expect(couponRes.body.data.cart.discount).toBe(50);

    // Attempt adding from Kitchen Two without replaceCart -> 409 conflict
    const conflict = await request(app)
      .post('/api/v1/cart/items')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ menuItemId: item2._id, quantity: 1 });
    expect(conflict.status).toBe(409);
    expect(conflict.body.code).toBe('DIFFERENT_RESTAURANT');

    // Retry with replaceCart: true
    const replaced = await request(app)
      .post('/api/v1/cart/items')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ menuItemId: item2._id, quantity: 1, replaceCart: true });
    expect(replaced.status).toBe(200);
    expect(replaced.body.data.cart.subtotal).toBe(250);
  });

  it('manages customer addresses and default address switching', async () => {
    const customer = await registerAndGetToken('CUSTOMER', 'addr@foodweb.app');

    const a1 = await request(app)
      .post('/api/v1/users/addresses')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        label: 'Home',
        recipientName: 'Aarav',
        phone: '9876543210',
        addressLine: '100 Feet Road',
        city: 'Bengaluru',
        state: 'Karnataka',
        postalCode: '560038',
      });
    expect(a1.status).toBe(201);
    expect(a1.body.data.address.isDefault).toBe(true);

    const a2 = await request(app)
      .post('/api/v1/users/addresses')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({
        label: 'Work',
        recipientName: 'Aarav',
        phone: '9876543210',
        addressLine: 'MG Road Tech Park',
        city: 'Bengaluru',
        state: 'Karnataka',
        postalCode: '560001',
        isDefault: true,
      });
    expect(a2.status).toBe(201);
    expect(a2.body.data.address.isDefault).toBe(true);

    const list = await request(app)
      .get('/api/v1/users/addresses')
      .set('Authorization', `Bearer ${customer.token}`);
    expect(list.body.data.addresses.length).toBe(2);
    const defaultCount = list.body.data.addresses.filter((a) => a.isDefault).length;
    expect(defaultCount).toBe(1);
  });
});
