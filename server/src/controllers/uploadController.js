import { Restaurant } from '../models/Restaurant.js';
import { ApiError } from '../utils/ApiError.js';
import { sendSuccess } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ROLES } from '../utils/constants.js';
import { detectImageSignature } from '../middleware/upload.js';
import { isCloudinaryConfigured, uploadImageBuffer } from '../services/cloudinaryService.js';
import {
  assertFolderAuthorizedForRole,
  getAuthorizedSignedKycUrl,
  isAssetStillReferenced,
  recordUploadedAsset,
  retryFailedAssetCleanups,
  safeDeleteAssetIfUnreferenced,
} from '../services/assetService.js';
import { UploadedAsset } from '../models/UploadedAsset.js';

export const getUploadStatus = asyncHandler(async (req, res) => {
  return sendSuccess(res, {
    message: 'Upload configuration status fetched.',
    data: {
      cloudinaryConfigured: isCloudinaryConfigured(),
    },
  });
});

export const uploadImage = asyncHandler(async (req, res) => {
  if (!req.file) {
    throw new ApiError(400, 'Please select an image file to upload.');
  }
  if (!isCloudinaryConfigured()) {
    throw new ApiError(503, 'Cloudinary is not configured in this environment.');
  }

  const detectedMime = detectImageSignature(req.file.buffer);
  if (!detectedMime || detectedMime !== req.file.mimetype) {
    throw new ApiError(
      400,
      'Invalid or corrupted image file signature. Only JPEG, PNG, and WebP are allowed.'
    );
  }

  const folder = String(req.body?.folder || 'foodweb/avatars').trim();
  if (req.user?.role) {
    assertFolderAuthorizedForRole(folder, req.user.role);
  }

  let restaurantId = null;
  if (req.user?.role === ROLES.RESTAURANT) {
    const restaurant = await Restaurant.findOne({ ownerId: req.user._id }).select('_id');
    restaurantId = restaurant?._id || null;
  }

  const isPrivate = folder === 'foodweb/kyc';
  const result = await uploadImageBuffer(req.file.buffer, folder, {
    ownerId: req.user?._id || null,
    isPrivate,
  });

  if (req.user?._id) {
    await recordUploadedAsset({
      publicId: result.publicId,
      folder,
      format: result.format || 'jpg',
      deliveryType: result.deliveryType || (isPrivate ? 'authenticated' : 'upload'),
      isPrivate,
      user: req.user,
      restaurantId,
    });
  }

  return sendSuccess(res, {
    statusCode: 201,
    message: 'Image uploaded successfully.',
    data: result,
  });
});

export const getSignedKycUrl = asyncHandler(async (req, res) => {
  const publicId = req.query.publicId || req.params.publicId;
  const signed = await getAuthorizedSignedKycUrl({
    publicId,
    user: req.user,
    expiresInSeconds: 300,
  });

  return sendSuccess(res, {
    message: 'Short-lived KYC access URL generated.',
    data: signed,
  });
});

export const deleteUploadedAsset = asyncHandler(async (req, res) => {
  const publicId = String(req.body?.publicId || req.query?.publicId || '').trim();
  if (!publicId) {
    throw new ApiError(400, 'Asset publicId is required.');
  }

  const asset = await UploadedAsset.findOne({ publicId });
  if (!asset) {
    throw new ApiError(404, 'Uploaded asset not found.');
  }

  if (req.user.role !== ROLES.ADMIN && asset.ownerId.toString() !== req.user._id.toString()) {
    throw new ApiError(403, 'You do not have permission to delete this uploaded asset.');
  }

  if (await isAssetStillReferenced(publicId)) {
    throw new ApiError(409, 'Cannot delete an image that is currently attached to an active record.');
  }

  const result = await safeDeleteAssetIfUnreferenced(publicId, { actorUser: req.user });
  if (!result.deleted && !result.skipped) {
    throw new ApiError(502, 'Image storage cleanup failed. Please retry deletion.');
  }

  return sendSuccess(res, {
    message: 'Uploaded asset deleted.',
    data: { publicId, deleted: Boolean(result.deleted), skipped: Boolean(result.skipped) },
  });
});

export const retryFailedCleanups = asyncHandler(async (req, res) => {
  const publicId = String(req.body?.publicId || req.query?.publicId || '').trim();
  const stats = await retryFailedAssetCleanups({ publicId });
  return sendSuccess(res, {
    message: 'Failed asset cleanup retry completed.',
    data: stats,
  });
});
