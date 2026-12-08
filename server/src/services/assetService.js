import { MenuItem } from '../models/MenuItem.js';
import { Restaurant } from '../models/Restaurant.js';
import { SupportTicket } from '../models/SupportTicket.js';
import { UploadedAsset } from '../models/UploadedAsset.js';
import { User } from '../models/User.js';
import { ApiError } from '../utils/ApiError.js';
import { ROLES } from '../utils/constants.js';
import {
  deleteImage,
  generateSignedAssetUrl,
  isCloudinaryConfigured,
} from './cloudinaryService.js';

export const FOLDER_ROLE_PERMISSIONS = {
  'foodweb/avatars': [ROLES.CUSTOMER, ROLES.RESTAURANT, ROLES.DELIVERY, ROLES.ADMIN],
  'foodweb/support': [ROLES.CUSTOMER, ROLES.RESTAURANT, ROLES.DELIVERY, ROLES.ADMIN],
  'foodweb/tickets': [ROLES.CUSTOMER, ROLES.RESTAURANT, ROLES.DELIVERY, ROLES.ADMIN],
  'foodweb/logos': [ROLES.RESTAURANT, ROLES.ADMIN],
  'foodweb/banners': [ROLES.RESTAURANT, ROLES.ADMIN],
  'foodweb/menu': [ROLES.RESTAURANT, ROLES.ADMIN],
  'foodweb/kyc': [ROLES.DELIVERY, ROLES.ADMIN],
  'foodweb/uploads': [ROLES.ADMIN],
};

export function assertFolderAuthorizedForRole(folder, role) {
  const allowedRoles = FOLDER_ROLE_PERMISSIONS[folder];
  if (!allowedRoles) {
    throw new ApiError(400, `Unsupported upload folder "${folder}".`);
  }
  if (!allowedRoles.includes(role)) {
    throw new ApiError(403, `Your role (${role}) is not authorized to upload to "${folder}".`);
  }
}

export async function recordUploadedAsset({
  publicId,
  folder,
  format = 'jpg',
  deliveryType = 'upload',
  isPrivate = false,
  user,
  restaurantId = null,
}) {
  return UploadedAsset.create({
    publicId,
    folder,
    format,
    deliveryType,
    isPrivate,
    ownerId: user._id,
    ownerRole: user.role,
    restaurantId,
  });
}

/**
 * Validates that a client-supplied publicId is genuinely owned by the acting user
 * (or unchanged on the same DB record). Blocks cross-tenant publicId injection and IDOR deletion.
 */
export async function verifyOwnedAssetForEntity({
  publicId,
  currentPublicId = '',
  user,
  restaurantId = null,
  allowedFolders = [],
}) {
  const cleanId = String(publicId || '').trim();
  if (!cleanId) return null;

  const asset = await UploadedAsset.findOne({ publicId: cleanId });
  if (!asset) {
    if (currentPublicId && cleanId === currentPublicId) {
      return null;
    }
    throw new ApiError(403, 'Unauthorized or unrecognized uploaded image reference.');
  }

  const isAdmin = user.role === ROLES.ADMIN;
  if (!isAdmin && asset.ownerId.toString() !== user._id.toString()) {
    throw new ApiError(403, 'You do not have permission to reference this image asset.');
  }

  if (
    !isAdmin &&
    restaurantId &&
    asset.restaurantId &&
    asset.restaurantId.toString() !== restaurantId.toString()
  ) {
    throw new ApiError(403, 'This image asset does not belong to your restaurant.');
  }

  if (allowedFolders.length > 0 && !allowedFolders.includes(asset.folder)) {
    throw new ApiError(403, 'Image asset folder is not valid for this resource.');
  }

  return asset;
}

export async function bindAssetToEntity(publicId, entityType, entityId) {
  if (!publicId || !entityType || !entityId) return;
  await UploadedAsset.updateOne({ publicId }, { $set: { entityType, entityId } }).catch(() => {});
}

export async function isAssetStillReferenced(publicId, { excludeModel = '', excludeId = null } = {}) {
  if (!publicId) return false;

  const menuQuery = { 'image.publicId': publicId };
  if (excludeModel === 'MenuItem' && excludeId) menuQuery._id = { $ne: excludeId };

  const restQuery = { $or: [{ 'logo.publicId': publicId }, { 'banner.publicId': publicId }] };
  if (excludeModel === 'Restaurant' && excludeId) restQuery._id = { $ne: excludeId };

  const userQuery = {
    $or: [{ 'profileImage.publicId': publicId }, { 'deliveryProfile.documents.publicId': publicId }],
  };
  if (excludeModel === 'User' && excludeId) userQuery._id = { $ne: excludeId };

  const ticketQuery = { 'attachments.publicId': publicId };
  if (excludeModel === 'SupportTicket' && excludeId) ticketQuery._id = { $ne: excludeId };

  const [inMenu, inRest, inUser, inTicket] = await Promise.all([
    MenuItem.exists(menuQuery),
    Restaurant.exists(restQuery),
    User.exists(userQuery),
    SupportTicket.exists(ticketQuery),
  ]);

  return Boolean(inMenu || inRest || inUser || inTicket);
}

