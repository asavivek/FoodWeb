import express from 'express';
import request from 'supertest';
import { describe, it, expect, vi, afterEach } from 'vitest';
import nodemailer from 'nodemailer';
import { env } from '../src/config/env.js';
import { isEmailConfigured, sendEmail } from '../src/services/emailService.js';
import { uploadSingleImage } from '../src/middleware/upload.js';
import { uploadImage } from '../src/controllers/uploadController.js';
import { errorHandler } from '../src/middleware/errorHandler.js';

describe('Nodemailer v10 Email Service', () => {
  const origHost = env.EMAIL_HOST;
  const origUser = env.EMAIL_USER;
  const origPass = env.EMAIL_PASSWORD;

  afterEach(() => {
    env.EMAIL_HOST = origHost;
    env.EMAIL_USER = origUser;
    env.EMAIL_PASSWORD = origPass;
    vi.restoreAllMocks();
  });

  it('reports unconfigured cleanly without throwing when SMTP credentials are missing', async () => {
    env.EMAIL_HOST = '';
    env.EMAIL_USER = '';
    env.EMAIL_PASSWORD = '';

    expect(isEmailConfigured()).toBe(false);
    const res = await sendEmail({
      to: 'user@example.com',
      subject: 'Test',
      text: 'Hello',
    });
    expect(res.sent).toBe(false);
    expect(res.configured).toBe(false);
  });

  it('creates a valid Nodemailer v10 SMTP transporter and handles transport errors safely', async () => {
    const transporter = nodemailer.createTransport({
      host: 'smtp.example.com',
      port: 587,
      secure: false,
      auth: { user: 'u', pass: 'p' },
    });
    expect(typeof transporter.sendMail).toBe('function');

    env.EMAIL_HOST = 'smtp.example.com';
    env.EMAIL_USER = 'u';
    env.EMAIL_PASSWORD = 'p';

    const spy = vi.spyOn(nodemailer, 'createTransport').mockReturnValue({
      sendMail: vi.fn().mockRejectedValue(new Error('SMTP connection refused')),
    });

    const res = await sendEmail({
      to: 'user@example.com',
      subject: 'Order Confirmation',
      text: 'Order placed',
    });
    expect(res.sent).toBe(false);
    expect(res.configured).toBe(true);
    expect(res.reason).toContain('SMTP connection refused');
    spy.mockRestore();
  });
});

describe('Multer v2 Image Upload Middleware & Error Handling', () => {
  function createUploadTestApp() {
    const app = express();
    app.post('/upload', uploadSingleImage, uploadImage);
    app.use(errorHandler);
    return app;
  }

  it('rejects requests without an image file (400)', async () => {
    const app = createUploadTestApp();
    const res = await request(app).post('/upload');
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/select an image/i);
  });

  it('rejects unsupported MIME types via fileFilter (400)', async () => {
    const app = createUploadTestApp();
    const res = await request(app)
      .post('/upload')
      .attach('image', Buffer.from('not an image'), {
        filename: 'test.txt',
        contentType: 'text/plain',
      });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/Only JPEG, PNG, and WebP/i);
  });

  it('enforces 5MB file size limit via MulterError (400)', async () => {
    const app = createUploadTestApp();
    const oversized = Buffer.alloc(5 * 1024 * 1024 + 1024, 1);
    const res = await request(app)
      .post('/upload')
      .attach('image', oversized, {
        filename: 'huge.jpg',
        contentType: 'image/jpeg',
      });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/File too large/i);
  });

  it('buffers valid JPEG via memoryStorage and fails transparently (503) when Cloudinary keys are missing', async () => {
    const origCloud = env.CLOUDINARY_CLOUD_NAME;
    env.CLOUDINARY_CLOUD_NAME = '';
    const app = createUploadTestApp();
    const res = await request(app)
      .post('/upload')
      .attach('image', Buffer.from([0xff, 0xd8, 0xff, 0xe0]), {
        filename: 'dish.jpg',
        contentType: 'image/jpeg',
      });
    env.CLOUDINARY_CLOUD_NAME = origCloud;
    expect(res.status).toBe(503);
    expect(res.body.message).toMatch(/Cloudinary is not configured/i);
  });
});
