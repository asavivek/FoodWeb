import express from 'express';
import {
  changePassword,
  forgotPassword,
  getMe,
  login,
  logout,
  logoutAll,
  refresh,
  register,
  resendVerification,
  resetPassword,
  verifyEmail,
} from '../controllers/authController.js';
import { authenticateUser } from '../middleware/auth.js';
import {
  authRateLimiter,
  loginRateLimiter,
  sensitiveRateLimiter,
} from '../middleware/rateLimiter.js';
import { validateRequest } from '../middleware/validateRequest.js';
import {
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
  verifyEmailSchema,
} from '../validators/authValidators.js';

const router = express.Router();

router.post('/register', authRateLimiter, validateRequest({ body: registerSchema }), register);
router.post('/login', loginRateLimiter, validateRequest({ body: loginSchema }), login);
router.post('/refresh', authRateLimiter, refresh);
router.post('/logout', logout);
router.post('/logout-all', authenticateUser, logoutAll);
router.get('/me', authenticateUser, getMe);
router.post(
  '/change-password',
  sensitiveRateLimiter,
  authenticateUser,
  validateRequest({ body: changePasswordSchema }),
  changePassword
);
router.post(
  '/verify-email',
  authRateLimiter,
  validateRequest({ body: verifyEmailSchema }),
  verifyEmail
);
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
