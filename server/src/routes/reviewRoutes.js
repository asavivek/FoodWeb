import express from 'express';
import {
  createReview,
  createReviewSchema,
  getMyReviews,
  getRestaurantReviews,
} from '../controllers/reviewController.js';
import { authenticateUser, authorizeRoles, optionalAuth } from '../middleware/auth.js';
import { validateRequest } from '../middleware/validateRequest.js';
import { ROLES } from '../utils/constants.js';

const router = express.Router();

router.get('/restaurant/:restaurantId', optionalAuth, getRestaurantReviews);
router.get('/me', authenticateUser, authorizeRoles(ROLES.CUSTOMER), getMyReviews);
router.post(
  '/',
  authenticateUser,
  authorizeRoles(ROLES.CUSTOMER),
  validateRequest({ body: createReviewSchema }),
  createReview
);

export default router;
