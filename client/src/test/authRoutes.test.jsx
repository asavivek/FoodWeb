import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ProtectedRoute } from '../routes/ProtectedRoute';
import { useAuthStore } from '../store/authStore';
import { LoginPage } from '../pages/auth/LoginPage';

describe('Phase 1 Frontend Auth & Role Guards', () => {
  beforeEach(() => {
    useAuthStore.setState({
      user: null,
      restaurant: null,
      isAuthenticated: false,
      isInitialized: true,
      isLoading: false,
    });
  });

  it('renders login page with email and password fields', () => {
    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>
    );
    expect(screen.getByText(/Sign in to FoodWeb/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Email Address/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Password$/i)).toBeInTheDocument();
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

  it('prevents a CUSTOMER from accessing ADMIN or RESTAURANT dashboards', () => {
    useAuthStore.setState({
      user: { _id: '1', name: 'Customer', email: 'c@test.com', role: 'CUSTOMER' },
      isAuthenticated: true,
      isInitialized: true,
    });

    render(
      <MemoryRouter initialEntries={['/admin/dashboard']}>
        <Routes>
          <Route path="/" element={<div>Customer Home</div>} />
          <Route element={<ProtectedRoute allowedRoles={['ADMIN']} />}>
            <Route path="/admin/dashboard" element={<div>Secret Admin</div>} />
          </Route>
        </Routes>
      </MemoryRouter>
    );
    expect(screen.getByText('Customer Home')).toBeInTheDocument();
    expect(screen.queryByText('Secret Admin')).not.toBeInTheDocument();
  });
});
