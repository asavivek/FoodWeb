import express from 'express';
import {
  addressSchema,
  createAddress,
  deleteAddress,
  getFavourites,
  getProfile,
  listAddresses,
  toggleFavourite,
  updateAddress,
  updateProfile,
  updateProfileSchema,
} from '../controllers/userController.js';
import { authenticateUser } from '../middleware/auth.js';
import { validateRequest } from '../middleware/validateRequest.js';

const router = express.Router();

router.use(authenticateUser);

router.get('/profile', getProfile);
router.patch('/profile', validateRequest({ body: updateProfileSchema }), updateProfile);

router.get('/addresses', listAddresses);
router.post('/addresses', validateRequest({ body: addressSchema }), createAddress);
router.patch('/addresses/:id', validateRequest({ body: addressSchema.partial() }), updateAddress);
router.delete('/addresses/:id', deleteAddress);

router.get('/favourites', getFavourites);
router.post('/favourites/:restaurantId', toggleFavourite);

export default router;
