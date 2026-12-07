import express from 'express';
import {
  forgotPassword,
  getMe,
  login,
  logout,
  refresh,
  register,
  resendVerification,
  resetPassword,
  verifyEmail,
} from '../controllers/authController.js';
import { authenticateUser } from '../middleware/auth.js';
import { authRateLimiter, sensitiveRateLimiter } from '../middleware/rateLimiter.js';
import { validateRequest } from '../middleware/validateRequest.js';
import {
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
  verifyEmailSchema,
} from '../validators/authValidators.js';

const router = express.Router();

router.post('/register', authRateLimiter, validateRequest({ body: registerSchema }), register);
router.post('/login', authRateLimiter, validateRequest({ body: loginSchema }), login);
router.post('/refresh', refresh);
router.post('/logout', logout);
router.get('/me', authenticateUser, getMe);
router.post('/verify-email', validateRequest({ body: verifyEmailSchema }), verifyEmail);
router.post('/resend-verification', sensitiveRateLimiter, authenticateUser, resendVerification);
router.post(
  '/forgot-password',
  sensitiveRateLimiter,
  validateRequest({ body: forgotPasswordSchema }),
  forgotPassword
);
router.post(
  '/reset-password',
  sensitiveRateLimiter,
  validateRequest({ body: resetPasswordSchema }),
  resetPassword
);

export default router;
