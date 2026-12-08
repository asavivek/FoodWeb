import request from 'supertest';
import nodemailer from 'nodemailer';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import { connectDB, disconnectDB } from '../src/config/db.js';
import { env, validateSecurityEnv } from '../src/config/env.js';
import { createApp } from '../src/app.js';
import { User } from '../src/models/User.js';
import { Restaurant } from '../src/models/Restaurant.js';
import { Category } from '../src/models/Category.js';
import { MenuItem } from '../src/models/MenuItem.js';
import { Address } from '../src/models/Address.js';
import { Cart } from '../src/models/Cart.js';
import { Order } from '../src/models/Order.js';
import { Notification } from '../src/models/Notification.js';
import { PasswordResetToken } from '../src/models/PasswordResetToken.js';
import { EmailCooldown } from '../src/models/EmailCooldown.js';
import { EMAIL_OUTBOX_STATUS, EmailOutbox } from '../src/models/EmailOutbox.js';
import {
  claimNextPendingEmailJob,
  deliverClaimedEmailJob,
  enqueueEmail,
  processOutboxQueue,
  recoverStaleProcessingJobs,
  resetEmailWorkerState,
  startEmailWorker,
  stopEmailWorker,
} from '../src/services/emailOutboxService.js';
import { resetEmailTransporter } from '../src/services/emailService.js';
import {
  decryptOutboxPayload,
  encryptOutboxPayload,
  validateEmailEncryptionKey,
} from '../src/utils/cryptoBox.js';
import { APPROVAL_STATUS, PAYMENT_METHOD, ROLES } from '../src/utils/constants.js';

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
    Notification.deleteMany({}),
    PasswordResetToken.deleteMany({}),
    EmailCooldown.deleteMany({}),
    EmailOutbox.deleteMany({}),
  ]);
  resetEmailWorkerState();
  resetEmailTransporter();
});

