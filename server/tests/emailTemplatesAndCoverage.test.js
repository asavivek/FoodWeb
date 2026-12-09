import crypto from 'crypto';
import mongoose from 'mongoose';
import request from 'supertest';
import nodemailer from 'nodemailer';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import { connectDB, disconnectDB } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { createApp } from '../src/app.js';
import { User } from '../src/models/User.js';
import { Restaurant } from '../src/models/Restaurant.js';
import { Category } from '../src/models/Category.js';
import { MenuItem } from '../src/models/MenuItem.js';
import { Address } from '../src/models/Address.js';
import { Cart } from '../src/models/Cart.js';
import { Order } from '../src/models/Order.js';
import { Payment } from '../src/models/Payment.js';
import { Refund } from '../src/models/Refund.js';
import { Notification } from '../src/models/Notification.js';
import { DeliveryAssignment } from '../src/models/DeliveryAssignment.js';
import { SupportTicket } from '../src/models/SupportTicket.js';
import { ActivityLog } from '../src/models/ActivityLog.js';
import { PasswordResetToken } from '../src/models/PasswordResetToken.js';
import { EmailCooldown } from '../src/models/EmailCooldown.js';
import { EMAIL_OUTBOX_STATUS, EMAIL_TEMPLATE_KEYS, EmailOutbox } from '../src/models/EmailOutbox.js';
import { getRazorpayClient } from '../src/services/razorpayService.js';
import { APPROVAL_STATUS, ORDER_STATUS, PAYMENT_METHOD, ROLES } from '../src/utils/constants.js';
import {
  ALLOWED_TEMPLATE_DATA_KEYS,
  enqueueEmail,
  processOutboxQueue,
  resetEmailWorkerState,
  sanitizeTemplateData,
  stopEmailWorker,
} from '../src/services/emailOutboxService.js';
import {
  renderPasswordResetEmail,
  renderVerificationEmail,
  resetEmailTransporter,
} from '../src/services/emailService.js';
import {
  EMAIL_BRAND,
  getSupportedEmailTemplates,
  renderEmailTemplate,
  resolveSafeEmailCtaUrl,
} from '../src/services/emailTemplates.js';

let mongod;
let app;

const TEST_OUTBOX_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

beforeAll(async () => {
  process.env.NODE_ENV = 'test';
  mongod = await MongoMemoryServer.create();
  await connectDB(mongod.getUri());
  await Promise.all([
    EmailOutbox.createIndexes(),
    EmailCooldown.createIndexes(),
    PasswordResetToken.createIndexes(),
    Order.createIndexes(),
  ]);
  app = createApp();
}, 60000);

afterAll(async () => {
  await stopEmailWorker();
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
    Refund.deleteMany({}),
    DeliveryAssignment.deleteMany({}),
    SupportTicket.deleteMany({}),
    ActivityLog.deleteMany({}),
    Notification.deleteMany({}),
    PasswordResetToken.deleteMany({}),
    EmailCooldown.deleteMany({}),
    EmailOutbox.deleteMany({}),
  ]);
  resetEmailWorkerState();
  resetEmailTransporter();
});

