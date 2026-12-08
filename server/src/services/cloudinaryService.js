import { v2 as cloudinary } from 'cloudinary';
import crypto from 'crypto';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';

let configuredSignature = '';

export function isCloudinaryConfigured() {
  return Boolean(
    env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET
  );
}

function configureCloudinary() {
  if (!isCloudinaryConfigured()) {
    throw new ApiError(
      503,
      'Cloudinary is not configured. Please provide CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET on the server.'
    );
  }
  const sig = `${env.CLOUDINARY_CLOUD_NAME}:${env.CLOUDINARY_API_KEY}:${env.CLOUDINARY_API_SECRET}`;
  if (configuredSignature !== sig) {
    cloudinary.config({
      cloud_name: env.CLOUDINARY_CLOUD_NAME,
      api_key: env.CLOUDINARY_API_KEY,
      api_secret: env.CLOUDINARY_API_SECRET,
      secure: true,
    });
    configuredSignature = sig;
  }
}

function getTransformationForFolder(folder) {
  if (folder === 'foodweb/avatars' || folder === 'foodweb/logos') {
    return [{ quality: 'auto', fetch_format: 'auto', width: 600, crop: 'limit', flags: 'strip_profile' }];
  }
  return [{ quality: 'auto', fetch_format: 'auto', width: 1600, crop: 'limit', flags: 'strip_profile' }];
}

export function generateSignedAssetUrl(
  publicId,
  format = 'jpg',
  { expiresInSeconds = 300 } = {}
) {
  configureCloudinary();
  const expiresAt = Math.floor(Date.now() / 1000) + Math.max(60, Math.min(900, expiresInSeconds));
  const cleanFormat = String(format || 'jpg').replace(/[^a-z0-9]/gi, '') || 'jpg';
  const signedUrl = cloudinary.utils.private_download_url(publicId, cleanFormat, {
    type: 'authenticated',
    resource_type: 'image',
    expires_at: expiresAt,
  });
  return {
    signedUrl,
    expiresAt: new Date(expiresAt * 1000).toISOString(),
    expiresInSeconds,
  };
}

export async function uploadImageBuffer(
  buffer,
  folder = 'foodweb/avatars',
  { ownerId = null, isPrivate = false, timeoutMs = 30000 } = {}
) {
  configureCloudinary();
  const scopePrefix = ownerId ? `${folder}/${ownerId.toString()}` : folder;
  const publicId = `${scopePrefix}/${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
  const deliveryType = isPrivate ? 'authenticated' : 'upload';

  return new Promise((resolve, reject) => {
    let settled = false;
    let stream = null;

    const finishReject = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (stream && typeof stream.destroy === 'function') {
        try {
          stream.destroy();
        } catch {
          // ignore stream cleanup error
        }
      }
      reject(err);
    };

    const timer = setTimeout(() => {
      if (env.NODE_ENV !== 'test') {
        console.warn('[CloudinaryWarning] Upload stream timed out', { folder, isPrivate });
      }
      finishReject(new ApiError(504, 'Image upload timed out. Please try again.'));
    }, timeoutMs);
    timer.unref?.();

    stream = cloudinary.uploader.upload_stream(
      {
        public_id: publicId,
        resource_type: 'image',
        type: deliveryType,
        ...(isPrivate ? { access_mode: 'authenticated' } : {}),
        transformation: getTransformationForFolder(folder),
        timeout: timeoutMs,
      },
      (error, result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);

        if (error || !result?.public_id) {
          if (env.NODE_ENV !== 'test') {
            console.warn('[CloudinaryWarning] Upload failed', {
              folder,
              isPrivate,
              reason: error?.message || 'Unknown upload failure',
            });
          }
          return reject(new ApiError(502, 'Image upload provider failed. Please try again.'));
        }

        const format = result.format || 'jpg';
        if (isPrivate) {
          const { signedUrl, expiresAt, expiresInSeconds } = generateSignedAssetUrl(
            result.public_id,
            format,
            { expiresInSeconds: 300 }
          );
          return resolve({
            url: signedUrl,
            publicId: result.public_id,
            format,
            deliveryType: 'authenticated',
            isPrivate: true,
            expiresAt,
            expiresInSeconds,
          });
        }

        return resolve({
          url: result.secure_url,
          publicId: result.public_id,
          format,
          deliveryType: 'upload',
          isPrivate: false,
        });
      }
    );

    stream.on?.('error', () => {
      finishReject(new ApiError(502, 'Image upload stream failed. Please try again.'));
    });

    stream.end(buffer);
  });
}

export async function deleteImage(publicId, { deliveryType = 'upload' } = {}) {
  if (!publicId || !isCloudinaryConfigured()) {
    return { deleted: false, skipped: true, reason: 'UNCONFIGURED_OR_EMPTY' };
  }
  configureCloudinary();
  try {
    const res = await cloudinary.uploader.destroy(publicId, {
      resource_type: 'image',
      type: deliveryType,
      invalidate: true,
    });
    const ok = res?.result === 'ok' || res?.result === 'not found';
    if (!ok && env.NODE_ENV !== 'test') {
      console.warn('[CloudinaryWarning] Asset destroy returned unexpected result', {
        publicId,
        result: res?.result,
      });
    }
    return { deleted: ok, result: res?.result || 'unknown' };
  } catch (err) {
    if (env.NODE_ENV !== 'test') {
      console.warn('[CloudinaryWarning] Recoverable asset delete failure', {
        publicId,
        reason: err?.message,
      });
    }
    return { deleted: false, reason: err?.message || 'Delete failed' };
  }
}
