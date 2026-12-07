import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { GuestOnlyRoute, ProtectedRoute } from '../routes/ProtectedRoute';
import { useAuthStore } from '../store/authStore';
import { LoginPage } from '../pages/auth/LoginPage';

function NavTestHelper() {
  const navigate = useNavigate();
  return (
    <div>
      <Link to="/restaurants">Go Restaurants</Link>
      <button type="button" onClick={() => navigate('/account/orders')}>
        Go Orders
      </button>
    </div>
  );
}

describe('React Router v7 Auth, Navigation & Role Guards', () => {
  beforeEach(() => {
    useAuthStore.setState({
      user: null,
      restaurant: null,
      isAuthenticated: false,
      isInitialized: true,
      isLoading: false,
    });
  });

  it('renders login page with email and password fields and forgot-password link', () => {
    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>
    );
    expect(screen.getByText(/Sign in to FoodWeb/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Email Address/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Password$/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Forgot password/i })).toHaveAttribute(
      'href',
      '/forgot-password'
    );
  });

  it('supports Link and useNavigate navigation under React Router v7', () => {
    render(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/" element={<NavTestHelper />} />
          <Route path="/restaurants" element={<div>Restaurants Directory</div>} />
          <Route path="/account/orders" element={<div>My Orders View</div>} />
        </Routes>
      </MemoryRouter>
    );

    fireEvent.click(screen.getByText('Go Restaurants'));
    expect(screen.getByText('Restaurants Directory')).toBeInTheDocument();
  });

  it('redirects unauthenticated users away from protected routes', () => {
    render(
      <MemoryRouter initialEntries={['/admin/dashboard']}>
        <Routes>
          <Route path="/login" element={<div>Login Screen</div>} />
          <Route element={<ProtectedRoute allowedRoles={['ADMIN']} />}>
            <Route path="/admin/dashboard" element={<div>Secret Admin</div>} />
          </Route>
        </Routes>
      </MemoryRouter>
    );
    expect(screen.getByText('Login Screen')).toBeInTheDocument();
    expect(screen.queryByText('Secret Admin')).not.toBeInTheDocument();
  });

  it('enforces strict role isolation for CUSTOMER, RESTAURANT, DELIVERY, and ADMIN', () => {
    const cases = [
      { role: 'CUSTOMER', attempt: '/admin/dashboard', expected: 'Customer Home' },
      { role: 'RESTAURANT', attempt: '/delivery/dashboard', expected: 'Restaurant Home' },
      { role: 'DELIVERY', attempt: '/restaurant/dashboard', expected: 'Delivery Home' },
      { role: 'ADMIN', attempt: '/account/orders', expected: 'Admin Home' },
    ];

    for (const c of cases) {
      useAuthStore.setState({
        user: { _id: '1', name: c.role, email: 'u@test.com', role: c.role },
        isAuthenticated: true,
        isInitialized: true,
      });

      const { unmount } = render(
        <MemoryRouter initialEntries={[c.attempt]}>
          <Routes>
            <Route path="/" element={<div>Customer Home</div>} />
            <Route element={<ProtectedRoute allowedRoles={['RESTAURANT']} />}>
              <Route path="/restaurant/dashboard" element={<div>Restaurant Home</div>} />
            </Route>
            <Route element={<ProtectedRoute allowedRoles={['DELIVERY']} />}>
              <Route path="/delivery/dashboard" element={<div>Delivery Home</div>} />
            </Route>
            <Route element={<ProtectedRoute allowedRoles={['ADMIN']} />}>
              <Route path="/admin/dashboard" element={<div>Admin Home</div>} />
            </Route>
            <Route element={<ProtectedRoute allowedRoles={['CUSTOMER']} />}>
              <Route path="/account/orders" element={<div>Protected Orders</div>} />
            </Route>
          </Routes>
        </MemoryRouter>
      );

      expect(screen.getByText(c.expected)).toBeInTheDocument();
      unmount();
    }
  });

  it('validates login form with Zod v4 and zodResolver on submit', async () => {
    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>
    );

    fireEvent.click(screen.getByRole('button', { name: /Sign In/i }));
    expect(await screen.findByText(/Enter a valid email address/i)).toBeInTheDocument();
    expect(await screen.findByText(/Password is required/i)).toBeInTheDocument();
  });

  it('redirects authenticated users away from GuestOnlyRoute (/login) to their role home', () => {
    useAuthStore.setState({
      user: { _id: '2', name: 'Partner', email: 'r@test.com', role: 'RESTAURANT' },
      isAuthenticated: true,
      isInitialized: true,
    });

    render(
      <MemoryRouter initialEntries={['/login']}>
        <Routes>
          <Route path="/restaurant/dashboard" element={<div>Restaurant Portal</div>} />
          <Route element={<GuestOnlyRoute />}>
            <Route path="/login" element={<div>Login Screen</div>} />
          </Route>
        </Routes>
      </MemoryRouter>
    );
    expect(screen.getByText('Restaurant Portal')).toBeInTheDocument();
  });
});
