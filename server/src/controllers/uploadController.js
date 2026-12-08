import { ApiError } from '../utils/ApiError.js';
import { sendSuccess } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { isCloudinaryConfigured, uploadImageBuffer } from '../services/cloudinaryService.js';

const ALLOWED_FOLDERS = new Set([
  'foodweb/uploads',
  'foodweb/logos',
  'foodweb/banners',
  'foodweb/menu',
  'foodweb/avatars',
  'foodweb/tickets',
]);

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

  const rawFolder = String(req.body?.folder || 'foodweb/uploads').trim();
  const folder = ALLOWED_FOLDERS.has(rawFolder) ? rawFolder : 'foodweb/uploads';
  const result = await uploadImageBuffer(req.file.buffer, folder);

  return sendSuccess(res, {
    statusCode: 201,
    message: 'Image uploaded successfully.',
    data: result,
  });
});
