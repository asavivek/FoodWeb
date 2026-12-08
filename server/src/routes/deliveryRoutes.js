import express from 'express';
import {
  acceptAssignment,
  declineAssignment,
  failDelivery,
  failDeliverySchema,
  getAssignments,
  getDeliveryEarnings,
  getDeliveryHistory,
  releaseAssignment,
  reportDeliveryIssue,
  reportDeliveryIssueSchema,
  toggleAvailability,
  updateAvailabilitySchema,
  updateDeliveryOrderStatus,
  updateDeliveryOrderStatusSchema,
  updateDeliveryProfile,
  updateDeliveryProfileSchema,
  updateLocation,
  updateLocationSchema,
} from '../controllers/deliveryController.js';
import { authenticateUser, authorizeRoles } from '../middleware/auth.js';
import { validateRequest } from '../middleware/validateRequest.js';
import { ROLES } from '../utils/constants.js';

const router = express.Router();

router.use(authenticateUser, authorizeRoles(ROLES.DELIVERY));

router.patch(
  '/availability',
  validateRequest({ body: updateAvailabilitySchema }),
  toggleAvailability
);
router.patch(
  '/location',
  validateRequest({ body: updateLocationSchema }),
  updateLocation
);
router.patch(
  '/profile',
  validateRequest({ body: updateDeliveryProfileSchema }),
  updateDeliveryProfile
);
router.get('/assignments', getAssignments);
router.post('/assignments/:id/accept', acceptAssignment);
router.post('/assignments/:id/decline', declineAssignment);
router.post('/assignments/:id/release', releaseAssignment);
router.patch(
  '/orders/:id/status',
  validateRequest({ body: updateDeliveryOrderStatusSchema }),
  updateDeliveryOrderStatus
);
router.post(
  '/orders/:id/issue',
  validateRequest({ body: reportDeliveryIssueSchema }),
  reportDeliveryIssue
);
router.post(
  '/orders/:id/fail',
  validateRequest({ body: failDeliverySchema }),
  failDelivery
);
router.get('/history', getDeliveryHistory);
router.get('/earnings', getDeliveryEarnings);

export default router;
