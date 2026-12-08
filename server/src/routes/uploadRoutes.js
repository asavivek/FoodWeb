import express from 'express';
import {
  deleteUploadedAsset,
  getSignedKycUrl,
  getUploadStatus,
  retryFailedCleanups,
  uploadImage,
} from '../controllers/uploadController.js';
import { authenticateUser, authorizeRoles } from '../middleware/auth.js';
import { uploadRateLimiter } from '../middleware/rateLimiter.js';
import {
  uploadSingleImage,
  validateImageSignatureMiddleware,
} from '../middleware/upload.js';
import { ROLES } from '../utils/constants.js';

const router = express.Router();

router.get('/status', authenticateUser, getUploadStatus);
router.post(
  '/image',
  authenticateUser,
  uploadRateLimiter,
  uploadSingleImage,
  validateImageSignatureMiddleware,
  uploadImage
);
router.get('/kyc/signed-url', authenticateUser, getSignedKycUrl);
router.delete('/image', authenticateUser, deleteUploadedAsset);
router.post('/retry-cleanup', authenticateUser, authorizeRoles(ROLES.ADMIN), retryFailedCleanups);

export default router;
