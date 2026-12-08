import nodemailer from 'nodemailer';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import { connectDB, disconnectDB } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { EMAIL_OUTBOX_STATUS, EMAIL_TEMPLATE_KEYS, EmailOutbox } from '../src/models/EmailOutbox.js';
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

const TEST_OUTBOX_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

beforeAll(async () => {
  process.env.NODE_ENV = 'test';
  mongod = await MongoMemoryServer.create();
  await connectDB(mongod.getUri());
  await EmailOutbox.createIndexes();
}, 60000);

afterAll(async () => {
  await stopEmailWorker();
  await disconnectDB();
  if (mongod) await mongod.stop();
});

beforeEach(async () => {
  await EmailOutbox.deleteMany({});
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
          ctaPath: '/account/support',
        },
        expectedText: 'TKT-9F21C0',
        expectedHref: 'https://foodweb-eight-chi.vercel.app/account/support',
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