describe('Phase 11 Stage 3A - Branded HTML Email Templates & Security Compatibility', () => {
  const origEnv = {
    NODE_ENV: env.NODE_ENV,
    CLIENT_URL: env.CLIENT_URL,
    EMAIL_HOST: env.EMAIL_HOST,
    EMAIL_PORT: env.EMAIL_PORT,
    EMAIL_USER: env.EMAIL_USER,
    EMAIL_PASSWORD: env.EMAIL_PASSWORD,
    EMAIL_FROM: env.EMAIL_FROM,
    EMAIL_OUTBOX_ENCRYPTION_KEY: env.EMAIL_OUTBOX_ENCRYPTION_KEY,
  };

  afterEach(async () => {
    await stopEmailWorker();
    resetEmailWorkerState();
    Object.assign(env, origEnv);
    resetEmailTransporter();
    vi.restoreAllMocks();
  });

  function setupMockSmtp() {
    env.NODE_ENV = 'production';
    env.CLIENT_URL = 'https://foodweb-eight-chi.vercel.app';
    env.EMAIL_HOST = 'smtp.mailtrap.io';
    env.EMAIL_PORT = 587;
    env.EMAIL_USER = 'template-mailer';
    env.EMAIL_PASSWORD = 'template-secret-password';
    env.EMAIL_FROM = 'FoodWeb <noreply@foodweb.app>';
    env.EMAIL_OUTBOX_ENCRYPTION_KEY = TEST_OUTBOX_KEY;

    const delivered = [];
    const jsonMailer = nodemailer.createTransport({ jsonTransport: true });
    vi.spyOn(nodemailer, 'createTransport').mockImplementation(() => ({
      sendMail: async (mailOpts) => {
        const info = await jsonMailer.sendMail(mailOpts);
        delivered.push({ mailOpts, parsed: JSON.parse(info.message), messageId: info.messageId });
        return { messageId: info.messageId };
      },
    }));
    resetEmailTransporter();
    return delivered;
  }

  it('supports and renders all 11 template keys with FoodWeb branding, table layout, palette colors, and plain-text fallback', async () => {
    expect(getSupportedEmailTemplates().sort()).toEqual([...EMAIL_TEMPLATE_KEYS].sort());
    const delivered = setupMockSmtp();

    const samplePayloads = [
      {
        templateKey: 'VERIFY_EMAIL',
        recipientEmail: 'u1@example.com',
        recipientName: 'Aarav',
        subject: 'Verify your FoodWeb email address',
        sensitivePayload: { rawToken: 'verify_tok_stage3a_001' },
        expectedText: 'verify_tok_stage3a_001',
        expectedHref: 'https://foodweb-eight-chi.vercel.app/verify-email',
      },
      {
        templateKey: 'PASSWORD_RESET',
        recipientEmail: 'u2@example.com',
        recipientName: 'Aarav',
        subject: 'Reset your FoodWeb password',
        sensitivePayload: { rawToken: 'reset_tok_stage3a_002' },
        expectedText: 'reset_tok_stage3a_002',
        expectedHref: 'https://foodweb-eight-chi.vercel.app/reset-password',
      },
      {
        templateKey: 'ACCOUNT_SECURITY',
        recipientEmail: 'u3@example.com',
        recipientName: 'Meera',
        subject: 'Password Changed on FoodWeb',
        templateData: {
          title: 'Password Updated',
          message: 'Your FoodWeb password was updated from your profile.',
          eventType: 'PASSWORD_CHANGED',
          accountStatus: 'ACTIVE',
          ctaPath: '/login',
        },
        expectedText: 'PASSWORD CHANGED',
        expectedHref: 'https://foodweb-eight-chi.vercel.app/login',
      },
      {
        templateKey: 'ORDER_CONFIRMATION',
        recipientEmail: 'u4@example.com',
        recipientName: 'Rohan',
        subject: 'Order Placed',
        templateData: {
          orderId: 'ord100',
          orderNumber: 'FW-261208-001',
          restaurantName: 'Spice Garden',
          total: 420,
          paymentMethod: 'COD',
          orderStatus: 'ORDER_PLACED',
        },
        expectedText: 'FW-261208-001',
        expectedHref: 'https://foodweb-eight-chi.vercel.app/account/orders/ord100',
      },
      {
        templateKey: 'RESTAURANT_NEW_ORDER',
        recipientEmail: 'rest@example.com',
        recipientName: 'Spice Garden Owner',
        subject: 'New Incoming Order',
        templateData: {
          orderId: 'ord101',
          orderNumber: 'FW-261208-002',
          restaurantName: 'Spice Garden',
          total: 580,
          paymentMethod: 'RAZORPAY',
        },
        expectedText: 'FW-261208-002',
        expectedHref: 'https://foodweb-eight-chi.vercel.app/restaurant/orders/ord101',
      },
      {
        templateKey: 'ORDER_STATUS_UPDATE',
        recipientEmail: 'u5@example.com',
        recipientName: 'Priya',
        subject: 'Order Delivered',
        templateData: {
          orderId: 'ord102',
          orderNumber: 'FW-261208-003',
          restaurantName: 'Bella Forno',
          orderStatus: 'DELIVERED',
          total: 350,
          title: 'Order Delivered!',
          message: 'Enjoy your meal!',
        },
        expectedText: 'DELIVERED',
        expectedHref: 'https://foodweb-eight-chi.vercel.app/account/orders/ord102',
      },
      {
        templateKey: 'PAYMENT_UPDATE',
        recipientEmail: 'u6@example.com',
        recipientName: 'Kiran',
        subject: 'Payment Failed',
        templateData: {
          orderId: 'ord103',
          orderNumber: 'FW-261208-004',
          total: 799,
          paymentMethod: 'RAZORPAY',
          paymentStatus: 'FAILED',
          reason: 'Signature verification failed',
        },
        expectedText: 'Retry Payment',
        expectedHref: 'https://foodweb-eight-chi.vercel.app/account/orders/ord103',
      },
      {
        templateKey: 'REFUND_UPDATE',
        recipientEmail: 'u7@example.com',
        recipientName: 'Neha',
        subject: 'Refund Processed',
        templateData: {
          orderId: 'ord104',
          orderNumber: 'FW-261208-005',
          refundAmount: 299.5,
          paymentStatus: 'REFUNDED',
          reason: 'Cancelled prior to restaurant acceptance',
        },
        expectedText: '299.5',
        expectedHref: 'https://foodweb-eight-chi.vercel.app/account/orders/ord104',
      },
      {
        templateKey: 'PARTNER_APPROVAL',
        recipientEmail: 'partner@example.com',
        recipientName: 'Green Bowl Kitchen',
        subject: 'Restaurant Approved',
        templateData: {
          restaurantName: 'Green Bowl Kitchen',
          approvalStatus: 'APPROVED',
          title: 'Partner Approved',
          message: 'Your kitchen is now live on FoodWeb!',
          ctaPath: '/restaurant/dashboard',
        },
        expectedText: 'APPROVED',
        expectedHref: 'https://foodweb-eight-chi.vercel.app/restaurant/dashboard',
      },
      {
        templateKey: 'SUPPORT_UPDATE',
        recipientEmail: 'u8@example.com',
        recipientName: 'Vikram',
        subject: 'Support Ticket Reply',
        templateData: {
          ticketNumber: 'TKT-9F21C0',
          ticketStatus: 'IN_PROGRESS',
          orderNumber: 'FW-261208-006',
          reason: 'Support agent responded to your issue.',
          ctaPath: '/contact',
        },
        expectedText: 'TKT-9F21C0',
        expectedHref: 'https://foodweb-eight-chi.vercel.app/contact',
      },
      {
        templateKey: 'GENERIC_NOTIFICATION',
        recipientEmail: 'u9@example.com',
        recipientName: 'Ananya',
        subject: 'System Announcement',
        templateData: {
          title: 'Scheduled Maintenance Window',
          message: 'All services are running normally.',
          category: 'SYSTEM',
        },
        expectedText: 'Scheduled Maintenance Window',
        expectedHref: 'https://foodweb-eight-chi.vercel.app',
      },
    ];

    for (let i = 0; i < samplePayloads.length; i += 1) {
      const item = samplePayloads[i];
      const queued = await enqueueEmail({
        dedupeKey: `stage3a:${item.templateKey}:${i}`,
        templateKey: item.templateKey,
        recipientEmail: item.recipientEmail,
        recipientName: item.recipientName,
        subject: item.subject,
        templateData: item.templateData || {},
        sensitivePayload: item.sensitivePayload || null,
        wakeWorker: false,
      });
      expect(queued.queued).toBe(true);
    }

    const batch = await processOutboxQueue({ batchSize: 20 });
    expect(batch.sent).toBe(11);
    expect(delivered).toHaveLength(11);

    for (let i = 0; i < samplePayloads.length; i += 1) {
      const item = samplePayloads[i];
      const msg = delivered[i].parsed;

      expect(msg.subject).toBeTruthy();
      expect(msg.text).toContain('FoodWeb');
      expect(msg.text).toContain(item.expectedText);

      expect(msg.html).toContain('role="presentation"');
      expect(msg.html).toContain(EMAIL_BRAND.colors.primary);
      expect(msg.html).toContain(EMAIL_BRAND.colors.charcoal);
      expect(msg.html).toContain(EMAIL_BRAND.colors.canvas);
      expect(msg.html).toContain(EMAIL_BRAND.colors.cream);
      expect(msg.html).toContain(item.expectedHref);
      expect(msg.html).toContain('FoodWeb Technologies');
      expect(msg.html).not.toContain('undefined');
      expect(msg.html).not.toContain('null');
    }
  });

  it('preserves renderVerificationEmail & renderPasswordResetEmail signatures and handles missing optional fields cleanly', () => {
    env.NODE_ENV = 'test';
    env.CLIENT_URL = 'http://localhost:5173/';

    const verifyOut = renderVerificationEmail(
      { name: '', email: 'verify-compat@example.com' },
      'raw_verify_token_abc'
    );
    expect(verifyOut.subject).toBe('Verify your FoodWeb email address');
    expect(verifyOut.html).toContain('Hi there,');
    expect(verifyOut.html).toContain(
      'http://localhost:5173/verify-email?token=raw_verify_token_abc&amp;email=verify-compat%40example.com'
    );
    expect(verifyOut.text).toContain('raw_verify_token_abc');

    const resetOut = renderPasswordResetEmail(
      { email: 'reset-compat@example.com' },
      'raw_reset_token_xyz'
    );
    expect(resetOut.subject).toBe('Reset your FoodWeb password');
    expect(resetOut.html).toContain('Hi there,');
    expect(resetOut.html).toContain(
      'http://localhost:5173/reset-password?token=raw_reset_token_xyz&amp;email=reset-compat%40example.com'
    );
    expect(resetOut.text).toContain('raw_reset_token_xyz');

    // Sparse ORDER_CONFIRMATION renders cleanly without "undefined" or "null"
    const sparseOrder = renderEmailTemplate('ORDER_CONFIRMATION', {
      recipientName: '',
      templateData: {},
    });
    expect(sparseOrder.html).not.toContain('undefined');
    expect(sparseOrder.html).not.toContain('null');
    expect(sparseOrder.text).not.toContain('undefined');
  });

  it('escapes XSS payloads, strips header injection chars, enforces ALLOWED_TEMPLATE_DATA_KEYS types/lengths, and prevents sensitive leakage', () => {
    env.NODE_ENV = 'production';
    env.CLIENT_URL = 'https://foodweb-eight-chi.vercel.app';

    const maliciousText = `Evil <script>alert(1)</script> & <img src="x" onerror="fetch('https://bad.test')"> "quoted" 'single'`;
    const renderedSupport = renderEmailTemplate('SUPPORT_UPDATE', {
      recipientName: maliciousText,
      subject: "Ticket Reply\r\nBcc: attacker@evil.test\nX-Inject: 1",
      templateData: {
        ticketNumber: 'TKT-XSS-1',
        ticketStatus: 'IN_PROGRESS',
        title: `Update <svg onload="alert(1)">`,
        message: maliciousText,
        reason: `<a href="javascript:alert(1)">Click</a>`,
        ctaPath: '/account/support',
      },
    });

    expect(renderedSupport.subject).toBe('Ticket Reply Bcc: attacker@evil.test X-Inject: 1');
    expect(renderedSupport.subject).not.toMatch(/[\r\n]/);
    expect(renderedSupport.html).not.toContain('<script>');
    expect(renderedSupport.html).not.toContain('<img ');
    expect(renderedSupport.html).not.toContain('<svg ');
    expect(renderedSupport.html).not.toContain('href="javascript:');
    expect(renderedSupport.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(renderedSupport.html).toContain('&quot;quoted&quot; &#39;single&#39;');

    // sanitizeTemplateData validates allowlist, types, and length limits while stripping unknown sensitive fields
    const cleaned = sanitizeTemplateData({
      title: 'A'.repeat(250),
      message: 'Valid\0 message',
      total: 199.5,
      refundAmount: -50, // invalid negative number rejected
      rawToken: 'should_not_persist',
      password: 'Password@123',
      kycDocumentUrl: 'https://private.example/kyc.pdf',
      nestedObj: { secret: true },
      ctaPath: '/account/orders/123',
    });

    expect(ALLOWED_TEMPLATE_DATA_KEYS.has('ctaPath')).toBe(true);
    expect(cleaned.title).toHaveLength(200);
    expect(cleaned.message).toBe('Valid message');
    expect(cleaned.total).toBe(199.5);
    expect(cleaned.refundAmount).toBeUndefined();
    expect(cleaned.rawToken).toBeUndefined();
    expect(cleaned.password).toBeUndefined();
    expect(cleaned.kycDocumentUrl).toBeUndefined();
    expect(cleaned.nestedObj).toBeUndefined();
  });

  it('rejects unsafe CTA schemes, external origins, and marks malformed outbox templates FAILED safely without dispatch', async () => {
    const delivered = setupMockSmtp();

    for (const unsafeUrl of [
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'vbscript:msgbox(1)',
      '//evil.example/phish',
      'https://evil.example/phish',
      'http://foodweb-eight-chi.vercel.app/account',
      'https://foodweb-eight-chi.vercel.app/bad path',
    ]) {
      expect(() => resolveSafeEmailCtaUrl(unsafeUrl, { isProduction: true })).toThrow();
    }

    expect(() => renderEmailTemplate('UNKNOWN_TEMPLATE_KEY', {})).toThrow(
      /Unsupported email template key/
    );

    const badJob = await enqueueEmail({
      dedupeKey: 'stage3a:bad-cta:1',
      templateKey: 'GENERIC_NOTIFICATION',
      recipientEmail: 'badcta@example.com',
      recipientName: 'Target',
      subject: 'Bad Link Check',
      templateData: {
        title: 'Test',
        message: 'Check invalid CTA fails safely',
        ctaPath: 'javascript:alert(1)',
      },
      wakeWorker: false,
    });
    expect(badJob.queued).toBe(true);

    const tick = await processOutboxQueue();
    expect(tick.failed).toBe(1);
    expect(delivered).toHaveLength(0);

    const failedDoc = await EmailOutbox.findById(badJob.jobId).lean();
    expect(failedDoc.status).toBe(EMAIL_OUTBOX_STATUS.FAILED);
    expect(failedDoc.expiresAt).toBeInstanceOf(Date);
    expect(failedDoc.lastError).not.toContain('javascript:');
  });
});

describe('Phase 11 Stage 3B - Event Wiring, Deduplication, Isolation & Privacy', () => {
  const origEnv = {
    NODE_ENV: env.NODE_ENV,
    CLIENT_URL: env.CLIENT_URL,
    EMAIL_HOST: env.EMAIL_HOST,
    EMAIL_PORT: env.EMAIL_PORT,
    EMAIL_USER: env.EMAIL_USER,
    EMAIL_PASSWORD: env.EMAIL_PASSWORD,
    EMAIL_FROM: env.EMAIL_FROM,
    EMAIL_OUTBOX_ENCRYPTION_KEY: env.EMAIL_OUTBOX_ENCRYPTION_KEY,
    EMAIL_COOLDOWN_SECONDS: env.EMAIL_COOLDOWN_SECONDS,
    RAZORPAY_KEY_ID: env.RAZORPAY_KEY_ID,
    RAZORPAY_KEY_SECRET: env.RAZORPAY_KEY_SECRET,
    RAZORPAY_WEBHOOK_SECRET: env.RAZORPAY_WEBHOOK_SECRET,
  };

  afterEach(async () => {
    await stopEmailWorker();
    resetEmailWorkerState();
    Object.assign(env, origEnv);
    resetEmailTransporter();
    vi.restoreAllMocks();
  });

  function setupMockSmtp() {
    env.NODE_ENV = 'test';
    env.CLIENT_URL = 'https://foodweb-eight-chi.vercel.app';
    env.EMAIL_HOST = 'smtp.mailtrap.io';
    env.EMAIL_PORT = 587;
    env.EMAIL_USER = 'stage3b-mailer';
    env.EMAIL_PASSWORD = 'stage3b-secret-password';
    env.EMAIL_FROM = 'FoodWeb <noreply@foodweb.app>';
    env.EMAIL_OUTBOX_ENCRYPTION_KEY = TEST_OUTBOX_KEY;
    env.EMAIL_COOLDOWN_SECONDS = 0;

    const delivered = [];
    const jsonMailer = nodemailer.createTransport({ jsonTransport: true });
    vi.spyOn(nodemailer, 'createTransport').mockImplementation(() => ({
      sendMail: async (mailOpts) => {
        const info = await jsonMailer.sendMail(mailOpts);
        delivered.push({ mailOpts, parsed: JSON.parse(info.message), messageId: info.messageId });
        return { messageId: info.messageId };
      },
    }));
    resetEmailTransporter();
    return delivered;
  }

  async function seedEcosystem(delivered) {
    const adminUser = await User.create({
      name: 'Platform Admin',
      email: 'admin-3b@foodweb.app',
      phone: '9999900000',
      password: 'Password@123',
      role: ROLES.ADMIN,
      isEmailVerified: true,
    });
    const adminLogin = await request(app).post('/api/v1/auth/login').send({
      email: 'admin-3b@foodweb.app',
      password: 'Password@123',
    });

    const ownerReg = await request(app).post('/api/v1/auth/register').send({
      name: 'Owner Raj',
      email: 'owner-raj@foodweb.app',
      phone: '9999900001',
      password: 'Password@123',
      role: ROLES.RESTAURANT,
      restaurantDetails: {
        restaurantName: 'Biryani Junction',
        cuisineTypes: ['Indian'],
        address: { addressLine: '12 MG Road', city: 'Bengaluru', state: 'KA', postalCode: '560001' },
      },
    });
    const restaurant = await Restaurant.findOne({ ownerId: ownerReg.body.data.user._id });
    // Force restaurant.email empty to prove owner email is resolved cleanly through User(restaurant.ownerId)
    restaurant.email = '';
    await restaurant.save();

    const cat = await Category.create({ restaurantId: restaurant._id, name: 'Biryani' });
    const dish = await MenuItem.create({
      restaurantId: restaurant._id,
      categoryId: cat._id,
      name: 'Hyderabadi Biryani',
      price: 300,
    });

    const riderReg = await request(app).post('/api/v1/auth/register').send({
      name: 'Rider Kabir',
      email: 'rider-kabir@foodweb.app',
      phone: '9999900002',
      password: 'Password@123',
      role: ROLES.DELIVERY,
      deliveryDetails: {
        vehicleType: 'BIKE',
        vehicleNumber: 'KA01AB1234',
        licenseNumber: 'DL-SECRET-9988',
        aadharOrIdNumber: 'AADHAR-SECRET-7766',
      },
    });

    const custReg = await request(app).post('/api/v1/auth/register').send({
      name: 'Customer Diya',
      email: 'diya-private@customer.test',
      phone: '9876501111',
      password: 'Password@123',
      role: ROLES.CUSTOMER,
    });

    const custOtherReg = await request(app).post('/api/v1/auth/register').send({
      name: 'Other Customer',
      email: 'other-cust@customer.test',
      phone: '9876502222',
      password: 'Password@123',
      role: ROLES.CUSTOMER,
    });

    const addrRes = await request(app)
      .post('/api/v1/users/addresses')
      .set('Authorization', `Bearer ${custReg.body.data.accessToken}`)
      .send({
        recipientName: 'Diya Secret Home',
        phone: '9876501111',
        addressLine: '42 Hidden Villa Lane',
        city: 'Bengaluru',
        state: 'KA',
        postalCode: '560002',
      });

    return {
      adminToken: adminLogin.body.data.accessToken,
      ownerToken: ownerReg.body.data.accessToken,
      ownerUser: ownerReg.body.data.user,
      restaurant,
      dish,
      riderToken: riderReg.body.data.accessToken,
      riderUser: riderReg.body.data.user,
      custToken: custReg.body.data.accessToken,
      custUser: custReg.body.data.user,
      otherToken: custOtherReg.body.data.accessToken,
      addressId: addrRes.body.data.address._id,
    };
  }

  async function resetSeededOutbox(delivered) {
    // Drain any async registration verification wake ticks cleanly before isolating Stage 3B assertions
    await new Promise((r) => setTimeout(r, 30));
    await processOutboxQueue({ batchSize: 10 });
    delivered.length = 0;
    await EmailOutbox.deleteMany({});
  }

  async function placeOrder(token, addressId, dishId, paymentMethod = PAYMENT_METHOD.COD) {
    await request(app)
      .post('/api/v1/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ menuItemId: dishId.toString(), quantity: 1 });
    return request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ addressId, paymentMethod });
  }

  it('wires PARTNER_APPROVAL (restaurant & delivery approval/rejection/suspension) without leaking KYC data', async () => {
    const delivered = setupMockSmtp();
    const { adminToken, restaurant, riderUser } = await seedEcosystem();
    await resetSeededOutbox(delivered);

    // Inject private KYC document metadata on rider
    await User.findByIdAndUpdate(riderUser._id, {
      $set: {
        'deliveryProfile.documents': [
          { label: 'Driving License', url: '', publicId: 'foodweb/kyc/secret_license_doc' },
        ],
      },
    });

    const approveRestRes = await request(app)
      .patch(`/api/v1/admin/restaurants/${restaurant._id}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: APPROVAL_STATUS.APPROVED });
    expect(approveRestRes.status).toBe(200);

    const suspendRestRes = await request(app)
      .patch(`/api/v1/admin/restaurants/${restaurant._id}/suspend`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Hygiene audit required' });
    expect(suspendRestRes.status).toBe(200);

    const rejectRiderRes = await request(app)
      .patch(`/api/v1/admin/delivery-partners/${riderUser._id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: APPROVAL_STATUS.REJECTED, reason: 'Blurry license upload' });
    expect(rejectRiderRes.status).toBe(200);

    const approveRiderRes = await request(app)
      .patch(`/api/v1/admin/delivery-partners/${riderUser._id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: APPROVAL_STATUS.APPROVED });
    expect(approveRiderRes.status).toBe(200);

    await processOutboxQueue({ batchSize: 10 });
    expect(delivered).toHaveLength(4);

    // Verify restaurant emails resolved owner User.email even though restaurant.email === ''
    expect(delivered[0].mailOpts.to).toBe('owner-raj@foodweb.app');
    expect(delivered[0].parsed.html).toContain('APPROVED');
    expect(delivered[1].mailOpts.to).toBe('owner-raj@foodweb.app');
    expect(delivered[1].parsed.html).toContain('SUSPENDED');

    // Verify rider emails contain status update but ZERO KYC document publicIds or ID numbers
    expect(delivered[2].mailOpts.to).toBe('rider-kabir@foodweb.app');
    expect(delivered[2].parsed.html).toContain('REJECTED');
    expect(delivered[3].mailOpts.to).toBe('rider-kabir@foodweb.app');
    expect(delivered[3].parsed.html).toContain('APPROVED');
    for (const d of delivered) {
      expect(d.parsed.html).not.toContain('secret_license_doc');
      expect(d.parsed.html).not.toContain('DL-SECRET-9988');
      expect(d.parsed.html).not.toContain('AADHAR-SECRET-7766');
    }
  });

  it('wires RESTAURANT_NEW_ORDER (privacy-safe) & ORDER_STATUS_UPDATE (cancel, reject, deliver, fail, admin override, deduplicated)', async () => {
    const delivered = setupMockSmtp();
    const { adminToken, ownerToken, restaurant, dish, riderToken, riderUser, custToken, addressId } =
      await seedEcosystem();

    await Restaurant.findByIdAndUpdate(restaurant._id, { approvalStatus: APPROVAL_STATUS.APPROVED });
    await User.findByIdAndUpdate(riderUser._id, {
      $set: { 'deliveryProfile.approvalStatus': APPROVAL_STATUS.APPROVED },
    });
    await resetSeededOutbox(delivered);

    // 1) Order #1 -> ORDER_CONFIRMATION (customer) + RESTAURANT_NEW_ORDER (owner, no customer PII!) + customer cancel
    const ord1Res = await placeOrder(custToken, addressId, dish._id);
    expect(ord1Res.status).toBe(201);
    const ord1Id = ord1Res.body.data.order._id;

    // Duplicate cancel attempt rejected cleanly (no duplicate cancellation email)
    const cancel1 = await request(app)
      .patch(`/api/v1/orders/${ord1Id}/cancel`)
      .set('Authorization', `Bearer ${custToken}`)
      .send({ reason: 'Ordered by mistake' });
    expect(cancel1.status).toBe(200);
    const cancelReplay = await request(app)
      .patch(`/api/v1/orders/${ord1Id}/cancel`)
      .set('Authorization', `Bearer ${custToken}`)
      .send({ reason: 'Ordered by mistake again' });
    expect(cancelReplay.status).toBe(400);

    // 2) Order #2 -> restaurant rejects (ORDER_STATUS_UPDATE) + duplicate reject fails
    const ord2Res = await placeOrder(custToken, addressId, dish._id);
    const ord2Id = ord2Res.body.data.order._id;
    const rejRes = await request(app)
      .patch(`/api/v1/restaurant/orders/${ord2Id}/reject`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ reason: 'Kitchen closed early' });
    expect(rejRes.status).toBe(200);
    const rejReplay = await request(app)
      .patch(`/api/v1/restaurant/orders/${ord2Id}/reject`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ reason: 'Repeated reject' });
    expect([400, 409]).toContain(rejReplay.status);

    // 3) Order #3 -> full delivery completion -> DELIVERED (ORDER_STATUS_UPDATE)
    const ord3Res = await placeOrder(custToken, addressId, dish._id);
    const ord3Id = ord3Res.body.data.order._id;
    await request(app).patch(`/api/v1/restaurant/orders/${ord3Id}/accept`).set('Authorization', `Bearer ${ownerToken}`);
    await request(app)
      .patch(`/api/v1/restaurant/orders/${ord3Id}/status`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ status: ORDER_STATUS.PREPARING });
    await request(app)
      .patch(`/api/v1/restaurant/orders/${ord3Id}/status`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ status: ORDER_STATUS.READY_FOR_PICKUP });
    const assign3 = await DeliveryAssignment.findOne({ orderId: ord3Id });
    await request(app).post(`/api/v1/delivery/assignments/${assign3._id}/accept`).set('Authorization', `Bearer ${riderToken}`);
    await request(app)
      .patch(`/api/v1/delivery/orders/${ord3Id}/status`)
      .set('Authorization', `Bearer ${riderToken}`)
      .send({ status: ORDER_STATUS.PICKED_UP });
    await request(app)
      .patch(`/api/v1/delivery/orders/${ord3Id}/status`)
      .set('Authorization', `Bearer ${riderToken}`)
      .send({ status: ORDER_STATUS.OUT_FOR_DELIVERY });
    const delivRes = await request(app)
      .patch(`/api/v1/delivery/orders/${ord3Id}/status`)
      .set('Authorization', `Bearer ${riderToken}`)
      .send({ status: ORDER_STATUS.DELIVERED });
    expect(delivRes.status).toBe(200);

    // 4) Order #4 -> rider failDelivery (customer + restaurant owner)
    const ord4Res = await placeOrder(custToken, addressId, dish._id);
    const ord4Id = ord4Res.body.data.order._id;
    await request(app).patch(`/api/v1/restaurant/orders/${ord4Id}/accept`).set('Authorization', `Bearer ${ownerToken}`);
    await request(app)
      .patch(`/api/v1/restaurant/orders/${ord4Id}/status`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ status: ORDER_STATUS.PREPARING });
    await request(app)
      .patch(`/api/v1/restaurant/orders/${ord4Id}/status`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ status: ORDER_STATUS.READY_FOR_PICKUP });
    const assign4 = await DeliveryAssignment.findOne({ orderId: ord4Id });
    await request(app).post(`/api/v1/delivery/assignments/${assign4._id}/accept`).set('Authorization', `Bearer ${riderToken}`);
    const failRes = await request(app)
      .post(`/api/v1/delivery/orders/${ord4Id}/fail`)
      .set('Authorization', `Bearer ${riderToken}`)
      .send({ reason: 'Customer unreachable at gate' });
    expect(failRes.status).toBe(200);

    // 5) Order #5 -> Admin order override
    const ord5Res = await placeOrder(custToken, addressId, dish._id);
    const ord5Id = ord5Res.body.data.order._id;
    const adminCancelRes = await request(app)
      .patch(`/api/v1/admin/orders/${ord5Id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: ORDER_STATUS.CANCELLED, reason: 'Admin compliance cancellation' });
    expect(adminCancelRes.status).toBe(200);

    await processOutboxQueue({ batchSize: 30 });

    const outboxJobs = await EmailOutbox.find({}).lean();
    const restaurantEmails = delivered.filter((d) => d.mailOpts.to === 'owner-raj@foodweb.app');
    const customerEmails = delivered.filter((d) => d.mailOpts.to === 'diya-private@customer.test');

    // Restaurant got: 5x RESTAURANT_NEW_ORDER + 1x cancel + 1x fail = 7 emails, ZERO customer PII
    expect(restaurantEmails).toHaveLength(7);
    for (const email of restaurantEmails) {
      expect(email.parsed.html).not.toContain('diya-private@customer.test');
      expect(email.parsed.html).not.toContain('9876501111');
      expect(email.parsed.html).not.toContain('42 Hidden Villa Lane');
    }

    // Customer got: 5x ORDER_CONFIRMATION + cancel + reject + deliver + fail + admin cancel = 10 emails
    expect(customerEmails).toHaveLength(10);
    expect(outboxJobs.some((j) => j.dedupeKey === `order_status:${ord3Id}:DELIVERED`)).toBe(true);
    expect(outboxJobs.some((j) => j.dedupeKey === `order_status:${ord2Id}:RESTAURANT_REJECTED`)).toBe(true);
    expect(outboxJobs.some((j) => j.dedupeKey === `order_status:${ord5Id}:CANCELLED:admin`)).toBe(true);
  });

  it('wires PAYMENT_UPDATE & REFUND_UPDATE with shared capture dedupe, webhook retry safety, and partial/multiple refund dedupe', async () => {
    const delivered = setupMockSmtp();
    env.RAZORPAY_KEY_ID = 'rzp_test_stage3b';
    env.RAZORPAY_KEY_SECRET = 'rzp_secret_stage3b_12345';
    env.RAZORPAY_WEBHOOK_SECRET = 'rzp_webhook_secret_3b';

    const { adminToken, restaurant, dish, custToken, addressId } = await seedEcosystem();
    await Restaurant.findByIdAndUpdate(restaurant._id, { approvalStatus: APPROVAL_STATUS.APPROVED });
    await resetSeededOutbox(delivered);

    // Mock Razorpay SDK order & refund calls
    const rzpClient = getRazorpayClient();
    vi.spyOn(rzpClient.orders, 'create').mockImplementation(async ({ amount }) => ({
      id: `order_rzp_${Date.now()}`,
      amount,
      currency: 'INR',
    }));
    let refundCounter = 0;
    vi.spyOn(rzpClient.payments, 'refund').mockImplementation(async () => {
      refundCounter += 1;
      return { id: `rfnd_rzp_${refundCounter}` };
    });

    // Order A -> Payment Failure (signature mismatch + duplicate webhook retry)
    const ordFailRes = await placeOrder(custToken, addressId, dish._id, PAYMENT_METHOD.RAZORPAY);
    const ordFailId = ordFailRes.body.data.order._id;
    const payOrderFail = await request(app)
      .post('/api/v1/payments/create-order')
      .set('Authorization', `Bearer ${custToken}`)
      .send({ orderId: ordFailId });
    expect(payOrderFail.status).toBe(201);

    const badVerify = await request(app)
      .post('/api/v1/payments/verify')
      .set('Authorization', `Bearer ${custToken}`)
      .send({
        orderId: ordFailId,
        razorpayOrderId: payOrderFail.body.data.razorpayOrderId,
        razorpayPaymentId: 'pay_fail_001',
        razorpaySignature: 'invalid_sig',
      });
    expect(badVerify.status).toBe(400);

    // Order B -> Verify payment + duplicate payment.captured webhook => strictly 1 capture email via payment_captured:<orderId>
    const ordPaidRes = await placeOrder(custToken, addressId, dish._id, PAYMENT_METHOD.RAZORPAY);
    const ordPaidId = ordPaidRes.body.data.order._id;
    const ordPaidTotal = ordPaidRes.body.data.order.total;
    const payOrderOk = await request(app)
      .post('/api/v1/payments/create-order')
      .set('Authorization', `Bearer ${custToken}`)
      .send({ orderId: ordPaidId });
    const rzpOrdId = payOrderOk.body.data.razorpayOrderId;
    const rzpPayId = 'pay_success_3b_001';
    const validSig = crypto
      .createHmac('sha256', env.RAZORPAY_KEY_SECRET)
      .update(`${rzpOrdId}|${rzpPayId}`)
      .digest('hex');

    const verifyOk = await request(app)
      .post('/api/v1/payments/verify')
      .set('Authorization', `Bearer ${custToken}`)
      .send({
        orderId: ordPaidId,
        razorpayOrderId: rzpOrdId,
        razorpayPaymentId: rzpPayId,
        razorpaySignature: validSig,
      });
    expect(verifyOk.status).toBe(200);

    const captureWebhookPayload = JSON.stringify({
      event: 'payment.captured',
      payload: { payment: { entity: { id: rzpPayId, order_id: rzpOrdId, amount: Math.round(ordPaidTotal * 100), currency: 'INR' } } },
    });
    const captureSig = crypto
      .createHmac('sha256', env.RAZORPAY_WEBHOOK_SECRET)
      .update(captureWebhookPayload)
      .digest('hex');
    const webhookDup = await request(app)
      .post('/api/v1/payments/webhook')
      .set('x-razorpay-signature', captureSig)
      .set('x-razorpay-event-id', 'evt_cap_dup_1')
      .set('Content-Type', 'application/json')
      .send(captureWebhookPayload);
    expect(webhookDup.status).toBe(200);

    // Order C -> Webhook payment.failed deduped on webhook retry
    const ordWhFailRes = await placeOrder(custToken, addressId, dish._id, PAYMENT_METHOD.RAZORPAY);
    const ordWhFailId = ordWhFailRes.body.data.order._id;
    const payWhFail = await request(app)
      .post('/api/v1/payments/create-order')
      .set('Authorization', `Bearer ${custToken}`)
      .send({ orderId: ordWhFailId });
    const whFailBody = JSON.stringify({
      event: 'payment.failed',
      payload: { payment: { entity: { id: 'pay_wh_fail', order_id: payWhFail.body.data.razorpayOrderId, error_description: 'Card declined' } } },
    });
    const whFailSig = crypto
      .createHmac('sha256', env.RAZORPAY_WEBHOOK_SECRET)
      .update(whFailBody)
      .digest('hex');
    await request(app).post('/api/v1/payments/webhook').set('x-razorpay-signature', whFailSig).set('x-razorpay-event-id', 'evt_fail_1').set('Content-Type', 'application/json').send(whFailBody);
    await request(app).post('/api/v1/payments/webhook').set('x-razorpay-signature', whFailSig).set('x-razorpay-event-id', 'evt_fail_2').set('Content-Type', 'application/json').send(whFailBody);

    // Partial Refund #1 + Partial Refund #2 on Order B -> both produce distinct REFUND_UPDATE emails
    const reqRefund = await request(app)
      .post('/api/v1/payments/refund-request')
      .set('Authorization', `Bearer ${custToken}`)
      .send({ orderId: ordPaidId, amount: 100, reason: 'Missing drink item' });
    expect(reqRefund.status).toBe(201);

    const part1 = await request(app)
      .post('/api/v1/payments/refund')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ refundId: reqRefund.body.data.refund._id, amount: 100, adminNote: 'Partial #1' });
    expect(part1.status).toBe(200);

    const part2 = await request(app)
      .post('/api/v1/payments/refund')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ orderId: ordPaidId, amount: 50, adminNote: 'Partial #2' });
    expect(part2.status).toBe(200);

    // Refund webhook retry for rfnd_rzp_1 must NOT send duplicate email
    const whRefundDup = JSON.stringify({
      event: 'refund.processed',
      payload: { refund: { entity: { id: 'rfnd_rzp_1', payment_id: rzpPayId, amount: 10000 } } },
    });
    const whRefundSig = crypto
      .createHmac('sha256', env.RAZORPAY_WEBHOOK_SECRET)
      .update(whRefundDup)
      .digest('hex');
    await request(app).post('/api/v1/payments/webhook').set('x-razorpay-signature', whRefundSig).set('x-razorpay-event-id', 'evt_ref_dup_1').set('Content-Type', 'application/json').send(whRefundDup);

    // Order D -> Customer refund request + refund.failed webhook while order is REFUND_PENDING
    const ordRefFailRes = await placeOrder(custToken, addressId, dish._id, PAYMENT_METHOD.RAZORPAY);
    const ordRefFailId = ordRefFailRes.body.data.order._id;
    const payRefFailOrder = await request(app)
      .post('/api/v1/payments/create-order')
      .set('Authorization', `Bearer ${custToken}`)
      .send({ orderId: ordRefFailId });
    const rzpOrdFailRefId = payRefFailOrder.body.data.razorpayOrderId;
    const rzpPayFailRefId = 'pay_reffail_3b_001';
    const refFailSig = crypto
      .createHmac('sha256', env.RAZORPAY_KEY_SECRET)
      .update(`${rzpOrdFailRefId}|${rzpPayFailRefId}`)
      .digest('hex');
    await request(app)
      .post('/api/v1/payments/verify')
      .set('Authorization', `Bearer ${custToken}`)
      .send({
        orderId: ordRefFailId,
        razorpayOrderId: rzpOrdFailRefId,
        razorpayPaymentId: rzpPayFailRefId,
        razorpaySignature: refFailSig,
      });
    const reqFailRefund = await request(app)
      .post('/api/v1/payments/refund-request')
      .set('Authorization', `Bearer ${custToken}`)
      .send({ orderId: ordRefFailId, reason: 'Late delivery refund' });
    expect(reqFailRefund.status).toBe(201);

    // refund.failed webhook -> reverts REFUND_PENDING and sends failure REFUND_UPDATE email
    const whRefundFailBody = JSON.stringify({
      event: 'refund.failed',
      payload: { refund: { entity: { id: 'rfnd_fail_1', payment_id: rzpPayFailRefId } } },
    });
    const whRefundFailSig = crypto
      .createHmac('sha256', env.RAZORPAY_WEBHOOK_SECRET)
      .update(whRefundFailBody)
      .digest('hex');
    await request(app).post('/api/v1/payments/webhook').set('x-razorpay-signature', whRefundFailSig).set('x-razorpay-event-id', 'evt_reffail_1').set('Content-Type', 'application/json').send(whRefundFailBody);

    await processOutboxQueue({ batchSize: 30 });

    const paymentJobs = await EmailOutbox.find({ templateKey: 'PAYMENT_UPDATE' }).lean();
    expect(paymentJobs.filter((j) => j.dedupeKey === `payment_captured:${ordPaidId}`)).toHaveLength(1);
    expect(paymentJobs).toHaveLength(4); // 1 verify fail + 1 Order B capture (shared webhook) + 1 Order C webhook failure (retry deduped) + 1 Order D capture

    const refundJobs = await EmailOutbox.find({ templateKey: 'REFUND_UPDATE' }).lean();
    expect(refundJobs).toHaveLength(5); // Order B: 1 requested + partial #1 + partial #2 (webhook dup blocked); Order D: 1 requested + 1 refund.failed
    expect(refundJobs.some((j) => j.dedupeKey === 'refund_processed:rfnd_rzp_1')).toBe(true);
    expect(refundJobs.some((j) => j.dedupeKey === 'refund_processed:rfnd_rzp_2')).toBe(true);
    expect(delivered.some((d) => d.parsed.html.includes('Retry Payment'))).toBe(true);
    expect(delivered.some((d) => d.parsed.html.includes('Partial Refund Processed'))).toBe(true);
  });

  it('wires SUPPORT_UPDATE & ACCOUNT_SECURITY cleanly with strict recipient targeting, no secret leakage, and failure isolation', async () => {
    const delivered = setupMockSmtp();
    const { adminToken, custToken, custUser, otherToken, dish, addressId, restaurant } =
      await seedEcosystem();
    await Restaurant.findByIdAndUpdate(restaurant._id, { approvalStatus: APPROVAL_STATUS.APPROVED });
    await resetSeededOutbox(delivered);

    // Support ticket created & admin updates -> sent only to diya-private@customer.test (not other-cust)
    const ticketRes = await request(app)
      .post('/api/v1/support/tickets')
      .set('Authorization', `Bearer ${custToken}`)
      .send({
        category: 'ORDER_ISSUE',
        subject: 'Missing cutlery in bag',
        description: 'Order arrived cleanly but requested cutlery was missing.',
      });
    expect(ticketRes.status).toBe(201);
    const ticketId = ticketRes.body.data.ticket._id;

    const adminReplyRes = await request(app)
      .patch(`/api/v1/admin/support/${ticketId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'RESOLVED', reply: 'Issued goodwill voucher for your next order.' });
    expect(adminReplyRes.status).toBe(200);

    // Other customer cannot access or receive emails for Diya's ticket
    const stolenRead = await request(app)
      .get(`/api/v1/support/tickets/${ticketId}`)
      .set('Authorization', `Bearer ${otherToken}`);
    expect(stolenRead.status).toBe(403);

    // ACCOUNT_SECURITY -> changePassword, resetPassword, and admin account suspension
    const chgPwdRes = await request(app)
      .post('/api/v1/auth/change-password')
      .set('Authorization', `Bearer ${custToken}`)
      .send({ currentPassword: 'Password@123', newPassword: 'NewStrongPassword@456' });
    expect(chgPwdRes.status).toBe(200);

    await request(app).post('/api/v1/auth/forgot-password').send({ email: custUser.email });
    const resetJob = await EmailOutbox.findOne({ templateKey: 'PASSWORD_RESET' }).lean();
    expect(resetJob).toBeTruthy();

    await processOutboxQueue({ batchSize: 10 });
    const resetEmail = delivered.find((d) => d.mailOpts.to === custUser.email && d.parsed.text.includes('/reset-password'));
    const resetTokenParam = new URL(resetEmail.parsed.text.match(/https?:\/\/\S+reset-password\S+/)[0]).searchParams.get('token');

    const resetDoneRes = await request(app).post('/api/v1/auth/reset-password').send({
      email: custUser.email,
      token: resetTokenParam,
      password: 'FinalResetPassword@789',
    });
    expect(resetDoneRes.status).toBe(200);

    const resetAudit = await ActivityLog.findOne({
      action: 'PASSWORD_RESET_COMPLETED',
      targetId: custUser._id.toString(),
    }).lean();
    expect(resetAudit).toBeTruthy();
    expect(resetAudit.actorId?.toString()).toBe(custUser._id.toString());
    expect(resetAudit.actorRole).toBe(ROLES.CUSTOMER);

    const suspRes = await request(app)
      .patch(`/api/v1/admin/users/${custUser._id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ accountStatus: 'SUSPENDED' });
    expect(suspRes.status).toBe(200);

    await processOutboxQueue({ batchSize: 10 });

    const supportJobs = await EmailOutbox.find({ templateKey: 'SUPPORT_UPDATE' }).lean();
    expect(supportJobs).toHaveLength(2);
    expect(supportJobs.every((j) => j.recipientEmail === 'diya-private@customer.test')).toBe(true);
    expect(await EmailOutbox.countDocuments({ recipientEmail: 'other-cust@customer.test' })).toBe(0);

    const secJobs = await EmailOutbox.find({ templateKey: 'ACCOUNT_SECURITY' }).lean();
    expect(secJobs).toHaveLength(3);
    const nonResetEmails = delivered.filter(
      (d) => !d.parsed.subject.includes('Reset your FoodWeb password')
    );
    for (const d of nonResetEmails) {
      expect(d.parsed.html).not.toContain('NewStrongPassword@456');
      expect(d.parsed.html).not.toContain('FinalResetPassword@789');
      expect(d.parsed.html).not.toContain(resetTokenParam);
    }

    // Notification.create + EmailOutbox.create outage must NOT break committed order; SMTP unconfigured stays PENDING; DB transaction abort sends 0 emails
    vi.spyOn(Notification, 'create').mockRejectedValueOnce(new Error('In-app DB failure'));
    vi.spyOn(EmailOutbox, 'create').mockRejectedValueOnce(new Error('Outbox DB failure'));
    const resilientOrder = await placeOrder(otherToken, addressId, dish._id);
    // Customer Diya's address isn't owned by otherToken, so seed an address for otherToken first
    expect(resilientOrder.status).toBe(404); // failed business check sends zero emails!
    expect(await EmailOutbox.countDocuments({ recipientEmail: 'other-cust@customer.test' })).toBe(0);

    vi.restoreAllMocks();
    const otherAddr = await request(app)
      .post('/api/v1/users/addresses')
      .set('Authorization', `Bearer ${otherToken}`)
      .send({
        recipientName: 'Other Home',
        phone: '9876502222',
        addressLine: '99 Second Ave',
        city: 'Bengaluru',
        state: 'KA',
        postalCode: '560003',
      });
    vi.spyOn(Notification, 'create').mockRejectedValue(new Error('In-app outage'));
    vi.spyOn(EmailOutbox, 'create').mockRejectedValue(new Error('Outbox outage'));
    const okDuringOutage = await placeOrder(otherToken, otherAddr.body.data.address._id, dish._id);
    expect(okDuringOutage.status).toBe(201);
    expect(await Order.findById(okDuringOutage.body.data.order._id)).toBeTruthy();
    vi.restoreAllMocks();

    // Unconfigured SMTP keeps newly wired Stage 3B jobs safely PENDING (attempts: 0, expiresAt: null)
    env.EMAIL_HOST = '';
    env.EMAIL_USER = '';
    env.EMAIL_PASSWORD = '';
    const unconfTicket = await request(app)
      .post('/api/v1/support/tickets')
      .set('Authorization', `Bearer ${otherToken}`)
      .send({
        category: 'OTHER',
        subject: 'Pending SMTP ticket test',
        description: 'Testing SMTP unconfigured stays pending without errors.',
      });
    expect(unconfTicket.status).toBe(201);
    const pendingTicketJob = await EmailOutbox.findOne({
      dedupeKey: `support_created:${unconfTicket.body.data.ticket._id}`,
    }).lean();
    expect(pendingTicketJob.status).toBe(EMAIL_OUTBOX_STATUS.PENDING);
    expect(pendingTicketJob.attempts).toBe(0);
    expect(pendingTicketJob.expiresAt).toBeNull();
  });

  it('enforces transition guards, dedupe fallbacks, support replies, and post-commit restaurant lookup resilience', async () => {
    const delivered = setupMockSmtp();
    const {
      adminToken,
      ownerUser,
      restaurant,
      riderToken,
      riderUser,
      custToken,
      custUser,
    } = await seedEcosystem();
    await resetSeededOutbox(delivered);

    // 1. Repeated same-status admin actions must only enqueue once per genuine transition
    const approve1 = await request(app)
      .patch(`/api/v1/admin/restaurants/${restaurant._id}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: APPROVAL_STATUS.APPROVED });
    const approve2 = await request(app)
      .patch(`/api/v1/admin/restaurants/${restaurant._id}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: APPROVAL_STATUS.APPROVED });
    expect(approve1.status).toBe(200);
    expect(approve2.status).toBe(200);

    const suspRest1 = await request(app)
      .patch(`/api/v1/admin/restaurants/${restaurant._id}/suspend`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Temporary audit hold' });
    const suspRest2 = await request(app)
      .patch(`/api/v1/admin/restaurants/${restaurant._id}/suspend`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Temporary audit hold' });
    expect(suspRest1.status).toBe(200);
    expect(suspRest2.status).toBe(200);

    const riderApp1 = await request(app)
      .patch(`/api/v1/admin/delivery-partners/${riderUser._id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: APPROVAL_STATUS.APPROVED });
    const riderApp2 = await request(app)
      .patch(`/api/v1/admin/delivery-partners/${riderUser._id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: APPROVAL_STATUS.APPROVED });
    expect(riderApp1.status).toBe(200);
    expect(riderApp2.status).toBe(200);

    const userStat1 = await request(app)
      .patch(`/api/v1/admin/users/${custUser._id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ accountStatus: 'SUSPENDED' });
    const userStat2 = await request(app)
      .patch(`/api/v1/admin/users/${custUser._id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ accountStatus: 'SUSPENDED' });
    expect(userStat1.status).toBe(200);
    expect(userStat2.status).toBe(200);

    // Reactivate customer for subsequent flow
    await request(app)
      .patch(`/api/v1/admin/users/${custUser._id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ accountStatus: 'ACTIVE' });

    expect(
      await EmailOutbox.countDocuments({
        recipientEmail: ownerUser.email,
        templateKey: 'PARTNER_APPROVAL',
      })
    ).toBe(2); // 1 APPROVED + 1 SUSPENDED (not 4)
    expect(
      await EmailOutbox.countDocuments({
        recipientEmail: riderUser.email,
        templateKey: 'PARTNER_APPROVAL',
      })
    ).toBe(1);
    expect(
      await EmailOutbox.countDocuments({
        recipientEmail: custUser.email,
        templateKey: 'ACCOUNT_SECURITY',
      })
    ).toBe(2); // 1 SUSPENDED + 1 ACTIVE

    // Unsuspend restaurant for ordering
    await Restaurant.findByIdAndUpdate(restaurant._id, {
      approvalStatus: APPROVAL_STATUS.APPROVED,
    });

    // 2. Repeated invalid payment signatures must create exactly 1 Notification and 1 EmailOutbox job
    env.RAZORPAY_KEY_ID = 'rzp_test_guard_key';
    env.RAZORPAY_KEY_SECRET = 'rzp_test_guard_secret';
    const baseItem = {
      menuItemId: new mongoose.Types.ObjectId(),
      name: 'Thali',
      basePrice: 250,
      quantity: 1,
      unitPrice: 250,
      lineTotal: 250,
    };
    const baseAddress = {
      recipientName: 'Customer Guard',
      phone: '9876543210',
      addressLine: '10 Residency Rd',
      city: 'Bengaluru',
      state: 'KA',
      postalCode: '560025',
    };
    const failOrder = await Order.create({
      orderNumber: 'FW-GUARD-PAY-1',
      customerId: custUser._id,
      restaurantId: restaurant._id,
      items: [baseItem],
      subtotal: 250,
      deliveryFee: 30,
      tax: 12.5,
      total: 292.5,
      paymentMethod: PAYMENT_METHOD.RAZORPAY,
      paymentStatus: 'PENDING',
      orderStatus: ORDER_STATUS.ORDER_PLACED,
      deliveryAddress: baseAddress,
    });
    const failPayDoc = await Payment.create({
      orderId: failOrder._id,
      customerId: custUser._id,
      provider: 'RAZORPAY',
      providerOrderId: 'order_guard_123',
      amount: 292.5,
      currency: 'INR',
      paymentStatus: 'CREATED',
    });

    const badVerifyPayload = {
      orderId: failOrder._id.toString(),
      razorpayOrderId: 'order_guard_123',
      razorpayPaymentId: 'pay_bad_sig_1',
      razorpaySignature: 'invalid_sig_000',
    };
    const badVerify1 = await request(app)
      .post('/api/v1/payments/verify')
      .set('Authorization', `Bearer ${custToken}`)
      .send(badVerifyPayload);
    const badVerify2 = await request(app)
      .post('/api/v1/payments/verify')
      .set('Authorization', `Bearer ${custToken}`)
      .send(badVerifyPayload);
    expect(badVerify1.status).toBe(400);
    expect(badVerify2.status).toBe(400);

    expect(
      await Notification.countDocuments({
        userId: custUser._id,
        relatedOrderId: failOrder._id,
        title: 'Payment Failed',
      })
    ).toBe(1);
    expect(
      await EmailOutbox.countDocuments({
        dedupeKey: `payment_failed:${failPayDoc._id.toString()}`,
      })
    ).toBe(1);

    // 3. Non-Razorpay partial refunds (:part:1, :part:2) and Refund REJECT branch
    env.RAZORPAY_KEY_ID = '';
    env.RAZORPAY_KEY_SECRET = '';
    const codOrder = await Order.create({
      orderNumber: 'FW-GUARD-COD-2',
      customerId: custUser._id,
      restaurantId: restaurant._id,
      items: [{ ...baseItem, basePrice: 300, unitPrice: 300, lineTotal: 300 }],
      subtotal: 300,
      deliveryFee: 0,
      tax: 0,
      total: 300,
      paymentMethod: PAYMENT_METHOD.COD,
      paymentStatus: 'PAID',
      orderStatus: ORDER_STATUS.DELIVERED,
      deliveryAddress: baseAddress,
    });
    await Payment.create({
      orderId: codOrder._id,
      customerId: custUser._id,
      provider: 'COD',
      providerOrderId: 'cod_guard_2',
      amount: 300,
      currency: 'INR',
      paymentStatus: 'CAPTURED',
    });

    const pRef1 = await request(app)
      .post('/api/v1/payments/refund')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ orderId: codOrder._id.toString(), amount: 100, adminNote: 'Missing item 1' });
    const pRef2 = await request(app)
      .post('/api/v1/payments/refund')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ orderId: codOrder._id.toString(), amount: 50, adminNote: 'Missing item 2' });
    expect(pRef1.status).toBe(200);
    expect(pRef2.status).toBe(200);

    const codRefundId = pRef1.body.data.refund._id;
    expect(
      await EmailOutbox.findOne({ dedupeKey: `refund_processed:${codRefundId}:part:1` }).lean()
    ).toBeTruthy();
    expect(
      await EmailOutbox.findOne({ dedupeKey: `refund_processed:${codRefundId}:part:2` }).lean()
    ).toBeTruthy();

    // Pending refund request on a separate paid order rejected via processRefund REJECT branch
    const rejectOrder = await Order.create({
      orderNumber: 'FW-GUARD-REJ-3',
      customerId: custUser._id,
      restaurantId: restaurant._id,
      items: [{ ...baseItem, basePrice: 180, unitPrice: 180, lineTotal: 180 }],
      subtotal: 180,
      deliveryFee: 0,
      tax: 0,
      total: 180,
      paymentMethod: PAYMENT_METHOD.COD,
      paymentStatus: 'PAID',
      orderStatus: ORDER_STATUS.DELIVERED,
      deliveryAddress: baseAddress,
    });
    const pendingRefund = await Refund.create({
      orderId: rejectOrder._id,
      customerId: custUser._id,
      amount: 50,
      refundType: 'PARTIAL',
      reason: 'Duplicate complaint',
      status: 'PENDING',
    });
    const rejectRes = await request(app)
      .post('/api/v1/payments/refund')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        refundId: pendingRefund._id.toString(),
        action: 'REJECT',
        adminNote: 'Not eligible under refund policy.',
      });
    expect(rejectRes.status).toBe(200);
    expect(
      await EmailOutbox.countDocuments({
        dedupeKey: { $regex: `^refund_rejected:${pendingRefund._id.toString()}:` },
      })
    ).toBe(1);

    // 4. Support ticket priority-only / same-status guard & /support/tickets/:id/reply bidirectional emails
    const tktRes = await request(app)
      .post('/api/v1/support/tickets')
      .set('Authorization', `Bearer ${custToken}`)
      .send({
        category: 'ORDER_ISSUE',
        orderId: codOrder._id.toString(),
        subject: 'Packaging feedback',
        description: 'Container lid was loose.',
      });
    expect(tktRes.status).toBe(201);
    const tktId = tktRes.body.data.ticket._id;

    // Priority-only / same-status admin patch without reply should NOT enqueue email
    const prioOnlyRes = await request(app)
      .patch(`/api/v1/admin/support/${tktId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'OPEN', priority: 'HIGH' });
    expect(prioOnlyRes.status).toBe(200);
    expect(
      await EmailOutbox.countDocuments({
        recipientEmail: custUser.email,
        templateKey: 'SUPPORT_UPDATE',
      })
    ).toBe(1); // Only the initial support_created email

    // Admin reply via /support/tickets/:id/reply notifies owner & assigns admin
    const adminReply = await request(app)
      .post(`/api/v1/support/tickets/${tktId}/reply`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ message: 'We have flagged this packaging issue with the kitchen.' });
    expect(adminReply.status).toBe(200);
    expect(
      await EmailOutbox.countDocuments({
        recipientEmail: custUser.email,
        templateKey: 'SUPPORT_UPDATE',
      })
    ).toBe(2);

    // Customer reply via /support/tickets/:id/reply notifies assigned admin
    const custReply = await request(app)
      .post(`/api/v1/support/tickets/${tktId}/reply`)
      .set('Authorization', `Bearer ${custToken}`)
      .send({ message: 'Thank you for checking quickly!' });
    expect(custReply.status).toBe(200);
    expect(
      await EmailOutbox.countDocuments({
        recipientEmail: 'admin-3b@foodweb.app',
        templateKey: 'SUPPORT_UPDATE',
      })
    ).toBe(1);

    // 5. Post-commit Restaurant.findById failure in cancelOrder & failDelivery must NOT break 200 response
    const cancelableOrder = await Order.create({
      orderNumber: 'FW-GUARD-CAN-3',
      customerId: custUser._id,
      restaurantId: restaurant._id,
      items: [{ ...baseItem, basePrice: 200, unitPrice: 200, lineTotal: 200 }],
      subtotal: 200,
      deliveryFee: 0,
      tax: 0,
      total: 200,
      paymentMethod: PAYMENT_METHOD.COD,
      paymentStatus: 'PENDING',
      orderStatus: ORDER_STATUS.ORDER_PLACED,
      deliveryAddress: baseAddress,
    });
    vi.spyOn(Restaurant, 'findById').mockRejectedValueOnce(new Error('Restaurant lookup outage'));
    const cancelRes = await request(app)
      .patch(`/api/v1/orders/${cancelableOrder._id}/cancel`)
      .set('Authorization', `Bearer ${custToken}`)
      .send({ reason: 'Changed my mind' });
    expect(cancelRes.status).toBe(200);
    expect(
      await EmailOutbox.findOne({
        dedupeKey: `order_status:${cancelableOrder._id.toString()}:CANCELLED:customer`,
      }).lean()
    ).toBeTruthy();

    const deliveryFailOrder = await Order.create({
      orderNumber: 'FW-GUARD-DEL-4',
      customerId: custUser._id,
      restaurantId: restaurant._id,
      deliveryPartnerId: riderUser._id,
      items: [{ ...baseItem, basePrice: 220, unitPrice: 220, lineTotal: 220 }],
      subtotal: 220,
      deliveryFee: 0,
      tax: 0,
      total: 220,
      paymentMethod: PAYMENT_METHOD.COD,
      paymentStatus: 'PENDING',
      orderStatus: ORDER_STATUS.OUT_FOR_DELIVERY,
      deliveryAddress: baseAddress,
    });
    await DeliveryAssignment.create({
      orderId: deliveryFailOrder._id,
      deliveryPartnerId: riderUser._id,
      assignmentStatus: 'OUT_FOR_DELIVERY',
      acceptedAt: new Date(),
    });
    vi.spyOn(Restaurant, 'findById').mockReturnValueOnce({
      select: vi.fn().mockRejectedValueOnce(new Error('Restaurant lookup outage')),
    });
    const failDelRes = await request(app)
      .post(`/api/v1/delivery/orders/${deliveryFailOrder._id}/fail`)
      .set('Authorization', `Bearer ${riderToken}`)
      .send({ reason: 'Gate locked and unreachable' });
    expect(failDelRes.status).toBe(200);
    expect(
      await EmailOutbox.findOne({
        dedupeKey: `order_status:${deliveryFailOrder._id.toString()}:DELIVERY_FAILED:customer`,
      }).lean()
    ).toBeTruthy();
  });
});
