import express from 'express';
import {
  categorySchema,
  createCategory,
  createMenuItem,
  deleteCategory,
  deleteMenuItem,
  listMyCategories,
  listMyMenuItems,
  menuItemSchema,
  toggleMenuItemAvailability,
  updateCategory,
  updateMenuItem,
} from '../controllers/menuController.js';
import { authenticateUser, authorizeRoles } from '../middleware/auth.js';
import { validateRequest } from '../middleware/validateRequest.js';
import { ROLES } from '../utils/constants.js';

const router = express.Router();

router.use(authenticateUser, authorizeRoles(ROLES.RESTAURANT));

router.get('/categories', listMyCategories);
router.post('/categories', validateRequest({ body: categorySchema }), createCategory);
router.patch('/categories/:id', validateRequest({ body: categorySchema.partial() }), updateCategory);
router.delete('/categories/:id', deleteCategory);

router.get('/my-items', listMyMenuItems);
router.post('/', validateRequest({ body: menuItemSchema }), createMenuItem);
router.patch('/:id', validateRequest({ body: menuItemSchema.partial() }), updateMenuItem);
router.patch('/:id/availability', toggleMenuItemAvailability);
router.delete('/:id', deleteMenuItem);

export default router;
