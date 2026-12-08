import { EventEmitter } from 'node:events';
import request from 'supertest';
import { v2 as cloudinary } from 'cloudinary';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { connectDB, disconnectDB } from '../src/config/db.js';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import { User } from '../src/models/User.js';
import { Restaurant } from '../src/models/Restaurant.js';
import { Category } from '../src/models/Category.js';
import { MenuItem } from '../src/models/MenuItem.js';
import { SupportTicket } from '../src/models/SupportTicket.js';
import { UploadedAsset } from '../src/models/UploadedAsset.js';
import { APPROVAL_STATUS, ROLES } from '../src/utils/constants.js';

let mongod;
let app;

// Minimal valid magic-byte buffers for JPEG, PNG, and WebP
const VALID_JPEG = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]),
  Buffer.from('JFIF_PAYLOAD_DATA'),
]);
const VALID_PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('IHDR_PAYLOAD_DATA'),
]);
const VALID_WEBP = Buffer.concat([
  Buffer.from('RIFF'),
  Buffer.from([0x24, 0x00, 0x00, 0x00]),
  Buffer.from('WEBP'),
  Buffer.from('VP8 '),
]);

function mockCloudinarySdk({ uploadDelayMs = 0, failUpload = false } = {}) {
  let seq = 0;
  const uploadSpy = vi
    .spyOn(cloudinary.uploader, 'upload_stream')
    .mockImplementation((options, cb) => {
      const stream = new EventEmitter();
      stream.destroy = vi.fn();
      stream.end = () => {
        if (uploadDelayMs > 0) return; // stays hung for timeout tests
        if (failUpload) {
          return cb(new Error('secret_upstream_cloudinary_token_error'), null);
        }
        seq += 1;
        const pid = options.public_id || `mock/${seq}`;
        const isPrivate = options.type === 'authenticated';
        cb(null, {
          public_id: pid,
          format: 'jpg',
          secure_url: isPrivate
            ? `https://res.cloudinary.com/demo/image/authenticated/${pid}.jpg`
            : `https://res.cloudinary.com/demo/image/upload/${pid}.jpg`,
        });
      };
      return stream;
    });

  const destroySpy = vi
    .spyOn(cloudinary.uploader, 'destroy')
    .mockResolvedValue({ result: 'ok' });

  const privateUrlSpy = vi
    .spyOn(cloudinary.utils, 'private_download_url')
    .mockImplementation((publicId, format, opts) =>
      `https://api.cloudinary.com/v1_1/demo/image/download?public_id=${encodeURIComponent(publicId)}&format=${format}&type=${opts.type}&expires_at=${opts.expires_at}&signature=mock_hmac`
    );

  return { uploadSpy, destroySpy, privateUrlSpy };
}

beforeAll(async () => {
  process.env.NODE_ENV = 'test';
  mongod = await MongoMemoryServer.create();
  await connectDB(mongod.getUri());
  await UploadedAsset.createIndexes();
  app = createApp();
}, 60000);

afterAll(async () => {
  await disconnectDB();
  if (mongod) await mongod.stop();
});

beforeEach(async () => {
  vi.restoreAllMocks();
  delete process.env.FORCE_RATE_LIMIT_TEST;
  await Promise.all([
    User.deleteMany({}),
    Restaurant.deleteMany({}),
    Category.deleteMany({}),
    MenuItem.deleteMany({}),
    SupportTicket.deleteMany({}),
    UploadedAsset.deleteMany({}),
  ]);
});

async function registerRole(role, email, extra = {}) {
  const res = await request(app).post('/api/v1/auth/register').send({
    name: `${role} User`,
    email,
    password: 'Password@123',
    phone: '9876543210',
    role,
    ...extra,
  });
  return {
    user: res.body.data.user,
    token: res.body.data.accessToken,
    restaurant: res.body.data.restaurant,
  };
}

