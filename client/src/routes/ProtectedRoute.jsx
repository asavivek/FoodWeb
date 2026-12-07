import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { ROLE_HOME_ROUTES, useAuthStore } from '../store/authStore';

export function ProtectedRoute({ allowedRoles = [] }) {
  const { isAuthenticated, isInitialized, user } = useAuthStore();
  const location = useLocation();

  if (!isInitialized) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas">
        <div className="flex flex-col items-center gap-3">
          <div className="h-10 w-10 animate-spin rounded-full border-4 border-primary/20 border-t-primary" />
          <p className="text-sm font-medium text-stone-500">Verifying your session...</p>
        </div>
      </div>
    );
  }

  if (!isAuthenticated || !user) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  if (allowedRoles.length > 0 && !allowedRoles.includes(user.role)) {
    const target = ROLE_HOME_ROUTES[user.role] || '/';
    return <Navigate to={target} replace />;
  }

  return <Outlet />;
}

export function GuestOnlyRoute() {
  const { isAuthenticated, isInitialized, user } = useAuthStore();

  if (!isInitialized) {
    return null;
  }

  if (isAuthenticated && user) {
    const target = ROLE_HOME_ROUTES[user.role] || '/';
    return <Navigate to={target} replace />;
  }

  return <Outlet />;
}