export async function safeDeleteAssetIfUnreferenced(
  publicId,
  { excludeModel = '', excludeId = null, actorUser = null } = {}
) {
  const cleanId = String(publicId || '').trim();
  if (!cleanId) return { deleted: false, skipped: true, reason: 'EMPTY' };

  const stillReferenced = await isAssetStillReferenced(cleanId, { excludeModel, excludeId });
  if (stillReferenced) {
    return { deleted: false, skipped: true, reason: 'STILL_REFERENCED' };
  }

  const asset = await UploadedAsset.findOne({ publicId: cleanId });
  if (
    asset &&
    actorUser &&
    actorUser.role !== ROLES.ADMIN &&
    asset.ownerId.toString() !== actorUser._id.toString()
  ) {
    return { deleted: false, skipped: true, reason: 'FORBIDDEN' };
  }

  const res = await deleteImage(cleanId, {
    deliveryType: asset?.deliveryType || 'upload',
  });

  if (asset) {
    if (res.deleted) {
      await UploadedAsset.deleteOne({ _id: asset._id }).catch(() => {});
    } else if (!res.skipped) {
      await UploadedAsset.updateOne(
        { _id: asset._id },
        {
          $set: {
            cleanupFailed: true,
            lastCleanupError: String(res.reason || 'Delete failed').slice(0, 200),
            lastCleanupAt: new Date(),
          },
          $inc: { cleanupAttempts: 1 },
        }
      ).catch(() => {});
    }
  }

  return res;
}

/**
 * Retries Cloudinary deletion for unreferenced assets whose previous cleanup failed.
 */
export async function retryFailedAssetCleanups({ publicId = '', limit = 50 } = {}) {
  const query = { cleanupFailed: true };
  if (publicId) query.publicId = String(publicId).trim();

  const failedAssets = await UploadedAsset.find(query).sort({ updatedAt: 1 }).limit(limit);
  let deleted = 0;
  let remainingFailed = 0;

  for (const asset of failedAssets) {
    const res = await safeDeleteAssetIfUnreferenced(asset.publicId);
    if (res.deleted) {
      deleted += 1;
    } else if (!res.skipped) {
      remainingFailed += 1;
    }
  }

  return {
    attempted: failedAssets.length,
    deleted,
    remainingFailed,
  };
}

export async function getAuthorizedSignedKycUrl({ publicId, user, expiresInSeconds = 300 }) {
  const cleanId = String(publicId || '').trim();
  if (!cleanId) throw new ApiError(400, 'KYC document publicId is required.');

  const asset = await UploadedAsset.findOne({ publicId: cleanId });
  const isAdmin = user.role === ROLES.ADMIN;

  if (asset) {
    if (!isAdmin && asset.ownerId.toString() !== user._id.toString()) {
      throw new ApiError(403, 'You are not authorized to access this KYC document.');
    }
    if (!asset.isPrivate && asset.folder !== 'foodweb/kyc') {
      throw new ApiError(400, 'Requested asset is not a private KYC document.');
    }
  } else {
    const ownerUser = await User.findOne({ 'deliveryProfile.documents.publicId': cleanId }).select(
      '_id'
    );
    if (!ownerUser) {
      throw new ApiError(404, 'KYC document not found.');
    }
    if (!isAdmin && ownerUser._id.toString() !== user._id.toString()) {
      throw new ApiError(403, 'You are not authorized to access this KYC document.');
    }
  }

  return generateSignedAssetUrl(cleanId, asset?.format || 'jpg', { expiresInSeconds });
}

export async function hydrateSignedKycDocuments(docs = []) {
  if (!Array.isArray(docs) || docs.length === 0) return docs;
  const configured = isCloudinaryConfigured();

  const publicIds = docs.map((d) => d.publicId).filter(Boolean);
  const assetMap = new Map();
  if (publicIds.length > 0) {
    const assets = await UploadedAsset.find({ publicId: { $in: publicIds } }).select(
      'publicId format'
    );
    assets.forEach((a) => assetMap.set(a.publicId, a.format));
  }

  return docs.map((doc) => {
    const plain = typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
    if (plain.publicId && configured) {
      try {
        const format = assetMap.get(plain.publicId) || 'jpg';
        const { signedUrl, expiresAt } = generateSignedAssetUrl(plain.publicId, format, {
          expiresInSeconds: 300,
        });
        plain.url = signedUrl;
        plain.signedExpiresAt = expiresAt;
      } catch {
        plain.url = '';
      }
    } else if (plain.publicId && !configured) {
      plain.url = '';
    }
    plain.isLegacyPublicUrl = Boolean(!plain.publicId && plain.url);
    return plain;
  });
}
