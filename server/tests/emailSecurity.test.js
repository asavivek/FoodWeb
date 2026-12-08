import crypto from 'crypto';
import request from 'supertest';
import nodemailer from 'nodemailer';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import { connectDB, disconnectDB } from '../src/config/db.js';
import { env, normalizeAndValidateClientUrl, validateSecurityEnv } from '../src/config/env.js';
import { createApp } from '../src/app.js';
import { User } from '../src/models/User.js';
import { PasswordResetToken } from '../src/models/PasswordResetToken.js';
import { EmailCooldown } from '../src/models/EmailCooldown.js';
import { EmailOutbox } from '../src/models/EmailOutbox.js';
import { Notification } from '../src/models/Notification.js';
import { ActivityLog } from '../src/models/ActivityLog.js';
import { escapeHtml, sanitizeEmailUrl, stripHeaderControlChars } from '../src/utils/html.js';
import {
  buildSmtpTransportOptions,
  resetEmailTransporter,
  sendEmail,
  sendPasswordResetEmail,
  sendVerificationEmail,
  validateSmtpConfig,
} from '../src/services/emailService.js';
import { processOutboxQueue, resetEmailWorkerState } from '../src/services/emailOutboxService.js';
import { hashCooldownEmail } from '../src/services/cooldownService.js';
import { createNotification } from '../src/services/notificationService.js';
import { generateSecureRandomToken, hashToken } from '../src/utils/jwt.js';
import { ACCOUNT_STATUS, ROLES } from '../src/utils/constants.js';

let mongod;
let app;

beforeAll(async () => {
  process.env.NODE_ENV = 'test';
  mongod = await MongoMemoryServer.create();
  await connectDB(mongod.getUri());
  await Promise.all([
    PasswordResetToken.createIndexes(),
    EmailCooldown.createIndexes(),
    EmailOutbox.createIndexes(),
  ]);
  app = createApp();
}, 60000);

afterAll(async () => {
  await disconnectDB();
  if (mongod) await mongod.stop();
});

beforeEach(async () => {
  await Promise.all([
    User.deleteMany({}),
    PasswordResetToken.deleteMany({}),
    EmailCooldown.deleteMany({}),
    EmailOutbox.deleteMany({}),
    Notification.deleteMany({}),
    ActivityLog.deleteMany({}),
  ]);
  resetEmailWorkerState();
  resetEmailTransporter();
});

