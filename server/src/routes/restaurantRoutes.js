import express from 'express';
import {
  createRestaurant,
  createRestaurantSchema,
  getMyRestaurant,
  getRestaurantAnalytics,
  getRestaurantBySlug,
  getRestaurantMenu,
  getTrendingItems,
  listRestaurants,
  searchCatalog,
  updateRestaurant,
  updateRestaurantSchema,
} from '../controllers/restaurantController.js';
import { authenticateUser, authorizeRoles, optionalAuth } from '../middleware/auth.js';
import { validateRequest } from '../middleware/validateRequest.js';
import { ROLES } from '../utils/constants.js';

const router = express.Router();

// Public discovery routes
router.get('/', listRestaurants);
router.get('/trending-items', getTrendingItems);
router.get('/search', searchCatalog);

// Partner routes (must come before /:slug)
router.get('/me/profile', authenticateUser, authorizeRoles(ROLES.RESTAURANT), getMyRestaurant);
router.get('/me/analytics', authenticateUser, authorizeRoles(ROLES.RESTAURANT), getRestaurantAnalytics);

router.post(
  '/',
  authenticateUser,
  authorizeRoles(ROLES.RESTAURANT),
  validateRequest({ body: createRestaurantSchema }),
  createRestaurant
);
router.patch(
  '/:id',
  authenticateUser,
  authorizeRoles(ROLES.RESTAURANT, ROLES.ADMIN),
  validateRequest({ body: updateRestaurantSchema }),
  updateRestaurant
);

router.get('/:id/menu', optionalAuth, getRestaurantMenu);
router.get('/:slug', optionalAuth, getRestaurantBySlug);

export default router;
