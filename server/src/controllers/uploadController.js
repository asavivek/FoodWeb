import { ApiError } from '../utils/ApiError.js';
import { sendSuccess } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { deleteImage, uploadImageBuffer } from '../services/cloudinaryService.js';

export const uploadImage = asyncHandler(async (req, res) => {
  if (!req.file) {
    throw new ApiError(400, 'Please select an image file to upload.');
  }

  const folder = String(req.body?.folder || 'foodweb/uploads').replace(/[^a-zA-Z0-9/_-]/g, '');
  const result = await uploadImageBuffer(req.file.buffer, folder);

  if (req.body?.replacePublicId) {
    await deleteImage(req.body.replacePublicId);
  }

  return sendSuccess(res, {
    statusCode: 201,
    message: 'Image uploaded successfully.',
    data: result,
  });
});
