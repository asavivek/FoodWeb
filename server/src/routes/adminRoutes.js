import express from 'express';
import {
  approveRestaurant,
  couponSchema,
  createAdminCoupon,
  deleteAdminCoupon,
  exportOrdersReport,
  getAdminSettings,
  getDashboardAndAnalytics,
  listActivityLogs,
  listAdminCoupons,
  listAdminOrders,
  listAdminPayments,
  listAdminRefunds,
  listAdminRestaurants,
  listAdminReviews,
  listAdminTickets,
  listDeliveryPartners,
  listUsers,
  suspendRestaurant,
  toggleAdminCoupon,
  toggleReviewVisibility,
  updateAdminOrderStatus,
  updateAdminOrderStatusSchema,
  updateAdminSettings,
  updateAdminTicket,
  updateDeliveryPartnerApproval,
  updateUserStatus,
} from '../controllers/adminController.js';
import { authenticateUser, authorizeRoles } from '../middleware/auth.js';
import { validateRequest } from '../middleware/validateRequest.js';
import { ROLES } from '../utils/constants.js';

const router = express.Router();

router.use(authenticateUser, authorizeRoles(ROLES.ADMIN));

router.get('/dashboard', getDashboardAndAnalytics);
router.get('/analytics', getDashboardAndAnalytics);

router.get('/users', listUsers);
router.patch('/users/:id/status', updateUserStatus);

router.get('/restaurants', listAdminRestaurants);
router.patch('/restaurants/:id/approve', approveRestaurant);
router.patch('/restaurants/:id/suspend', suspendRestaurant);

router.get('/delivery-partners', listDeliveryPartners);
router.patch('/delivery-partners/:id/status', updateDeliveryPartnerApproval);

router.get('/orders', listAdminOrders);
router.patch(
  '/orders/:id/status',
  validateRequest({ body: updateAdminOrderStatusSchema }),
  updateAdminOrderStatus
);
router.get('/payments', listAdminPayments);
router.get('/refunds', listAdminRefunds);

router.get('/coupons', listAdminCoupons);
router.post('/coupons', validateRequest({ body: couponSchema }), createAdminCoupon);
router.patch('/coupons/:id/toggle', toggleAdminCoupon);
router.delete('/coupons/:id', deleteAdminCoupon);

router.get('/reviews', listAdminReviews);
router.patch('/reviews/:id/visibility', toggleReviewVisibility);

router.get('/support', listAdminTickets);
router.patch('/support/:id', updateAdminTicket);

router.get('/settings', getAdminSettings);
router.patch('/settings', updateAdminSettings);

router.get('/activity-logs', listActivityLogs);
router.get('/export/orders', exportOrdersReport);

export default router;
