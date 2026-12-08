import multer from 'multer';
import { ApiError } from '../utils/ApiError.js';
import { isCloudinaryConfigured } from '../services/cloudinaryService.js';

export const ALLOWED_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
export const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5MB

const storage = multer.memoryStorage();

function fileFilter(req, file, cb) {
  if (!ALLOWED_MIME_TYPES.includes(file.mimetype)) {
    return cb(new ApiError(400, 'Only JPEG, PNG, and WebP images are allowed.'));
  }
  cb(null, true);
}

/**
 * Inspects binary magic bytes to prevent MIME spoofing or malformed files reaching Cloudinary.
 */
export function detectImageSignature(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }

  // WebP: "RIFF" .... "WEBP"
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }

  return null;
}

export function validateImageSignatureMiddleware(req, res, next) {
  if (!req.file) return next();
  if (!isCloudinaryConfigured()) {
    return next(new ApiError(503, 'Cloudinary is not configured in this environment.'));
  }
  const actualType = detectImageSignature(req.file.buffer);
  if (!actualType) {
    return next(
      new ApiError(400, 'Invalid or corrupted image file signature. Only JPEG, PNG, and WebP are allowed.')
    );
  }
  if (actualType !== req.file.mimetype) {
    return next(
      new ApiError(400, 'Uploaded file content does not match declared MIME image type.')
    );
  }
  next();
}

export const uploadSingleImage = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: MAX_FILE_SIZE_BYTES,
    files: 1,
  },
}).single('image');
