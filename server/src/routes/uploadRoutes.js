import express from 'express';
import { uploadImage } from '../controllers/uploadController.js';
import { authenticateUser } from '../middleware/auth.js';
import { uploadSingleImage } from '../middleware/upload.js';

const router = express.Router();

router.post('/image', authenticateUser, uploadSingleImage, uploadImage);

export default router;