describe('Phase 10 - Cloudinary Upload Security, Magic Bytes, IDOR, KYC Privacy & Cleanup', () => {
  it('blocks MIME spoofing with magic-byte validation, enforces role folder RBAC, and rejects unsafe URLs', async () => {
    const prevName = env.CLOUDINARY_CLOUD_NAME;
    const prevKey = env.CLOUDINARY_API_KEY;
    const prevSecret = env.CLOUDINARY_API_SECRET;
    env.CLOUDINARY_CLOUD_NAME = 'demo-cloud';
    env.CLOUDINARY_API_KEY = 'demo-key';
    env.CLOUDINARY_API_SECRET = 'demo-secret';

    try {
      const { uploadSpy } = mockCloudinarySdk();
      const customer = await registerRole(ROLES.CUSTOMER, 'cust-upload@test.com');
      const owner = await registerRole(ROLES.RESTAURANT, 'owner-upload@test.com', {
        restaurantDetails: {
          restaurantName: 'Safe Kitchen',
          cuisineTypes: ['Indian'],
          address: { addressLine: '1 St', city: 'Bengaluru', state: 'KA', postalCode: '560001' },
        },
      });
      const rider = await registerRole(ROLES.DELIVERY, 'rider-upload@test.com');

      // 1. Spoofed HTML payload labeled image/jpeg -> rejected 400 BEFORE reaching Cloudinary
      const spoofedHtml = await request(app)
        .post('/api/v1/uploads/image')
        .set('Authorization', `Bearer ${customer.token}`)
        .field('folder', 'foodweb/avatars')
        .attach('image', Buffer.from('<html><script>alert(1)</script></html>'), {
          filename: 'evil.jpg',
          contentType: 'image/jpeg',
        });
      expect(spoofedHtml.status).toBe(400);
      expect(spoofedHtml.body.message).toMatch(/signature/i);
      expect(uploadSpy).not.toHaveBeenCalled();

      // 2. Mismatched PNG bytes labeled image/jpeg -> rejected 400
      const mismatchRes = await request(app)
        .post('/api/v1/uploads/image')
        .set('Authorization', `Bearer ${customer.token}`)
        .field('folder', 'foodweb/avatars')
        .attach('image', VALID_PNG, {
          filename: 'wrong.jpg',
          contentType: 'image/jpeg',
        });
      expect(mismatchRes.status).toBe(400);
      expect(mismatchRes.body.message).toMatch(/does not match/i);

      // 3. Valid WebP succeeds in customer-authorized foodweb/support & foodweb/avatars
      const okSupport = await request(app)
        .post('/api/v1/uploads/image')
        .set('Authorization', `Bearer ${customer.token}`)
        .field('folder', 'foodweb/support')
        .attach('image', VALID_WEBP, {
          filename: 'proof.webp',
          contentType: 'image/webp',
        });
      expect(okSupport.status).toBe(201);
      expect(okSupport.body.data.publicId).toContain(`foodweb/support/${customer.user._id}`);

      // 4. Unauthorized folder access rejected per role (403 / 400)
      for (const restricted of ['foodweb/menu', 'foodweb/logos', 'foodweb/banners', 'foodweb/kyc', 'foodweb/uploads']) {
        const deny = await request(app)
          .post('/api/v1/uploads/image')
          .set('Authorization', `Bearer ${customer.token}`)
          .field('folder', restricted)
          .attach('image', VALID_JPEG, { filename: 'a.jpg', contentType: 'image/jpeg' });
        expect(deny.status).toBe(403);
      }

      const restOnKyc = await request(app)
        .post('/api/v1/uploads/image')
        .set('Authorization', `Bearer ${owner.token}`)
        .field('folder', 'foodweb/kyc')
        .attach('image', VALID_JPEG, { filename: 'a.jpg', contentType: 'image/jpeg' });
      expect(restOnKyc.status).toBe(403);

      const riderOnMenu = await request(app)
        .post('/api/v1/uploads/image')
        .set('Authorization', `Bearer ${rider.token}`)
        .field('folder', 'foodweb/menu')
        .attach('image', VALID_JPEG, { filename: 'a.jpg', contentType: 'image/jpeg' });
      expect(riderOnMenu.status).toBe(403);

      const unknownFolder = await request(app)
        .post('/api/v1/uploads/image')
        .set('Authorization', `Bearer ${owner.token}`)
        .field('folder', 'foodweb/arbitrary')
        .attach('image', VALID_JPEG, { filename: 'a.jpg', contentType: 'image/jpeg' });
      expect(unknownFolder.status).toBe(400);

      // 5. Unsafe javascript:/ftp: URL rejection on user profile & support tickets
      const badProfileUrl = await request(app)
        .patch('/api/v1/users/profile')
        .set('Authorization', `Bearer ${customer.token}`)
        .send({ profileImage: { url: 'javascript:alert(1)', publicId: '' } });
      expect(badProfileUrl.status).toBe(400);

      const badTicketUrl = await request(app)
        .post('/api/v1/support/tickets')
        .set('Authorization', `Bearer ${customer.token}`)
        .send({
          category: 'OTHER',
          subject: 'Broken image link',
          description: 'Testing scheme validation on support ticket',
          attachments: [{ url: 'ftp://malicious.example.com/x.png' }],
        });
      expect(badTicketUrl.status).toBe(400);
    } finally {
      env.CLOUDINARY_CLOUD_NAME = prevName;
      env.CLOUDINARY_API_KEY = prevKey;
      env.CLOUDINARY_API_SECRET = prevSecret;
    }
  });

  it('prevents cross-tenant publicId IDOR injection, preserves old images on DB save failure, respects multi-record references, and cleans cleared images', async () => {
    const prevName = env.CLOUDINARY_CLOUD_NAME;
    const prevKey = env.CLOUDINARY_API_KEY;
    const prevSecret = env.CLOUDINARY_API_SECRET;
    env.CLOUDINARY_CLOUD_NAME = 'demo-cloud';
    env.CLOUDINARY_API_KEY = 'demo-key';
    env.CLOUDINARY_API_SECRET = 'demo-secret';

    try {
      const { destroySpy } = mockCloudinarySdk();

      const ownerA = await registerRole(ROLES.RESTAURANT, 'ownera-p10@test.com', {
        restaurantDetails: {
          restaurantName: 'Kitchen A',
          cuisineTypes: ['Indian'],
          address: { addressLine: '1 A Rd', city: 'Bengaluru', state: 'KA', postalCode: '560001' },
        },
      });
      const ownerB = await registerRole(ROLES.RESTAURANT, 'ownerb-p10@test.com', {
        restaurantDetails: {
          restaurantName: 'Kitchen B',
          cuisineTypes: ['Chinese'],
          address: { addressLine: '2 B Rd', city: 'Bengaluru', state: 'KA', postalCode: '560002' },
        },
      });
      const restA = await Restaurant.findOne({ ownerId: ownerA.user._id });
      const catA = await Category.create({ restaurantId: restA._id, name: 'Starters' });
      const restB = await Restaurant.findOne({ ownerId: ownerB.user._id });
      const catB = await Category.create({ restaurantId: restB._id, name: 'Mains' });

      // Upload dish image for A and dish image for B
      const upA1 = await request(app)
        .post('/api/v1/uploads/image')
        .set('Authorization', `Bearer ${ownerA.token}`)
        .field('folder', 'foodweb/menu')
        .attach('image', VALID_JPEG, { filename: 'dishA1.jpg', contentType: 'image/jpeg' });
      const upA2 = await request(app)
        .post('/api/v1/uploads/image')
        .set('Authorization', `Bearer ${ownerA.token}`)
        .field('folder', 'foodweb/menu')
        .attach('image', VALID_JPEG, { filename: 'dishA2.jpg', contentType: 'image/jpeg' });
      const upB1 = await request(app)
        .post('/api/v1/uploads/image')
        .set('Authorization', `Bearer ${ownerB.token}`)
        .field('folder', 'foodweb/menu')
        .attach('image', VALID_JPEG, { filename: 'dishB1.jpg', contentType: 'image/jpeg' });
      expect(upA1.status).toBe(201);
      expect(upB1.status).toBe(201);

      // Owner A creates dish with upA1
      const itemARes = await request(app)
        .post('/api/v1/menu')
        .set('Authorization', `Bearer ${ownerA.token}`)
        .send({ categoryId: catA._id, name: 'Dosa', price: 120, image: upA1.body.data });
      expect(itemARes.status).toBe(201);
      const itemAId = itemARes.body.data.item._id;

      // Cross-tenant IDOR: Owner B tries to attach Owner A's publicId to Dish B -> blocked 403!
      const idorCreate = await request(app)
        .post('/api/v1/menu')
        .set('Authorization', `Bearer ${ownerB.token}`)
        .send({ categoryId: catB._id, name: 'Noodles', price: 180, image: upA1.body.data });
      expect(idorCreate.status).toBe(403);

      // Client-fabricated arbitrary publicId -> blocked 403!
      const forgedCreate = await request(app)
        .post('/api/v1/menu')
        .set('Authorization', `Bearer ${ownerB.token}`)
        .send({
          categoryId: catB._id,
          name: 'Forged',
          price: 180,
          image: { url: 'https://res.cloudinary.com/demo/image/upload/victim.jpg', publicId: 'foodweb/menu/victim-id' },
        });
      expect(forgedCreate.status).toBe(403);

      // Non-owner cannot delete Owner A's uploaded asset directly (403)
      const crossDelete = await request(app)
        .delete('/api/v1/uploads/image')
        .set('Authorization', `Bearer ${ownerB.token}`)
        .send({ publicId: upA2.body.data.publicId });
      expect(crossDelete.status).toBe(403);

      // Failed DB save preserves old image (deleteImage NOT called when item.save throws!)
      const saveSpy = vi.spyOn(MenuItem.prototype, 'save').mockRejectedValueOnce(new Error('DB write error'));
      const failedUpdate = await request(app)
        .patch(`/api/v1/menu/${itemAId}`)
        .set('Authorization', `Bearer ${ownerA.token}`)
        .send({ image: upA2.body.data });
      saveSpy.mockRestore();
      expect(failedUpdate.status).toBe(500);
      expect(destroySpy).not.toHaveBeenCalled();

      // Still-referenced protection: create Dish A2 ALSO referencing upA1 -> replacing Dish A image skips destroy!
      const itemA2Res = await request(app)
        .post('/api/v1/menu')
        .set('Authorization', `Bearer ${ownerA.token}`)
        .send({ categoryId: catA._id, name: 'Idli', price: 80, image: upA1.body.data });
      expect(itemA2Res.status).toBe(201);

      const replaceShared = await request(app)
        .patch(`/api/v1/menu/${itemAId}`)
        .set('Authorization', `Bearer ${ownerA.token}`)
        .send({ image: upA2.body.data });
      expect(replaceShared.status).toBe(200);
      expect(destroySpy).not.toHaveBeenCalled(); // upA1 still referenced by Dish A2!

      // Deleting referenced asset directly returns 409 Conflict
      const delRef = await request(app)
        .delete('/api/v1/uploads/image')
        .set('Authorization', `Bearer ${ownerA.token}`)
        .send({ publicId: upA1.body.data.publicId });
      expect(delRef.status).toBe(409);

      // Clearing Dish A2 image ({ url: '', publicId: '' }) deletes unreferenced upA1 AFTER save
      const clearRes = await request(app)
        .patch(`/api/v1/menu/${itemA2Res.body.data.item._id}`)
        .set('Authorization', `Bearer ${ownerA.token}`)
        .send({ image: { url: '', publicId: '' } });
      expect(clearRes.status).toBe(200);
      expect(destroySpy).toHaveBeenCalledWith(
        upA1.body.data.publicId,
        expect.objectContaining({ resource_type: 'image', type: 'upload' })
      );
    } finally {
      env.CLOUDINARY_CLOUD_NAME = prevName;
      env.CLOUDINARY_API_KEY = prevKey;
      env.CLOUDINARY_API_SECRET = prevSecret;
    }
  });

  it('stores delivery KYC documents privately, generates short-lived signed URLs for authorized roles only, and cleans up removed KYC assets', async () => {
    const prevName = env.CLOUDINARY_CLOUD_NAME;
    const prevKey = env.CLOUDINARY_API_KEY;
    const prevSecret = env.CLOUDINARY_API_SECRET;
    env.CLOUDINARY_CLOUD_NAME = 'demo-cloud';
    env.CLOUDINARY_API_KEY = 'demo-key';
    env.CLOUDINARY_API_SECRET = 'demo-secret';

    try {
      const { uploadSpy, destroySpy } = mockCloudinarySdk();
      const rider1 = await registerRole(ROLES.DELIVERY, 'rider1-kyc@test.com');
      const rider2 = await registerRole(ROLES.DELIVERY, 'rider2-kyc@test.com');
      const customer = await registerRole(ROLES.CUSTOMER, 'cust-kyc@test.com');

      await User.create({
        name: 'Admin KYC',
        email: 'admin-kyc@test.com',
        password: 'Password@123',
        phone: '9999999922',
        role: ROLES.ADMIN,
      });
      const adminToken = (
        await request(app)
          .post('/api/v1/auth/login')
          .send({ email: 'admin-kyc@test.com', password: 'Password@123' })
      ).body.data.accessToken;

      const kycUp = await request(app)
        .post('/api/v1/uploads/image')
        .set('Authorization', `Bearer ${rider1.token}`)
        .field('folder', 'foodweb/kyc')
        .attach('image', VALID_PNG, { filename: 'license.png', contentType: 'image/png' });
      expect(kycUp.status).toBe(201);
      expect(kycUp.body.data.isPrivate).toBe(true);
      expect(kycUp.body.data.deliveryType).toBe('authenticated');
      expect(uploadSpy).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'authenticated', access_mode: 'authenticated' }),
        expect.any(Function)
      );

      const kycPublicId = kycUp.body.data.publicId;
      // Save KYC document on Rider 1 profile
      const saveKyc = await request(app)
        .patch('/api/v1/delivery/profile')
        .set('Authorization', `Bearer ${rider1.token}`)
        .send({
          documents: [
            { label: 'Driving License', url: kycUp.body.data.url, publicId: kycPublicId },
          ],
        });
      expect(saveKyc.status).toBe(200);
      expect(saveKyc.body.data.user.deliveryProfile.documents[0].url).toContain('signature=mock_hmac');

      // Ensure raw DB document does NOT persist permanent public URL
      const rawUserDoc = await User.findById(rider1.user._id);
      expect(rawUserDoc.deliveryProfile.documents[0].url).toBe('');
      expect(rawUserDoc.deliveryProfile.documents[0].publicId).toBe(kycPublicId);

      // Owner rider1 and admin can obtain signed access URLs; customer and unrelated rider2 get 403
      const ownerSigned = await request(app)
        .get(`/api/v1/uploads/kyc/signed-url?publicId=${encodeURIComponent(kycPublicId)}`)
        .set('Authorization', `Bearer ${rider1.token}`);
      expect(ownerSigned.status).toBe(200);
      expect(ownerSigned.body.data.signedUrl).toContain('type=authenticated');

      const adminSigned = await request(app)
        .get(`/api/v1/uploads/kyc/signed-url?publicId=${encodeURIComponent(kycPublicId)}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(adminSigned.status).toBe(200);

      expect(
        (
          await request(app)
            .get(`/api/v1/uploads/kyc/signed-url?publicId=${encodeURIComponent(kycPublicId)}`)
            .set('Authorization', `Bearer ${customer.token}`)
        ).status
      ).toBe(403);
      expect(
        (
          await request(app)
            .get(`/api/v1/uploads/kyc/signed-url?publicId=${encodeURIComponent(kycPublicId)}`)
            .set('Authorization', `Bearer ${rider2.token}`)
        ).status
      ).toBe(403);

      // Admin listDeliveryPartners hydrates short-lived signed URLs
      const adminList = await request(app)
        .get('/api/v1/admin/delivery-partners')
        .set('Authorization', `Bearer ${adminToken}`);
      const r1Entry = adminList.body.data.partners.find((p) => p._id === rider1.user._id);
      expect(r1Entry.deliveryProfile.documents[0].url).toContain('signature=mock_hmac');

      // Removing KYC document deletes authenticated asset cleanly
      const removeKyc = await request(app)
        .patch('/api/v1/delivery/profile')
        .set('Authorization', `Bearer ${rider1.token}`)
        .send({ documents: [] });
      expect(removeKyc.status).toBe(200);
      expect(destroySpy).toHaveBeenCalledWith(
        kycPublicId,
        expect.objectContaining({ type: 'authenticated', invalidate: true })
      );

      // Legacy URL-only KYC document is flagged on /admin/delivery-partners and hidden from /admin/users
      await User.findByIdAndUpdate(rider2.user._id, {
        $set: {
          'deliveryProfile.documents': [
            { label: 'Legacy License', url: 'https://res.cloudinary.com/demo/image/upload/legacy.jpg', publicId: '' },
          ],
        },
      });
      const adminUsers = await request(app)
        .get('/api/v1/admin/users?role=DELIVERY')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(adminUsers.status).toBe(200);
      const r2UserRow = adminUsers.body.data.users.find((u) => u._id === rider2.user._id);
      expect(r2UserRow.deliveryProfile?.documents).toBeUndefined();

      const adminPartnersAfter = await request(app)
        .get('/api/v1/admin/delivery-partners')
        .set('Authorization', `Bearer ${adminToken}`);
      const r2PartnerRow = adminPartnersAfter.body.data.partners.find((p) => p._id === rider2.user._id);
      expect(r2PartnerRow.deliveryProfile.documents[0].isLegacyPublicUrl).toBe(true);
    } finally {
      env.CLOUDINARY_CLOUD_NAME = prevName;
      env.CLOUDINARY_API_KEY = prevKey;
      env.CLOUDINARY_API_SECRET = prevSecret;
    }
  });

  it('sanitizes Cloudinary provider failures, handles stream timeouts, and enforces upload rate limiting', async () => {
    const prevName = env.CLOUDINARY_CLOUD_NAME;
    const prevKey = env.CLOUDINARY_API_KEY;
    const prevSecret = env.CLOUDINARY_API_SECRET;
    env.CLOUDINARY_CLOUD_NAME = 'demo-cloud';
    env.CLOUDINARY_API_KEY = 'demo-key';
    env.CLOUDINARY_API_SECRET = 'demo-secret';

    try {
      const user = await registerRole(ROLES.CUSTOMER, 'limit-upload@test.com');

      // 1. Provider error returns sanitized 502 without leaking upstream secrets
      mockCloudinarySdk({ failUpload: true });
      const errRes = await request(app)
        .post('/api/v1/uploads/image')
        .set('Authorization', `Bearer ${user.token}`)
        .field('folder', 'foodweb/avatars')
        .attach('image', VALID_JPEG, { filename: 'a.jpg', contentType: 'image/jpeg' });
      expect(errRes.status).toBe(502);
      expect(errRes.body.message).toBe('Image upload provider failed. Please try again.');
      expect(errRes.body.message).not.toContain('secret_upstream_cloudinary_token_error');

      // 2. Upload timeout returns clean 504
      vi.restoreAllMocks();
      const service = await import('../src/services/cloudinaryService.js');
      mockCloudinarySdk({ uploadDelayMs: 5000 });
      await expect(
        service.uploadImageBuffer(VALID_JPEG, 'foodweb/avatars', { timeoutMs: 30 })
      ).rejects.toMatchObject({ statusCode: 504 });

      // 3. Dedicated upload rate limiter blocks excessive requests cleanly with 429
      vi.restoreAllMocks();
      mockCloudinarySdk();
      process.env.FORCE_RATE_LIMIT_TEST = 'true';
      let hit429 = false;
      for (let i = 0; i < 27; i += 1) {
        const res = await request(app)
          .post('/api/v1/uploads/image')
          .set('Authorization', `Bearer ${user.token}`)
          .field('folder', 'foodweb/avatars')
          .attach('image', VALID_JPEG, { filename: 'r.jpg', contentType: 'image/jpeg' });
        if (res.status === 429) {
          hit429 = true;
          expect(res.body.message).toMatch(/Upload rate limit exceeded/i);
          break;
        }
      }
      expect(hit429).toBe(true);
    } finally {
      delete process.env.FORCE_RATE_LIMIT_TEST;
      env.CLOUDINARY_CLOUD_NAME = prevName;
      env.CLOUDINARY_API_KEY = prevKey;
      env.CLOUDINARY_API_SECRET = prevSecret;
    }
  });

  it('records failed Cloudinary deletions cleanly and supports user and admin retry recovery', async () => {
    const prevName = env.CLOUDINARY_CLOUD_NAME;
    const prevKey = env.CLOUDINARY_API_KEY;
    const prevSecret = env.CLOUDINARY_API_SECRET;
    env.CLOUDINARY_CLOUD_NAME = 'demo-cloud';
    env.CLOUDINARY_API_KEY = 'demo-key';
    env.CLOUDINARY_API_SECRET = 'demo-secret';

    try {
      const user = await registerRole(ROLES.CUSTOMER, 'recover-user@test.com');
      await User.create({
        name: 'Recovery Admin',
        email: 'recover-admin@test.com',
        password: 'Password@123',
        phone: '9999999900',
        role: ROLES.ADMIN,
      });
      const adminLogin = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'recover-admin@test.com', password: 'Password@123' });
      const adminToken = adminLogin.body.data.accessToken;

      mockCloudinarySdk();
      const up1 = await request(app)
        .post('/api/v1/uploads/image')
        .set('Authorization', `Bearer ${user.token}`)
        .field('folder', 'foodweb/avatars')
        .attach('image', VALID_JPEG, { filename: 'u1.jpg', contentType: 'image/jpeg' });
      const pid1 = up1.body.data.publicId;

      const up2 = await request(app)
        .post('/api/v1/uploads/image')
        .set('Authorization', `Bearer ${user.token}`)
        .field('folder', 'foodweb/avatars')
        .attach('image', VALID_JPEG, { filename: 'u2.jpg', contentType: 'image/jpeg' });
      const pid2 = up2.body.data.publicId;

      // Transient Cloudinary destroy failure on manual delete -> returns 502 and records cleanupFailed
      vi.restoreAllMocks();
      const destroyFailSpy = vi
        .spyOn(cloudinary.uploader, 'destroy')
        .mockRejectedValue(new Error('Upstream timeout'));
      vi.spyOn(cloudinary.uploader, 'upload_stream').mockImplementation(() => ({ end: () => {}, on: () => {} }));

      const failDel1 = await request(app)
        .delete('/api/v1/uploads/image')
        .set('Authorization', `Bearer ${user.token}`)
        .send({ publicId: pid1 });
      expect(failDel1.status).toBe(502);

      const failDel2 = await request(app)
        .delete('/api/v1/uploads/image')
        .set('Authorization', `Bearer ${user.token}`)
        .send({ publicId: pid2 });
      expect(failDel2.status).toBe(502);
      expect(destroyFailSpy).toHaveBeenCalledTimes(2);

      const recorded1 = await UploadedAsset.findOne({ publicId: pid1 });
      expect(recorded1.cleanupFailed).toBe(true);
      expect(recorded1.cleanupAttempts).toBe(1);
      expect(recorded1.lastCleanupError).toContain('Upstream timeout');

      // Non-admin cannot invoke global retry-cleanup endpoint
      const forbiddenRetry = await request(app)
        .post('/api/v1/uploads/retry-cleanup')
        .set('Authorization', `Bearer ${user.token}`)
        .send({});
      expect(forbiddenRetry.status).toBe(403);

      // Recovery succeeds: user retries pid1 directly and admin retries remaining pid2
      destroyFailSpy.mockResolvedValue({ result: 'ok' });

      const retryUser = await request(app)
        .delete('/api/v1/uploads/image')
        .set('Authorization', `Bearer ${user.token}`)
        .send({ publicId: pid1 });
      expect(retryUser.status).toBe(200);
      expect(retryUser.body.data.deleted).toBe(true);
      expect(await UploadedAsset.findOne({ publicId: pid1 })).toBeNull();

      const retryAdmin = await request(app)
        .post('/api/v1/uploads/retry-cleanup')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({});
      expect(retryAdmin.status).toBe(200);
      expect(retryAdmin.body.data).toMatchObject({ attempted: 1, deleted: 1, remainingFailed: 0 });
      expect(await UploadedAsset.findOne({ publicId: pid2 })).toBeNull();
    } finally {
      env.CLOUDINARY_CLOUD_NAME = prevName;
      env.CLOUDINARY_API_KEY = prevKey;
      env.CLOUDINARY_API_SECRET = prevSecret;
    }
  });
});