describe('Phase 11 Stage 1 - Email Security, Escaping, Enumeration Parity, Cooldowns & Transport Hardening', () => {
  const origEnv = {
    NODE_ENV: env.NODE_ENV,
    CLIENT_URL: env.CLIENT_URL,
    EMAIL_HOST: env.EMAIL_HOST,
    EMAIL_PORT: env.EMAIL_PORT,
    EMAIL_USER: env.EMAIL_USER,
    EMAIL_PASSWORD: env.EMAIL_PASSWORD,
    EMAIL_FROM: env.EMAIL_FROM,
    EMAIL_COOLDOWN_SECONDS: env.EMAIL_COOLDOWN_SECONDS,
    EMAIL_OUTBOX_ENCRYPTION_KEY: env.EMAIL_OUTBOX_ENCRYPTION_KEY,
    MONGODB_URI: env.MONGODB_URI,
    JWT_ACCESS_SECRET: env.JWT_ACCESS_SECRET,
    JWT_REFRESH_SECRET: env.JWT_REFRESH_SECRET,
    COOKIE_SECRET: env.COOKIE_SECRET,
  };

  afterEach(() => {
    Object.assign(env, origEnv);
    resetEmailWorkerState();
    resetEmailTransporter();
    vi.restoreAllMocks();
  });

  function enableMockSmtpJsonTransport() {
    env.EMAIL_HOST = 'smtp.mailtrap.io';
    env.EMAIL_PORT = 587;
    env.EMAIL_USER = 'smtp-user';
    env.EMAIL_PASSWORD = 'smtp-password-secret';
    env.EMAIL_FROM = 'FoodWeb <noreply@foodweb.app>';
    env.CLIENT_URL = 'https://foodweb-eight-chi.vercel.app///';
    env.EMAIL_OUTBOX_ENCRYPTION_KEY =
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

    const captured = [];
    const jsonMailer = nodemailer.createTransport({ jsonTransport: true });
    vi.spyOn(nodemailer, 'createTransport').mockImplementation((opts) => {
      return {
        options: opts,
        sendMail: async (mailOpts) => {
          const info = await jsonMailer.sendMail(mailOpts);
          captured.push({ mailOpts, parsed: JSON.parse(info.message) });
          return { messageId: info.messageId };
        },
      };
    });
    resetEmailTransporter();
    return captured;
  }

  it('escapes HTML tags, quotes, ampersands, and malicious links in auth and notification emails', async () => {
    expect(escapeHtml(`Spice & "Grill" <script>alert('xss')</script>`)).toBe(
      'Spice &amp; &quot;Grill&quot; &lt;script&gt;alert(&#39;xss&#39;)&lt;/script&gt;'
    );
    expect(stripHeaderControlChars("Order Update\r\nBcc: evil@attacker.com")).toBe(
      'Order Update Bcc: evil@attacker.com'
    );

    const captured = enableMockSmtpJsonTransport();
    const attackerName = `Alice <img src="x" onerror="alert(1)"><a href="https://evil.example">Click Here</a> & Co 'Test'`;

    const verifyRes = await sendVerificationEmail(
      { name: attackerName, email: 'alice@example.com' },
      'tok1234567890'
    );
    expect(verifyRes.sent).toBe(true);

    const resetRes = await sendPasswordResetEmail(
      { name: attackerName, email: 'alice@example.com' },
      'reset1234567890'
    );
    expect(resetRes.sent).toBe(true);

    const fakeUser = await User.create({
      name: 'Legit User',
      email: 'legit@example.com',
      phone: '9876543210',
      password: 'Password@123',
      role: ROLES.CUSTOMER,
    });
    await createNotification({
      userId: fakeUser._id,
      title: `Order Rejected <script>evil()</script>\r\nInject: header`,
      message: `Spice & Curry declined: "Out of stock" <a href="http://phish.test">Refund Link</a>`,
      emailTo: fakeUser.email,
    });

    await processOutboxQueue();
    expect(captured).toHaveLength(3);

    const verifyHtml = captured[0].parsed.html;
    expect(verifyHtml).not.toContain('<img ');
    expect(verifyHtml).not.toContain('https://evil.example">Click Here</a>');
    expect(verifyHtml).toContain('&lt;img src=&quot;x&quot;');
    expect(verifyHtml).toContain('&amp; Co &#39;Test&#39;');
    // Normalized CLIENT_URL removes trailing slashes cleanly
    expect(verifyHtml).toContain('https://foodweb-eight-chi.vercel.app/verify-email?token=');
    expect(verifyHtml).not.toContain('.app///verify-email');

    const notifSent = captured[2].parsed;
    expect(notifSent.subject).not.toMatch(/[\r\n]/);
    expect(notifSent.html).not.toContain('<script>');
    expect(notifSent.html).not.toContain('<a href="http://phish.test">');
    expect(notifSent.html).toContain('Spice &amp; Curry declined: &quot;Out of stock&quot;');
  });

  it('guarantees identical forgot-password response parity for active, nonexistent, and suspended accounts', async () => {
    const captured = enableMockSmtpJsonTransport();

    await User.create({
      name: 'Active User',
      email: 'active@example.com',
      phone: '9876543211',
      password: 'Password@123',
      role: ROLES.CUSTOMER,
      accountStatus: ACCOUNT_STATUS.ACTIVE,
    });
    await User.create({
      name: 'Suspended User',
      email: 'suspended@example.com',
      phone: '9876543212',
      password: 'Password@123',
      role: ROLES.CUSTOMER,
      accountStatus: ACCOUNT_STATUS.SUSPENDED,
    });

    const activeRes = await request(app)
      .post('/api/v1/auth/forgot-password')
      .send({ email: 'active@example.com' });
    const missingRes = await request(app)
      .post('/api/v1/auth/forgot-password')
      .send({ email: 'missing@example.com' });
    const suspendedRes = await request(app)
      .post('/api/v1/auth/forgot-password')
      .send({ email: 'suspended@example.com' });

    expect(activeRes.status).toBe(200);
    expect(missingRes.status).toBe(200);
    expect(suspendedRes.status).toBe(200);

    expect(activeRes.body).toEqual(missingRes.body);
    expect(activeRes.body).toEqual(suspendedRes.body);
    expect(activeRes.body.data).toBeNull();

    // Token created and email sent ONLY for active account
    await processOutboxQueue();
    expect(captured).toHaveLength(1);
    expect(captured[0].mailOpts.to).toBe('active@example.com');
    expect(await PasswordResetToken.countDocuments({})).toBe(1);
  });

  it('invalidates previous unused reset tokens and enforces atomic single-use consumption under concurrency', async () => {
    const captured = enableMockSmtpJsonTransport();
    env.EMAIL_COOLDOWN_SECONDS = 0;

    const user = await User.create({
      name: 'Reset User',
      email: 'reset-race@example.com',
      phone: '9876543213',
      password: 'Password@123',
      role: ROLES.CUSTOMER,
    });

    await request(app).post('/api/v1/auth/forgot-password').send({ email: user.email });
    await request(app).post('/api/v1/auth/forgot-password').send({ email: user.email });
    await processOutboxQueue();

    expect(captured).toHaveLength(2);
    const extractToken = (text) => new URL(text.match(/https?:\/\/\S+/)[0]).searchParams.get('token');
    const firstToken = extractToken(captured[0].parsed.text);
    const secondToken = extractToken(captured[1].parsed.text);
    expect(firstToken).toBeTruthy();
    expect(secondToken).toBeTruthy();
    expect(firstToken).not.toBe(secondToken);

    // First token was invalidated when second was issued
    const oldTokenDoc = await PasswordResetToken.findOne({ tokenHash: hashToken(firstToken) });
    expect(oldTokenDoc.invalidatedAt).toBeTruthy();

    const useOldRes = await request(app).post('/api/v1/auth/reset-password').send({
      email: user.email,
      token: firstToken,
      password: 'NewPassword@123',
    });
    expect(useOldRes.status).toBe(400);

    // Concurrent requests using the valid second token -> strictly ONE succeeds
    const [r1, r2] = await Promise.all([
      request(app).post('/api/v1/auth/reset-password').send({
        email: user.email,
        token: secondToken,
        password: 'NewPassword@456',
      }),
      request(app).post('/api/v1/auth/reset-password').send({
        email: user.email,
        token: secondToken,
        password: 'NewPassword@789',
      }),
    ]);
    expect([r1.status, r2.status].sort((a, b) => a - b)).toEqual([200, 400]);

    // Sequential replay also rejected
    const replayRes = await request(app).post('/api/v1/auth/reset-password').send({
      email: user.email,
      token: secondToken,
      password: 'NewPassword@999',
    });
    expect(replayRes.status).toBe(400);

    // Expired token rejected
    const expiredRaw = generateSecureRandomToken(32);
    await PasswordResetToken.create({
      userId: user._id,
      tokenHash: hashToken(expiredRaw),
      expiresAt: new Date(Date.now() - 5000),
    });
    const expiredRes = await request(app).post('/api/v1/auth/reset-password').send({
      email: user.email,
      token: expiredRaw,
      password: 'NewPassword@000',
    });
    expect(expiredRes.status).toBe(400);
  });

  it('enforces atomic per-email cooldowns for reset & verification without plaintext email storage or enumeration', async () => {
    const captured = enableMockSmtpJsonTransport();
    env.EMAIL_COOLDOWN_SECONDS = 30;

    // Registration sends initial verification email cleanly and seeds cooldown
    const regRes = await request(app).post('/api/v1/auth/register').send({
      name: 'Cooldown Rider',
      email: 'Cooldown.User@Example.COM',
      phone: '9876543214',
      password: 'Password@123',
      role: ROLES.CUSTOMER,
    });
    expect(regRes.status).toBe(201);
    const token = regRes.body.data.accessToken;
    await processOutboxQueue();
    expect(captured).toHaveLength(1);

    // Immediate concurrent resendVerification hits per-email cooldown (429 + Retry-After)
    const [resend1, resend2] = await Promise.all([
      request(app).post('/api/v1/auth/resend-verification').set('Authorization', `Bearer ${token}`),
      request(app).post('/api/v1/auth/resend-verification').set('Authorization', `Bearer ${token}`),
    ]);
    expect(resend1.status).toBe(429);
    expect(resend2.status).toBe(429);
    expect(Number(resend1.headers['retry-after'])).toBeGreaterThan(0);
    expect(captured).toHaveLength(1);

    // Expire verification cooldown -> strictly 1 concurrent resend succeeds
    await EmailCooldown.updateMany({ action: 'EMAIL_VERIFICATION' }, { $set: { availableAt: new Date(Date.now() - 1000) } });
    const [postExpire1, postExpire2] = await Promise.all([
      request(app).post('/api/v1/auth/resend-verification').set('Authorization', `Bearer ${token}`),
      request(app).post('/api/v1/auth/resend-verification').set('Authorization', `Bearer ${token}`),
    ]);
    expect([postExpire1.status, postExpire2.status].sort((a, b) => a - b)).toEqual([200, 429]);
    await processOutboxQueue();
    expect(captured).toHaveLength(2);

    // Concurrent forgot-password requests (even with mixed casing/whitespace) -> strictly ONE reset token/email
    const concurrentForgot = await Promise.all([
      request(app).post('/api/v1/auth/forgot-password').send({ email: 'cooldown.user@example.com' }),
      request(app).post('/api/v1/auth/forgot-password').send({ email: '  COOLDOWN.USER@example.com ' }),
      request(app).post('/api/v1/auth/forgot-password').send({ email: 'Cooldown.User@Example.COM' }),
      request(app).post('/api/v1/auth/forgot-password').send({ email: 'cooldown.user@example.com' }),
    ]);
    const bodies = concurrentForgot.map((r) => r.body);
    concurrentForgot.forEach((r) => {
      expect(r.status).toBe(200);
      expect(r.body).toEqual(bodies[0]);
      expect(r.body.data).toBeNull();
    });
    await processOutboxQueue();
    expect(captured).toHaveLength(3);
    expect(await PasswordResetToken.countDocuments({})).toBe(1);

    // Confirm EmailCooldown records do not store plaintext email addresses
    const storedCooldowns = await EmailCooldown.find({}).lean();
    expect(storedCooldowns.length).toBeGreaterThanOrEqual(2);
    for (const row of storedCooldowns) {
      expect(row.emailHash).toMatch(/^[a-f0-9]{64}$/);
      expect(JSON.stringify(row)).not.toContain('cooldown.user@example.com');
    }
  });

  it('enforces SMTP timeouts, TLS rules, invalid sender rejection, unconfigured fallback, sanitized errors, and CLIENT_URL validation', async () => {
    // 1. Unconfigured fallback
    env.EMAIL_HOST = '';
    env.EMAIL_USER = '';
    env.EMAIL_PASSWORD = '';
    const unconfRes = await sendEmail({ to: 'a@example.com', subject: 'Hi', text: 'Test' });
    expect(unconfRes).toMatchObject({ sent: false, configured: false });

    // 2. Port 587 STARTTLS vs Port 465 SSL + bounded timeouts
    env.EMAIL_HOST = 'smtp.mailprovider.com';
    env.EMAIL_PORT = 587;
    env.EMAIL_USER = 'mailer';
    env.EMAIL_PASSWORD = 'super_secret_smtp_pw';
    env.EMAIL_FROM = 'FoodWeb <noreply@foodweb.app>';
    const opts587 = buildSmtpTransportOptions();
    expect(opts587.secure).toBe(false);
    expect(opts587.requireTLS).toBe(true);
    expect(opts587.connectionTimeout).toBe(10000);
    expect(opts587.greetingTimeout).toBe(10000);
    expect(opts587.socketTimeout).toBe(15000);
    expect(opts587.tls).toMatchObject({ minVersion: 'TLSv1.2', rejectUnauthorized: true });

    env.EMAIL_PORT = 465;
    const opts465 = buildSmtpTransportOptions();
    expect(opts465.secure).toBe(true);

    // 3. Insecure production SMTP rejected cleanly without attempting network call
    env.NODE_ENV = 'production';
    env.EMAIL_PORT = 25;
    expect(validateSmtpConfig()).toMatchObject({ configured: true, valid: false });
    const port25Res = await sendEmail({ to: 'a@example.com', subject: 'Hi', text: 'Test' });
    expect(port25Res.sent).toBe(false);
    expect(port25Res.reason).toMatch(/port 25/i);

    env.EMAIL_PORT = 587;
    env.EMAIL_HOST = 'localhost';
    expect(validateSmtpConfig()).toMatchObject({ configured: true, valid: false });

    // 4. Invalid sender rejected before sendMail
    env.NODE_ENV = 'test';
    env.EMAIL_HOST = 'smtp.mailprovider.com';
    const sendMailSpy = vi.fn().mockRejectedValue(
      new Error(
        'Failed AUTH c2VjcmV0 with super_secret_smtp_pw at smtp.mailprovider.com for victim@recipient.org via smtp://mailer:super_secret_smtp_pw@10.20.30.40:587\n    at Socket.connect'
      )
    );
    vi.spyOn(nodemailer, 'createTransport').mockReturnValue({ sendMail: sendMailSpy });
    resetEmailTransporter();

    const badSenderRes = await sendEmail({
      from: 'Bad <bad\r\n@foodweb.app>',
      to: 'a@example.com',
      subject: 'Hi',
      text: 'Test',
    });
    expect(badSenderRes).toMatchObject({ sent: false, configured: true });
    expect(badSenderRes.reason).toMatch(/Invalid sender/i);
    expect(sendMailSpy).not.toHaveBeenCalled();

    // 5. SMTP failures sanitize passwords, hostnames, emails, URIs, IP:port, AUTH tokens, and stack traces
    const errRes = await sendEmail({ to: 'a@example.com', subject: 'Hi', text: 'Test' });
    expect(errRes).toMatchObject({ sent: false, configured: true });
    expect(errRes.reason).not.toContain('super_secret_smtp_pw');
    expect(errRes.reason).not.toContain('smtp.mailprovider.com');
    expect(errRes.reason).not.toContain('victim@recipient.org');
    expect(errRes.reason).not.toContain('10.20.30.40');
    expect(errRes.reason).not.toContain('c2VjcmV0');
    expect(errRes.reason).not.toContain('at Socket.connect');
    expect(errRes.reason).toContain('<redacted-host>');
    expect(errRes.reason).toContain('<redacted-email>');

    // 6. CLIENT_URL validation across dev and production
    expect(
      normalizeAndValidateClientUrl('https://foodweb-eight-chi.vercel.app///', { isProduction: true })
        .primaryUrl
    ).toBe('https://foodweb-eight-chi.vercel.app');
    expect(normalizeAndValidateClientUrl('http://localhost:5173/', { isProduction: false }).primaryUrl).toBe(
      'http://localhost:5173'
    );
    expect(() => normalizeAndValidateClientUrl('http://example.com', { isProduction: true })).toThrow(
      /HTTPS/
    );
    expect(() =>
      normalizeAndValidateClientUrl('https://localhost:5173', { isProduction: true })
    ).toThrow(/localhost/i);
    expect(() =>
      normalizeAndValidateClientUrl('javascript:alert(1)', { isProduction: false })
    ).toThrow();
    expect(() => normalizeAndValidateClientUrl('not a valid url', { isProduction: true })).toThrow();

    env.NODE_ENV = 'production';
    env.MONGODB_URI = 'mongodb+srv://u:p@cluster/db';
    env.JWT_ACCESS_SECRET = 'a'.repeat(32);
    env.JWT_REFRESH_SECRET = 'b'.repeat(32);
    env.COOKIE_SECRET = 'c'.repeat(32);
    env.CLIENT_URL = 'https://foodweb-eight-chi.vercel.app/';
    env.EMAIL_OUTBOX_ENCRYPTION_KEY = '';
    expect(() => validateSecurityEnv()).toThrow(/EMAIL_OUTBOX_ENCRYPTION_KEY/);
    env.EMAIL_OUTBOX_ENCRYPTION_KEY =
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    env.CLIENT_URL = 'http://insecure.example.com';
    expect(() => validateSecurityEnv()).toThrow(/HTTPS/);
    env.CLIENT_URL = 'https://foodweb-eight-chi.vercel.app/';
    expect(() => validateSecurityEnv()).not.toThrow();
  });

  it('validates sanitizeEmailUrl schemes, HMAC cooldown keys, cooldown parity across states, atomic reset failure rollback, and verifyEmail replay/expiry', async () => {
    // 1. sanitizeEmailUrl rejects unsafe schemes & malformed URLs independently of escapeHtml
    expect(() => sanitizeEmailUrl('javascript:alert(1)')).toThrow();
    expect(() => sanitizeEmailUrl('data:text/html,<script>alert(1)</script>')).toThrow();
    expect(() => sanitizeEmailUrl('vbscript:msgbox(1)')).toThrow();
    expect(() => sanitizeEmailUrl('file:///etc/passwd')).toThrow();
    expect(() => sanitizeEmailUrl('not a valid url')).toThrow();
    expect(() => sanitizeEmailUrl('http://example.com/verify', { isProduction: true })).toThrow();
    expect(() => sanitizeEmailUrl('https://localhost:5173/verify', { isProduction: true })).toThrow();
    expect(
      sanitizeEmailUrl('https://foodweb-eight-chi.vercel.app/verify-email?token=abc', {
        isProduction: true,
      })
    ).toBe('https://foodweb-eight-chi.vercel.app/verify-email?token=abc');
    expect(
      sanitizeEmailUrl('http://localhost:5173/verify-email?token=abc', { isProduction: false })
    ).toBe('http://localhost:5173/verify-email?token=abc');

    // 2. Keyed HMAC cooldown hashing consistency & missing production secret guard
    env.COOKIE_SECRET = 'shared-instance-secret';
    const digestA = hashCooldownEmail('Alice@Example.com');
    const digestB = hashCooldownEmail('  alice@example.com  ');
    expect(digestA).toBe(digestB);
    const unkeyedSha = crypto.createHash('sha256').update('alice@example.com').digest('hex');
    expect(digestA).not.toBe(unkeyedSha);
    env.NODE_ENV = 'production';
    env.COOKIE_SECRET = '';
    expect(() => hashCooldownEmail('alice@example.com')).toThrow(/COOKIE_SECRET/);

    // Reset test env & enable mock SMTP transport
    env.NODE_ENV = 'test';
    env.COOKIE_SECRET = origEnv.COOKIE_SECRET;
    env.EMAIL_COOLDOWN_SECONDS = 30;
    const captured = enableMockSmtpJsonTransport();

    // 3. Forgot-password parity during active cooldown across active, nonexistent, and suspended accounts
    const activeUser = await User.create({
      name: 'Parity Active',
      email: 'parity-active@example.com',
      phone: '9876543215',
      password: 'Password@123',
      role: ROLES.CUSTOMER,
      accountStatus: ACCOUNT_STATUS.ACTIVE,
    });
    await User.create({
      name: 'Parity Suspended',
      email: 'parity-susp@example.com',
      phone: '9876543216',
      password: 'Password@123',
      role: ROLES.CUSTOMER,
      accountStatus: ACCOUNT_STATUS.SUSPENDED,
    });

    const firstA = await request(app).post('/api/v1/auth/forgot-password').send({ email: activeUser.email });
    const firstM = await request(app).post('/api/v1/auth/forgot-password').send({ email: 'parity-none@example.com' });
    const firstS = await request(app).post('/api/v1/auth/forgot-password').send({ email: 'parity-susp@example.com' });

    const secondA = await request(app).post('/api/v1/auth/forgot-password').send({ email: activeUser.email });
    const secondM = await request(app).post('/api/v1/auth/forgot-password').send({ email: 'parity-none@example.com' });
    const secondS = await request(app).post('/api/v1/auth/forgot-password').send({ email: 'parity-susp@example.com' });

    for (const r of [firstA, firstM, firstS, secondA, secondM, secondS]) {
      expect(r.status).toBe(200);
      expect(r.body).toEqual(firstA.body);
      expect(r.body.data).toBeNull();
    }
    await processOutboxQueue();
    expect(captured).toHaveLength(1);

    // 4. Atomic password reset preserves unused token & original password if User.prototype.save fails
    const rawResetToken = new URL(captured[0].parsed.text.match(/https?:\/\/\S+/)[0]).searchParams.get('token');
    const saveSpy = vi.spyOn(User.prototype, 'save').mockRejectedValueOnce(new Error('Simulated DB write error'));
    const failedResetRes = await request(app).post('/api/v1/auth/reset-password').send({
      email: activeUser.email,
      token: rawResetToken,
      password: 'FailedNewPassword@123',
    });
    expect(failedResetRes.status).toBe(500);
    saveSpy.mockRestore();

    // Token must remain unburned so valid retry succeeds, and old password still works before retry
    const tokenAfterFailedSave = await PasswordResetToken.findOne({ tokenHash: hashToken(rawResetToken) });
    expect(tokenAfterFailedSave.usedAt).toBeNull();
    const retryResetRes = await request(app).post('/api/v1/auth/reset-password').send({
      email: activeUser.email,
      token: rawResetToken,
      password: 'RecoveredPassword@123',
    });
    expect(retryResetRes.status).toBe(200);
    expect(
      (
        await request(app)
          .post('/api/v1/auth/login')
          .send({ email: activeUser.email, password: 'RecoveredPassword@123' })
      ).status
    ).toBe(200);

    // 5. Email verification single-use replay and expired-token rejection
    const rawVerifyTok = generateSecureRandomToken(24);
    const verifyUser = await User.create({
      name: 'Verify Replay User',
      email: 'verify-replay@example.com',
      phone: '9876543217',
      password: 'Password@123',
      role: ROLES.CUSTOMER,
      isEmailVerified: false,
      emailVerificationTokenHash: hashToken(rawVerifyTok),
      emailVerificationExpires: new Date(Date.now() + 60 * 60 * 1000),
    });

    const okVerify = await request(app)
      .post('/api/v1/auth/verify-email')
      .send({ email: verifyUser.email, token: rawVerifyTok });
    expect(okVerify.status).toBe(200);
    expect(okVerify.body.data).toEqual({ verified: true });

    const replayVerify = await request(app)
      .post('/api/v1/auth/verify-email')
      .send({ email: verifyUser.email, token: rawVerifyTok });
    expect(replayVerify.status).toBe(400);

    const expiredVerifyTok = generateSecureRandomToken(24);
    await User.findByIdAndUpdate(verifyUser._id, {
      $set: {
        isEmailVerified: false,
        emailVerificationTokenHash: hashToken(expiredVerifyTok),
        emailVerificationExpires: new Date(Date.now() - 5000),
      },
    });
    const expiredVerify = await request(app)
      .post('/api/v1/auth/verify-email')
      .send({ email: verifyUser.email, token: expiredVerifyTok });
    expect(expiredVerify.status).toBe(400);
  });
});
