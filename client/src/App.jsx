import { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from 'react-hot-toast';
import { useAuthStore } from './store/authStore';
import { useCartStore } from './store/cartStore';
import { useSocketConnection } from './hooks/useSocket';
import { GuestOnlyRoute, ProtectedRoute } from './routes/ProtectedRoute';
import { PublicLayout } from './layouts/PublicLayout';
import { CustomerAccountLayout } from './layouts/CustomerAccountLayout';
import { RestaurantLayout } from './layouts/RestaurantLayout';
import { DeliveryLayout } from './layouts/DeliveryLayout';
import { AdminLayout } from './layouts/AdminLayout';
import { CartConflictModal } from './components/common/CartConflictModal';

import { HomePage } from './pages/public/HomePage';
import { RestaurantsPage } from './pages/public/RestaurantsPage';
import { RestaurantDetailPage } from './pages/public/RestaurantDetailPage';
import { SearchPage } from './pages/public/SearchPage';
import { AboutPage, PrivacyPolicyPage, TermsPage } from './pages/public/StaticPages';
import { LoginPage } from './pages/auth/LoginPage';
import { RegisterPage } from './pages/auth/RegisterPage';
import { ForgotPasswordPage } from './pages/auth/ForgotPasswordPage';
import { ResetPasswordPage } from './pages/auth/ResetPasswordPage';
import { VerifyEmailPage } from './pages/auth/VerifyEmailPage';

import { CartPage } from './pages/customer/CartPage';
import { CheckoutPage } from './pages/customer/CheckoutPage';
import { CheckoutSuccessPage } from './pages/customer/CheckoutSuccessPage';
import { ProfilePage } from './pages/customer/ProfilePage';
import { AddressesPage } from './pages/customer/AddressesPage';
import { OrdersPage } from './pages/customer/OrdersPage';
import { OrderDetailPage } from './pages/customer/OrderDetailPage';
import { FavouritesPage } from './pages/customer/FavouritesPage';
import { MyReviewsPage, SupportPage } from './pages/customer/CustomerReviewsAndSupport';

import { RestaurantDashboardPage } from './pages/restaurant/RestaurantDashboardPage';
import { RestaurantProfilePage } from './pages/restaurant/RestaurantProfilePage';
import { RestaurantCategoriesPage } from './pages/restaurant/RestaurantCategoriesPage';
import { RestaurantMenuPage } from './pages/restaurant/RestaurantMenuPage';
import { RestaurantOrdersPage } from './pages/restaurant/RestaurantOrdersPage';

import {
  DeliveryActiveOrderPage,
  DeliveryAssignmentsPage,
  DeliveryDashboardPage,
  DeliveryEarningsPage,
  DeliveryHistoryPage,
  DeliveryProfilePage,
} from './pages/delivery/DeliveryPages';

import { AdminDashboardPage } from './pages/admin/AdminDashboardPage';
import {
  AdminDeliveryPartnersPage,
  AdminOrdersPage,
  AdminPaymentsPage,
  AdminRefundsPage,
  AdminRestaurantsPage,
  AdminUsersPage,
} from './pages/admin/AdminManagementPages';
import {
  AdminActivityLogsPage,
  AdminCouponsPage,
  AdminReviewsPage,
  AdminSettingsPage,
  AdminSupportPage,
} from './pages/admin/AdminOperationsPages';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

function AppRoutes() {
  const initAuth = useAuthStore((s) => s.initAuth);
  const isInitialized = useAuthStore((s) => s.isInitialized);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const fetchCart = useCartStore((s) => s.fetchCart);

  useSocketConnection();

  useEffect(() => {
    initAuth();
  }, [initAuth]);

  useEffect(() => {
    if (isInitialized) {
      fetchCart();
    }
  }, [isInitialized, isAuthenticated, fetchCart]);

  return (
    <>
      <CartConflictModal />
      <Routes>
        {/* Public Routes */}
        <Route element={<PublicLayout />}>
          <Route path="/" element={<HomePage />} />
          <Route path="/restaurants" element={<RestaurantsPage />} />
          <Route path="/restaurants/:slug" element={<RestaurantDetailPage />} />
          <Route path="/search" element={<SearchPage />} />
          <Route path="/about" element={<AboutPage />} />
          <Route path="/contact" element={<SupportPage />} />
          <Route path="/privacy-policy" element={<PrivacyPolicyPage />} />
          <Route path="/terms" element={<TermsPage />} />
          <Route path="/verify-email" element={<VerifyEmailPage />} />
          <Route path="/cart" element={<CartPage />} />

          {/* Guest-only Auth Routes */}
          <Route element={<GuestOnlyRoute />}>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
            <Route path="/reset-password" element={<ResetPasswordPage />} />
          </Route>

          {/* Customer Protected Routes */}
          <Route element={<ProtectedRoute allowedRoles={['CUSTOMER']} />}>
            <Route path="/checkout" element={<CheckoutPage />} />
            <Route path="/checkout/success" element={<CheckoutSuccessPage />} />
            <Route path="/account" element={<CustomerAccountLayout />}>
              <Route index element={<ProfilePage />} />
              <Route path="profile" element={<ProfilePage />} />
              <Route path="addresses" element={<AddressesPage />} />
              <Route path="orders" element={<OrdersPage />} />
              <Route path="orders/:id" element={<OrderDetailPage />} />
              <Route path="favourites" element={<FavouritesPage />} />
              <Route path="reviews" element={<MyReviewsPage />} />
            </Route>
          </Route>
        </Route>

        {/* Restaurant Protected Routes */}
        <Route element={<ProtectedRoute allowedRoles={['RESTAURANT']} />}>
          <Route path="/restaurant" element={<RestaurantLayout />}>
            <Route index element={<Navigate to="/restaurant/dashboard" replace />} />
            <Route path="dashboard" element={<RestaurantDashboardPage />} />
            <Route path="profile" element={<RestaurantProfilePage />} />
            <Route path="menu" element={<RestaurantMenuPage />} />
            <Route path="categories" element={<RestaurantCategoriesPage />} />
            <Route path="orders" element={<RestaurantOrdersPage />} />
            <Route path="orders/:id" element={<RestaurantOrdersPage />} />
            <Route path="analytics" element={<RestaurantDashboardPage />} />
            <Route path="settings" element={<RestaurantProfilePage />} />
          </Route>
        </Route>

        {/* Delivery Partner Protected Routes */}
        <Route element={<ProtectedRoute allowedRoles={['DELIVERY']} />}>
          <Route path="/delivery" element={<DeliveryLayout />}>
            <Route index element={<Navigate to="/delivery/dashboard" replace />} />
            <Route path="dashboard" element={<DeliveryDashboardPage />} />
            <Route path="assignments" element={<DeliveryAssignmentsPage />} />
            <Route path="active-order" element={<DeliveryActiveOrderPage />} />
            <Route path="history" element={<DeliveryHistoryPage />} />
            <Route path="earnings" element={<DeliveryEarningsPage />} />
            <Route path="profile" element={<DeliveryProfilePage />} />
          </Route>
        </Route>

        {/* Admin Protected Routes */}
        <Route element={<ProtectedRoute allowedRoles={['ADMIN']} />}>
          <Route path="/admin" element={<AdminLayout />}>
            <Route index element={<Navigate to="/admin/dashboard" replace />} />
            <Route path="dashboard" element={<AdminDashboardPage />} />
            <Route path="users" element={<AdminUsersPage />} />
            <Route path="restaurants" element={<AdminRestaurantsPage />} />
            <Route path="delivery-partners" element={<AdminDeliveryPartnersPage />} />
            <Route path="orders" element={<AdminOrdersPage />} />
            <Route path="payments" element={<AdminPaymentsPage />} />
            <Route path="refunds" element={<AdminRefundsPage />} />
            <Route path="coupons" element={<AdminCouponsPage />} />
            <Route path="reviews" element={<AdminReviewsPage />} />
            <Route path="support" element={<AdminSupportPage />} />
            <Route path="analytics" element={<AdminDashboardPage />} />
            <Route path="settings" element={<AdminSettingsPage />} />
            <Route path="activity-logs" element={<AdminActivityLogsPage />} />
          </Route>
        </Route>

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AppRoutes />
        <Toaster
          position="top-right"
          toastOptions={{
            duration: 3500,
            style: {
              borderRadius: '12px',
              background: '#242424',
              color: '#fff',
              fontSize: '14px',
            },
          }}
        />
      </BrowserRouter>
    </QueryClientProvider>
  );
}