describe('Phase 11 Stage 2 - Persistent Email Outbox, AES-256-GCM Encryption & Reliable Worker', () => {
  const origEnv = {
    NODE_ENV: env.NODE_ENV,
    MONGODB_URI: env.MONGODB_URI,
    JWT_ACCESS_SECRET: env.JWT_ACCESS_SECRET,
    JWT_REFRESH_SECRET: env.JWT_REFRESH_SECRET,
    COOKIE_SECRET: env.COOKIE_SECRET,
    CLIENT_URL: env.CLIENT_URL,
    EMAIL_HOST: env.EMAIL_HOST,
    EMAIL_PORT: env.EMAIL_PORT,
    EMAIL_USER: env.EMAIL_USER,
    EMAIL_PASSWORD: env.EMAIL_PASSWORD,
    EMAIL_FROM: env.EMAIL_FROM,
    EMAIL_OUTBOX_ENCRYPTION_KEY: env.EMAIL_OUTBOX_ENCRYPTION_KEY,
    EMAIL_COOLDOWN_SECONDS: env.EMAIL_COOLDOWN_SECONDS,
  };

  afterEach(async () => {
    await stopEmailWorker();
    resetEmailWorkerState();
    Object.assign(env, origEnv);
    resetEmailTransporter();
    vi.restoreAllMocks();
  });

  function setupMockSmtp({ failCount = 0, delayMs = 0, failAlways = false } = {}) {
    env.EMAIL_HOST = 'smtp.mailtrap.io';
    env.EMAIL_PORT = 587;
    env.EMAIL_USER = 'outbox-user';
    env.EMAIL_PASSWORD = 'outbox-secret-password';
    env.EMAIL_FROM = 'FoodWeb <noreply@foodweb.app>';
    env.CLIENT_URL = 'https://foodweb-eight-chi.vercel.app';
    env.EMAIL_OUTBOX_ENCRYPTION_KEY = TEST_OUTBOX_KEY;

    let callNum = 0;
    const delivered = [];
    const jsonMailer = nodemailer.createTransport({ jsonTransport: true });

    vi.spyOn(nodemailer, 'createTransport').mockImplementation(() => ({
      sendMail: async (mailOpts) => {
        callNum += 1;
        if (delayMs > 0) {
          await new Promise((r) => setTimeout(r, delayMs));
        }
        if (failAlways || callNum <= failCount) {
          throw new Error(`Simulated SMTP error for ${mailOpts.to} via smtp.mailtrap.io`);
        }
        const info = await jsonMailer.sendMail(mailOpts);
        delivered.push({ mailOpts, parsed: JSON.parse(info.message), messageId: info.messageId });
        return { messageId: info.messageId };
      },
    }));
    resetEmailTransporter();
    return { delivered, getCalls: () => callNum };
  }

  async function seedOrderableCart() {
    const ownerRes = await request(app).post('/api/v1/auth/register').send({
      name: 'Owner Kitchen',
      email: 'owner-outbox@test.com',
      phone: '9876500001',
      password: 'Password@123',
      role: ROLES.RESTAURANT,
      restaurantDetails: {
        restaurantName: 'Spice Outbox Bistro',
        cuisineTypes: ['Indian'],
        address: { addressLine: '10 Main St', city: 'Bengaluru', state: 'KA', postalCode: '560001' },
      },
    });
    const restaurant = await Restaurant.findOne({ ownerId: ownerRes.body.data.user._id });
    restaurant.approvalStatus = APPROVAL_STATUS.APPROVED;
    restaurant.isOpen = true;
    await restaurant.save();

    const cat = await Category.create({ restaurantId: restaurant._id, name: 'Bowls' });
    const dish = await MenuItem.create({ restaurantId: restaurant._id, categoryId: cat._id, name: 'Paneer Bowl', price: 280 });

    const custRes = await request(app).post('/api/v1/auth/register').send({
      name: 'Order Customer',
      email: 'cust-outbox@test.com',
      phone: '9876500002',
      password: 'Password@123',
      role: ROLES.CUSTOMER,
    });
    const token = custRes.body.data.accessToken;

    const addrRes = await request(app)
      .post('/api/v1/users/addresses')
      .set('Authorization', `Bearer ${token}`)
      .send({
        recipientName: 'Order Customer',
        phone: '9876500002',
        addressLine: '22 Park Rd',
        city: 'Bengaluru',
        state: 'KA',
        postalCode: '560002',
      });

    await request(app)
      .post('/api/v1/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ menuItemId: dish._id.toString(), quantity: 1 });

    return { token, addressId: addrRes.body.data.address._id, restaurant };
  }

  it('1-3: delivers queued email cleanly, retries transient failures with 1m/5m backoff, and marks FAILED after 3 attempts', async () => {
    const { delivered } = setupMockSmtp({ failCount: 2 });

    // Disable automatic background kick for deterministic worker assertions
    const res = await enqueueEmail({
      dedupeKey: 'test:retry:1',
      templateKey: 'GENERIC_NOTIFICATION',
      recipientEmail: 'retry-user@example.com',
      subject: 'Order Status',
      templateData: { title: 'Order Status', message: 'Your order is confirmed.' },
      wakeWorker: false,
    });
    expect(res.queued).toBe(true);

    // Job #1 PENDING must have expiresAt: null (never TTL expired before terminal state)
    let job = await EmailOutbox.findById(res.jobId);
    expect(job.status).toBe(EMAIL_OUTBOX_STATUS.PENDING);
    expect(job.expiresAt).toBeNull();

    // Attempt 1 fails -> schedules +1 min retry, keeps expiresAt null
    const tick1 = await processOutboxQueue();
    expect(tick1.retried).toBe(1);
    job = await EmailOutbox.findById(res.jobId);
    expect(job.status).toBe(EMAIL_OUTBOX_STATUS.PENDING);
    expect(job.attempts).toBe(1);
    expect(job.expiresAt).toBeNull();
    expect(job.lastError).not.toContain('retry-user@example.com');
    expect(job.lastError).not.toContain('smtp.mailtrap.io');
    const delay1Ms = job.nextAttemptAt.getTime() - job.lastAttemptAt.getTime();
    expect(delay1Ms).toBeGreaterThanOrEqual(55 * 1000);
    expect(delay1Ms).toBeLessThanOrEqual(65 * 1000);

    // Advance nextAttemptAt -> Attempt 2 fails -> schedules +5 min retry
    await EmailOutbox.updateOne({ _id: res.jobId }, { $set: { nextAttemptAt: new Date(Date.now() - 1000) } });
    const tick2 = await processOutboxQueue();
    expect(tick2.retried).toBe(1);
    job = await EmailOutbox.findById(res.jobId);
    expect(job.status).toBe(EMAIL_OUTBOX_STATUS.PENDING);
    expect(job.attempts).toBe(2);
    expect(job.expiresAt).toBeNull();
    const delay2Ms = job.nextAttemptAt.getTime() - job.lastAttemptAt.getTime();
    expect(delay2Ms).toBeGreaterThanOrEqual(4.9 * 60 * 1000);
    expect(delay2Ms).toBeLessThanOrEqual(5.1 * 60 * 1000);

    // Advance nextAttemptAt -> Attempt 3 succeeds -> SENT + providerMessageId + terminal expiresAt
    await EmailOutbox.updateOne({ _id: res.jobId }, { $set: { nextAttemptAt: new Date(Date.now() - 1000) } });
    const tick3 = await processOutboxQueue();
    expect(tick3.sent).toBe(1);
    expect(delivered).toHaveLength(1);

    job = await EmailOutbox.findById(res.jobId);
    expect(job.status).toBe(EMAIL_OUTBOX_STATUS.SENT);
    expect(job.attempts).toBe(3);
    expect(job.sentAt).toBeInstanceOf(Date);
    expect(job.providerMessageId).toBeTruthy();
    expect(job.expiresAt).toBeInstanceOf(Date);

    // Maximum retry exhaustion -> 3 consecutive failures -> terminal FAILED, no 4th attempt
    vi.restoreAllMocks();
    const failSmtp = setupMockSmtp({ failAlways: true });
    const resFail = await enqueueEmail({
      dedupeKey: 'test:exhaust:1',
      templateKey: 'GENERIC_NOTIFICATION',
      recipientEmail: 'exhaust@example.com',
      subject: 'Exhaust Test',
      templateData: { title: 'Exhaust Test', message: 'Will fail 3 times' },
      wakeWorker: false,
    });

    for (let i = 0; i < 4; i += 1) {
      await EmailOutbox.updateOne({ _id: resFail.jobId }, { $set: { nextAttemptAt: new Date(Date.now() - 1000) } });
      await processOutboxQueue();
    }
    const exhaustedJob = await EmailOutbox.findById(resFail.jobId);
    expect(exhaustedJob.status).toBe(EMAIL_OUTBOX_STATUS.FAILED);
    expect(exhaustedJob.attempts).toBe(3);
    expect(exhaustedJob.expiresAt).toBeInstanceOf(Date);
    expect(failSmtp.getCalls()).toBe(3);
  });

  it('4-6 & 14: enforces dedupeKey idempotency, atomic concurrent worker claims, stale PROCESSING recovery, and non-expiring PENDING jobs', async () => {
    const { delivered } = setupMockSmtp();

    // Duplicate dedupeKey -> only 1 job inserted and 1 email delivered
    const [q1, q2] = await Promise.all([
      enqueueEmail({
        dedupeKey: 'order:placed:abc123',
        templateKey: 'ORDER_CONFIRMATION',
        recipientEmail: 'dup@example.com',
        subject: 'Order Placed',
        templateData: { title: 'Order Placed', message: 'Order #1' },
        wakeWorker: false,
      }),
      enqueueEmail({
        dedupeKey: 'order:placed:abc123',
        templateKey: 'ORDER_CONFIRMATION',
        recipientEmail: 'dup@example.com',
        subject: 'Order Placed',
        templateData: { title: 'Order Placed', message: 'Order #1' },
        wakeWorker: false,
      }),
    ]);
    expect([q1.duplicate, q2.duplicate].sort()).toEqual([false, true]);
    expect(await EmailOutbox.countDocuments({ dedupeKey: 'order:placed:abc123' })).toBe(1);

    // Concurrent worker claim race -> strictly ONE worker claims the pending job
    const [claim1, claim2, claim3] = await Promise.all([
      claimNextPendingEmailJob('worker-A'),
      claimNextPendingEmailJob('worker-B'),
      claimNextPendingEmailJob('worker-C'),
    ]);
    const claimedJobs = [claim1, claim2, claim3].filter(Boolean);
    expect(claimedJobs).toHaveLength(1);
    expect(claimedJobs[0].status).toBe(EMAIL_OUTBOX_STATUS.PROCESSING);
    expect(claimedJobs[0].expiresAt).toBeNull(); // PROCESSING never gets TTL expired

    await deliverClaimedEmailJob(claimedJobs[0]);
    expect(delivered).toHaveLength(1);

    // Stale PROCESSING recovery: simulate crashed worker holding lease > 2 minutes ago
    const staleJob = await EmailOutbox.create({
      dedupeKey: 'stale:recover:1',
      templateKey: 'PASSWORD_RESET',
      recipientEmail: 'stale@example.com',
      subject: 'Reset Password',
      status: EMAIL_OUTBOX_STATUS.PROCESSING,
      attempts: 1,
      maxAttempts: 3,
      lockedAt: new Date(Date.now() - 180 * 1000),
      workerId: 'dead-worker-99',
      encryptedPayload: null,
      expiresAt: null,
    });
    // Manually test stale PROCESSING with exhausted attempts too
    const staleExhausted = await EmailOutbox.create({
      dedupeKey: 'stale:exhaust:1',
      templateKey: 'GENERIC_NOTIFICATION',
      recipientEmail: 'stale-ex@example.com',
      subject: 'Old Notice',
      status: EMAIL_OUTBOX_STATUS.PROCESSING,
      attempts: 3,
      maxAttempts: 3,
      lockedAt: new Date(Date.now() - 180 * 1000),
      workerId: 'dead-worker-99',
    });

    const recovered = await recoverStaleProcessingJobs();
    expect(recovered).toEqual({ requeued: 1, failed: 1 });

    const reloadedStale = await EmailOutbox.findById(staleJob._id);
    expect(reloadedStale.status).toBe(EMAIL_OUTBOX_STATUS.PENDING);
    expect(reloadedStale.lockedAt).toBeNull();
    expect(reloadedStale.expiresAt).toBeNull();

    const reloadedExhausted = await EmailOutbox.findById(staleExhausted._id);
    expect(reloadedExhausted.status).toBe(EMAIL_OUTBOX_STATUS.FAILED);
    expect(reloadedExhausted.expiresAt).toBeInstanceOf(Date);
  });

  it('7, 9 & 15: handles SMTP-unconfigured safely, delivers after SMTP configured + restart recovery, and models at-least-once crash duplicate', async () => {
    env.EMAIL_HOST = '';
    env.EMAIL_USER = '';
    env.EMAIL_PASSWORD = '';

    // Enqueue while SMTP is unconfigured -> persisted as PENDING, attempts remain 0
    const queued = await enqueueEmail({
      dedupeKey: 'unconf:pending:1',
      templateKey: 'GENERIC_NOTIFICATION',
      recipientEmail: 'waiting@example.com',
      subject: 'Waiting Notice',
      templateData: { title: 'Waiting', message: 'SMTP off at enqueue time' },
      wakeWorker: false,
    });
    expect(queued.queued).toBe(true);

    const pausedTick = await processOutboxQueue();
    expect(pausedTick.pausedUnconfigured).toBe(true);
    let doc = await EmailOutbox.findById(queued.jobId);
    expect(doc.status).toBe(EMAIL_OUTBOX_STATUS.PENDING);
    expect(doc.attempts).toBe(0);
    expect(doc.expiresAt).toBeNull();

    // Now configure SMTP and simulate server restart (startEmailWorker) -> recovers & delivers pending job
    const { delivered } = setupMockSmtp();
    await startEmailWorker({ pollIntervalMs: 60000 });
    await new Promise((r) => setTimeout(r, 80));
    await processOutboxQueue();
    expect(delivered).toHaveLength(1);
    doc = await EmailOutbox.findById(queued.jobId);
    expect(doc.status).toBe(EMAIL_OUTBOX_STATUS.SENT);

    // Simulate at-least-once duplicate after SMTP acceptance + server crash before SENT DB write
    await stopEmailWorker();
    resetEmailWorkerState();
    const jobAtLeastOnce = await EmailOutbox.create({
      dedupeKey: 'at-least-once:crash:1',
      templateKey: 'GENERIC_NOTIFICATION',
      recipientEmail: 'atleastonce@example.com',
      subject: 'Receipt',
      templateData: { title: 'Receipt', message: 'Payment receipt' },
      status: EMAIL_OUTBOX_STATUS.PENDING,
      attempts: 0,
      maxAttempts: 3,
      nextAttemptAt: new Date(),
    });
    // Worker #1 claims and sends to SMTP, then crashes before updating SENT in MongoDB
    const claimed = await claimNextPendingEmailJob('crashed-worker');
    const smtpAccepts = await nodemailer
      .createTransport({ jsonTransport: true })
      .sendMail({ to: claimed.recipientEmail, subject: claimed.subject, text: 'Receipt' });
    expect(smtpAccepts.messageId).toBeTruthy();
    // Simulate stale lock age without DB SENT commit
    await EmailOutbox.updateOne(
      { _id: jobAtLeastOnce._id },
      { $set: { lockedAt: new Date(Date.now() - 180 * 1000) } }
    );
    // Restarted worker recovers lease and sends again -> at-least-once delivery sends a second time (2 for this job, 3 total)
    await processOutboxQueue();
    const atLeastOnceDeliveries = delivered.filter(
      (entry) => entry.mailOpts.to === 'atleastonce@example.com'
    );
    expect(atLeastOnceDeliveries).toHaveLength(2);
    expect((await EmailOutbox.findById(jobAtLeastOnce._id)).status).toBe(EMAIL_OUTBOX_STATUS.SENT);
  });

  it('8 & 10: isolates outbox DB failures and ensures slow/hanging SMTP never blocks orders or payments', async () => {
    setupMockSmtp({ delayMs: 2500 });
    const { token, addressId } = await seedOrderableCart();

    // Slow SMTP (2.5s delay) must NOT delay COD order creation response!
    const t0 = Date.now();
    const orderRes = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ addressId, paymentMethod: PAYMENT_METHOD.COD, idempotencyKey: 'nonblock-1' });
    const elapsedMs = Date.now() - t0;

    expect(orderRes.status).toBe(201);
    expect(elapsedMs).toBeLessThan(1200);
    // Wait briefly for in-flight mock SMTP tick to finish cleanly before restoring mocks
    await processOutboxQueue();

    const orderJob = await EmailOutbox.findOne({
      dedupeKey: `order_placed:${orderRes.body.data.order._id}:customer`,
    });
    expect(orderJob).toBeTruthy();
    expect(orderJob.status).toBe(EMAIL_OUTBOX_STATUS.SENT);

    // Simulate EmailOutbox DB failure on registration -> signup succeeds AND accurately reports emailVerificationQueued: false
    const createSpy = vi.spyOn(EmailOutbox, 'create').mockRejectedValue(new Error('Simulated outbox write outage'));
    const regFailOutbox = await request(app).post('/api/v1/auth/register').send({
      name: 'Resilient Signup',
      email: 'resilient-signup@test.com',
      phone: '9876500003',
      password: 'Password@123',
      role: ROLES.CUSTOMER,
    });
    expect(regFailOutbox.status).toBe(201);
    expect(regFailOutbox.body.data.emailVerificationQueued).toBe(false);

    // Resend verification with DB outage also honestly reports emailQueued: false
    const resendFailOutbox = await request(app)
      .post('/api/v1/auth/resend-verification')
      .set('Authorization', `Bearer ${regFailOutbox.body.data.accessToken}`);
    expect(resendFailOutbox.status).toBe(200);
    expect(resendFailOutbox.body.data.emailQueued).toBe(false);
    createSpy.mockRestore();
  });

  it('11-13: encrypts auth tokens with AES-256-GCM, refuses plaintext persistence without key, decrypts only at dispatch, and clears payload after delivery', async () => {
    // Missing encryption key -> refuses persisting verification/reset tokens insecurely
    env.EMAIL_OUTBOX_ENCRYPTION_KEY = '';
    const unencryptedAttempt = await enqueueEmail({
      dedupeKey: 'auth:no-key:1',
      templateKey: 'PASSWORD_RESET',
      recipientEmail: 'secret-user@example.com',
      recipientName: 'Secret User',
      subject: 'Reset Password',
      sensitivePayload: { rawToken: 'plaintext_reset_secret_12345' },
      wakeWorker: false,
    });
    expect(unencryptedAttempt.queued).toBe(false);
    expect(unencryptedAttempt.persisted).toBe(false);
    expect(await EmailOutbox.countDocuments({ dedupeKey: 'auth:no-key:1' })).toBe(0);

    // Production startup validation rejects missing EMAIL_OUTBOX_ENCRYPTION_KEY whether SMTP is configured or not
    env.NODE_ENV = 'production';
    env.MONGODB_URI = 'mongodb://localhost:27017/foodweb_test';
    env.JWT_ACCESS_SECRET = 'test_access_secret_min_length_32_chars!!';
    env.JWT_REFRESH_SECRET = 'test_refresh_secret_min_length_32_chars!';
    env.COOKIE_SECRET = 'test_cookie_secret_min_length_32_chars!!';
    env.CLIENT_URL = 'https://foodweb-eight-chi.vercel.app';
    env.EMAIL_HOST = 'smtp.mailprovider.com';
    env.EMAIL_USER = 'mailer';
    env.EMAIL_PASSWORD = 'secret';
    expect(() => validateEmailEncryptionKey()).toThrow(/EMAIL_OUTBOX_ENCRYPTION_KEY/);
    expect(() => validateSecurityEnv()).toThrow(/EMAIL_OUTBOX_ENCRYPTION_KEY/);

    env.EMAIL_HOST = '';
    env.EMAIL_USER = '';
    env.EMAIL_PASSWORD = '';
    expect(() => validateEmailEncryptionKey()).toThrow(/EMAIL_OUTBOX_ENCRYPTION_KEY/);
    expect(() => validateSecurityEnv()).toThrow(/EMAIL_OUTBOX_ENCRYPTION_KEY/);

    // Invalid/weak keys are rejected even outside production
    env.NODE_ENV = 'test';
    for (const weakOrBadKey of ['bad-short-key', '0'.repeat(64), 'abcd'.repeat(16)]) {
      env.EMAIL_OUTBOX_ENCRYPTION_KEY = weakOrBadKey;
      expect(() => validateEmailEncryptionKey()).toThrow(/EMAIL_OUTBOX_ENCRYPTION_KEY/);
      expect(() => validateSecurityEnv()).toThrow(/EMAIL_OUTBOX_ENCRYPTION_KEY/);
    }
    env.EMAIL_OUTBOX_ENCRYPTION_KEY = '';

    // Configure valid encryption key & mock SMTP
    env.NODE_ENV = 'test';
    const { delivered } = setupMockSmtp();
    const rawSecretToken = 'super_sensitive_raw_reset_token_9876543210';

    const queuedAuth = await enqueueEmail({
      dedupeKey: 'auth:encrypted:1',
      templateKey: 'PASSWORD_RESET',
      recipientEmail: 'enc-user@example.com',
      recipientName: 'Encrypted User',
      subject: 'Reset your FoodWeb password',
      sensitivePayload: { rawToken: rawSecretToken },
      wakeWorker: false,
    });
    expect(queuedAuth.queued).toBe(true);
    expect(queuedAuth.encrypted).toBe(true);

    // Inspect raw MongoDB document before delivery -> NO plaintext token stored anywhere!
    const storedBefore = await EmailOutbox.findById(queuedAuth.jobId).lean();
    expect(storedBefore.encryptedPayload.algorithm).toBe('aes-256-gcm');
    expect(storedBefore.encryptedPayload.ciphertext).toBeTruthy();
    expect(storedBefore.encryptedPayload.iv).toBeTruthy();
    expect(storedBefore.encryptedPayload.authTag).toBeTruthy();
    expect(JSON.stringify(storedBefore)).not.toContain(rawSecretToken);

    // Deliver via worker -> decrypts in memory for email link, then clears encryptedPayload in DB
    await processOutboxQueue();
    expect(delivered).toHaveLength(1);
    expect(delivered[0].parsed.text).toContain(rawSecretToken);

    const storedAfter = await EmailOutbox.findById(queuedAuth.jobId).lean();
    expect(storedAfter.status).toBe(EMAIL_OUTBOX_STATUS.SENT);
    expect(storedAfter.encryptedPayload).toBeNull();
    expect(storedAfter.expiresAt).toBeTruthy();
  });

  it('11-14: decouples key validation from SMTP, blocks plaintext fallback on weak/failed encryption & auth endpoints, and allows non-sensitive jobs without key', async () => {
    // 1) Production validation requires EMAIL_OUTBOX_ENCRYPTION_KEY regardless of SMTP status
    env.NODE_ENV = 'production';
    env.MONGODB_URI = 'mongodb://localhost:27017/foodweb_test';
    env.JWT_ACCESS_SECRET = 'test_access_secret_min_length_32_chars!!';
    env.JWT_REFRESH_SECRET = 'test_refresh_secret_min_length_32_chars!';
    env.COOKIE_SECRET = 'test_cookie_secret_min_length_32_chars!!';
    env.CLIENT_URL = 'https://foodweb-eight-chi.vercel.app';
    env.EMAIL_OUTBOX_ENCRYPTION_KEY = '';

    env.EMAIL_HOST = 'smtp.mailprovider.com';
    env.EMAIL_USER = 'mailer';
    env.EMAIL_PASSWORD = 'secret';
    expect(() => validateEmailEncryptionKey()).toThrow(/EMAIL_OUTBOX_ENCRYPTION_KEY/);
    expect(() => validateSecurityEnv()).toThrow(/EMAIL_OUTBOX_ENCRYPTION_KEY/);

    env.EMAIL_HOST = '';
    env.EMAIL_USER = '';
    env.EMAIL_PASSWORD = '';
    expect(() => validateEmailEncryptionKey()).toThrow(/EMAIL_OUTBOX_ENCRYPTION_KEY/);
    expect(() => validateSecurityEnv()).toThrow(/EMAIL_OUTBOX_ENCRYPTION_KEY/);

    // 2) Weak/malformed keys fail validation at startup in any environment
    env.NODE_ENV = 'test';
    for (const weakKey of ['bad-short-key', '0'.repeat(64), 'abcd'.repeat(16)]) {
      env.EMAIL_OUTBOX_ENCRYPTION_KEY = weakKey;
      expect(() => validateEmailEncryptionKey()).toThrow(/EMAIL_OUTBOX_ENCRYPTION_KEY/);
      expect(() => validateSecurityEnv()).toThrow(/EMAIL_OUTBOX_ENCRYPTION_KEY/);

      // Sensitive payload enqueue refuses weak key and persists zero plaintext rows
      const weakAttempt = await enqueueEmail({
        dedupeKey: `auth:weak:${weakKey.slice(0, 6)}`,
        templateKey: 'VERIFY_EMAIL',
        recipientEmail: 'weak-key@example.com',
        recipientName: 'Weak Key User',
        subject: 'Verify email',
        sensitivePayload: { rawToken: 'secret_verify_token_weak_key' },
        wakeWorker: false,
      });
      expect(weakAttempt.queued).toBe(false);
      expect(weakAttempt.persisted).toBe(false);
    }
    expect(await EmailOutbox.countDocuments({ templateKey: 'VERIFY_EMAIL' })).toBe(0);

    // 3) Outbox DB write outage does not persist plaintext or claim queued
    env.EMAIL_OUTBOX_ENCRYPTION_KEY = TEST_OUTBOX_KEY;
    const createSpy = vi.spyOn(EmailOutbox, 'create').mockRejectedValueOnce(new Error('DB write error'));
    const dbFailAttempt = await enqueueEmail({
      dedupeKey: 'auth:db-fail:1',
      templateKey: 'PASSWORD_RESET',
      recipientEmail: 'dbfail@example.com',
      recipientName: 'DB Fail',
      subject: 'Reset password',
      sensitivePayload: { rawToken: 'secret_reset_db_fail_999' },
      wakeWorker: false,
    });
    expect(dbFailAttempt.queued).toBe(false);
    expect(dbFailAttempt.persisted).toBe(false);
    createSpy.mockRestore();
    expect(await EmailOutbox.countDocuments({ dedupeKey: 'auth:db-fail:1' })).toBe(0);

    // 4) Auth endpoints accurately report emailVerificationQueued: false / emailQueued: false when key is missing or weak
    env.EMAIL_OUTBOX_ENCRYPTION_KEY = '';
    const regRes = await request(app).post('/api/v1/auth/register').send({
      name: 'No Key User',
      email: 'nokey-auth@example.com',
      phone: '9876543299',
      password: 'Password@123',
      role: ROLES.CUSTOMER,
    });
    expect(regRes.status).toBe(201);
    expect(regRes.body.data.emailVerificationQueued).toBe(false);
    expect(await EmailOutbox.countDocuments({ recipientEmail: 'nokey-auth@example.com' })).toBe(0);

    const accessToken = regRes.body.data.accessToken;
    const resendRes = await request(app)
      .post('/api/v1/auth/resend-verification')
      .set('Authorization', `Bearer ${accessToken}`);
    expect(resendRes.status).toBe(200);
    expect(resendRes.body.data.emailQueued).toBe(false);
    expect(await EmailOutbox.countDocuments({ recipientEmail: 'nokey-auth@example.com' })).toBe(0);

    // 5) Ordinary non-sensitive email jobs still queue without encryption key and stay PENDING when SMTP is unconfigured
    env.EMAIL_HOST = '';
    env.EMAIL_USER = '';
    env.EMAIL_PASSWORD = '';
    const nonSensitiveQueued = await enqueueEmail({
      dedupeKey: 'order:non-sensitive:no-key',
      templateKey: 'ORDER_CONFIRMATION',
      recipientEmail: 'customer-nonsensitive@example.com',
      recipientName: 'Customer',
      subject: 'Order Confirmed',
      templateData: {
        orderId: 'ORD-NOKEY-1',
        total: 250,
        status: 'PLACED',
      },
      wakeWorker: false,
    });
    expect(nonSensitiveQueued.queued).toBe(true);
    expect(nonSensitiveQueued.encrypted).toBe(false);

    // startEmailWorker() enforces key validation at startup in production even when SMTP is unconfigured
    env.NODE_ENV = 'production';
    await expect(startEmailWorker()).rejects.toThrow(/EMAIL_OUTBOX_ENCRYPTION_KEY/);
    env.NODE_ENV = 'test';

    const processNoSmtp = await processOutboxQueue();
    expect(processNoSmtp.pausedUnconfigured).toBe(true);

    const pendingJob = await EmailOutbox.findById(nonSensitiveQueued.jobId).lean();
    expect(pendingJob.status).toBe(EMAIL_OUTBOX_STATUS.PENDING);
    expect(pendingJob.attempts).toBe(0);
    expect(pendingJob.encryptedPayload).toBeNull();

    // Once SMTP is configured (still without EMAIL_OUTBOX_ENCRYPTION_KEY), the non-sensitive job delivers cleanly
    const { delivered } = setupMockSmtp();
    env.EMAIL_OUTBOX_ENCRYPTION_KEY = '';
    await processOutboxQueue();
    expect(delivered).toHaveLength(1);
    expect(delivered[0].mailOpts.to).toBe('customer-nonsensitive@example.com');

    const deliveredJob = await EmailOutbox.findById(nonSensitiveQueued.jobId).lean();
    expect(deliveredJob.status).toBe(EMAIL_OUTBOX_STATUS.SENT);
    expect(deliveredJob.expiresAt).toBeTruthy();
  });

  it('15: enforces workerId/PROCESSING lease fencing on SENT/RETRY/FAILED writes and rejects invalid IV/authTag/tampered ciphertext without leaking secrets', async () => {
    const { delivered } = setupMockSmtp();

    // 1) Stale/expired worker cannot overwrite a newer worker's SENT, RETRY, or FAILED outcome
    const queued = await enqueueEmail({
      dedupeKey: 'fence:test:1',
      templateKey: 'GENERIC_NOTIFICATION',
      recipientEmail: 'fence-user@example.com',
      subject: 'Lease Fence Test',
      templateData: { title: 'Lease Fence Test', message: 'Check fencing' },
      wakeWorker: false,
    });

    const staleWorkerJob = await claimNextPendingEmailJob('stale-worker-1');
    expect(staleWorkerJob.status).toBe(EMAIL_OUTBOX_STATUS.PROCESSING);
    expect(staleWorkerJob.workerId).toBe('stale-worker-1');

    // Lease expires and newer worker recovers & re-claims the job
    await EmailOutbox.updateOne(
      { _id: staleWorkerJob._id },
      { $set: { lockedAt: new Date(Date.now() - 180 * 1000) } }
    );
    await recoverStaleProcessingJobs();
    const newerWorkerJob = await claimNextPendingEmailJob('newer-worker-2');
    expect(newerWorkerJob.workerId).toBe('newer-worker-2');
    expect(newerWorkerJob.status).toBe(EMAIL_OUTBOX_STATUS.PROCESSING);

    // Stale worker attempts to finish late (retry/FAILED/SENT) -> all blocked with LEASE_LOST
    const staleFailRes = await deliverClaimedEmailJob(staleWorkerJob, {
      sender: async () => ({ sent: false, configured: true, reason: 'Stale late failure' }),
    });
    expect(staleFailRes.outcome).toBe('LEASE_LOST');

    const staleSentRes = await deliverClaimedEmailJob(staleWorkerJob, {
      sender: async () => ({ sent: true, configured: true, messageId: 'stale-msg-id' }),
    });
    expect(staleSentRes.outcome).toBe('LEASE_LOST');

    // Simulate exhausted stale worker snapshot trying to force FAILED -> also LEASE_LOST
    const exhaustedStaleCopy = { ...staleWorkerJob.toObject(), attempts: 3, maxAttempts: 3 };
    const staleExhaustRes = await deliverClaimedEmailJob(exhaustedStaleCopy, {
      sender: async () => ({ sent: false, configured: true, reason: 'Stale final failure' }),
    });
    expect(staleExhaustRes.outcome).toBe('LEASE_LOST');

    // Database still reflects newer-worker-2's active PROCESSING lease cleanly
    const midState = await EmailOutbox.findById(queued.jobId).lean();
    expect(midState.status).toBe(EMAIL_OUTBOX_STATUS.PROCESSING);
    expect(midState.workerId).toBe('newer-worker-2');
    expect(midState.providerMessageId).toBe('');

    // Newer worker delivers cleanly and sets SENT; late stale worker retry still cannot clobber SENT
    const newerRes = await deliverClaimedEmailJob(newerWorkerJob);
    expect(newerRes.outcome).toBe('SENT');
    expect(delivered).toHaveLength(1);

    const lateRetryAfterSent = await deliverClaimedEmailJob(staleWorkerJob, {
      sender: async () => ({ sent: false, configured: true, reason: 'Late retry after sent' }),
    });
    expect(lateRetryAfterSent.outcome).toBe('LEASE_LOST');

    const finalFenced = await EmailOutbox.findById(queued.jobId).lean();
    expect(finalFenced.status).toBe(EMAIL_OUTBOX_STATUS.SENT);
    expect(finalFenced.lastError).toBe('');

    // 2) AES-GCM strict envelope validation: invalid IV length, invalid authTag length, and tampered ciphertext
    const rawSecretToken = 'top_secret_reset_token_do_not_leak_987';
    const validEnvelope = encryptOutboxPayload({ rawToken: rawSecretToken });

    // Invalid IV lengths (short, long, non-hex)
    for (const badIv of ['abcd', '00'.repeat(16), 'zz'.repeat(12)]) {
      expect(() =>
        decryptOutboxPayload({ ...validEnvelope, iv: badIv })
      ).toThrow('Invalid encrypted outbox payload envelope.');
    }

    // Invalid authTag lengths (e.g., 4-byte short GCM tag or oversized tag)
    for (const badTag of ['01020304', 'aa'.repeat(8), 'bb'.repeat(20)]) {
      expect(() =>
        decryptOutboxPayload({ ...validEnvelope, authTag: badTag })
      ).toThrow('Invalid encrypted outbox payload envelope.');
    }

    // Tampered ciphertext fails authentication cleanly without exposing ciphertext, authTag, key, or token
    const flippedCiphertext =
      (validEnvelope.ciphertext.startsWith('00') ? 'ff' : '00') +
      validEnvelope.ciphertext.slice(2);
    let caughtTamperError = null;
    try {
      decryptOutboxPayload({ ...validEnvelope, ciphertext: flippedCiphertext });
    } catch (err) {
      caughtTamperError = err;
    }
    expect(caughtTamperError).toBeTruthy();
    expect(caughtTamperError.message).toBe('Failed to decrypt encrypted outbox payload.');
    expect(caughtTamperError.message).not.toContain(flippedCiphertext);
    expect(caughtTamperError.message).not.toContain(validEnvelope.authTag);
    expect(caughtTamperError.message).not.toContain(TEST_OUTBOX_KEY);
    expect(caughtTamperError.message).not.toContain(rawSecretToken);

    // End-to-end tampered DB outbox job fails cleanly, clears encryptedPayload, and leaks zero secrets in lastError
    const tamperedJob = await EmailOutbox.create({
      dedupeKey: 'tamper:e2e:1',
      templateKey: 'PASSWORD_RESET',
      recipientEmail: 'tamper-e2e@example.com',
      subject: 'Reset Password',
      encryptedPayload: { ...validEnvelope, ciphertext: flippedCiphertext },
      status: EMAIL_OUTBOX_STATUS.PENDING,
      attempts: 0,
      maxAttempts: 3,
      nextAttemptAt: new Date(),
    });

    await processOutboxQueue();
    const persistedTampered = await EmailOutbox.findById(tamperedJob._id).lean();
    expect(persistedTampered.status).toBe(EMAIL_OUTBOX_STATUS.FAILED);
    expect(persistedTampered.encryptedPayload).toBeNull();
    expect(persistedTampered.lastError).toBe('Failed to decrypt encrypted outbox payload.');
    expect(persistedTampered.expiresAt).toBeInstanceOf(Date);
  });
});
