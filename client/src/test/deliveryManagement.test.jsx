import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  DeliveryDashboardPage,
  DeliveryAssignmentsPage,
  DeliveryActiveOrderPage,
  DeliveryProfilePage,
} from '../pages/delivery/DeliveryPages';
import { useAuthStore } from '../store/authStore';
import { api } from '../services/api';

function renderWithProviders(ui) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Phase 7 - Delivery Partner Dashboard UI, Privacy & Workflows', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({
      isAuthenticated: true,
      isInitialized: true,
      user: {
        _id: 'del1',
        name: 'Rohan Rider',
        phone: '9876543210',
        role: 'DELIVERY',
        deliveryProfile: {
          approvalStatus: 'PENDING_APPROVAL',
          isOnline: false,
          vehicleType: 'SCOOTER',
          vehicleNumber: 'KA-01-9999',
          licenseNumber: 'DL-1234',
          aadharOrIdNumber: '1234-5678',
          totalDeliveries: 0,
        },
      },
    });
  });

  it('blocks offline/online toggle on DeliveryDashboardPage until APPROVED', () => {
    const { unmount } = renderWithProviders(<DeliveryDashboardPage />);
    expect(screen.getByText(/once an administrator approves your documents/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Go Online/i })).toBeDisabled();
    unmount();

    useAuthStore.setState((prev) => ({
      ...prev,
      user: {
        ...prev.user,
        deliveryProfile: {
          ...prev.user.deliveryProfile,
          approvalStatus: 'SUSPENDED',
          rejectionReason: 'License expired',
        },
      },
    }));
    renderWithProviders(<DeliveryDashboardPage />);
    expect(screen.getByText(/License expired/i)).toBeInTheDocument();
  });

  it('renders open assignments with masked area info and handles active release + issue controls', async () => {
    useAuthStore.setState((prev) => ({
      ...prev,
      user: {
        ...prev.user,
        deliveryProfile: {
          ...prev.user.deliveryProfile,
          approvalStatus: 'APPROVED',
          isOnline: true,
        },
      },
    }));

    vi.spyOn(api, 'get').mockImplementation((url) => {
      if (url === '/delivery/assignments') {
        return Promise.resolve({
          data: {
            data: {
              activeAssignment: null,
              openAssignments: [
                {
                  _id: 'a1',
                  deliveryEarning: 40,
                  orderId: {
                    orderNumber: 'FW-261208-777',
                    restaurantId: {
                      restaurantName: 'Spice Garden',
                      address: { addressLine: '18 Church St', city: 'Bengaluru' },
                    },
                    deliveryAddress: { city: 'Bengaluru', postalCode: '560038' },
                  },
                },
              ],
            },
          },
        });
      }
      return Promise.resolve({ data: { data: {} } });
    });

    const { unmount } = renderWithProviders(<DeliveryAssignmentsPage />);
    expect(await screen.findByText('FW-261208-777')).toBeInTheDocument();
    expect(screen.getByText(/Dropoff Area: Bengaluru \(560038\)/i)).toBeInTheDocument();
    unmount();

    vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        data: {
          activeAssignment: {
            _id: 'a2',
            orderId: {
              _id: 'ord2',
              orderNumber: 'FW-261208-888',
              orderStatus: 'READY_FOR_PICKUP',
              paymentMethod: 'COD',
              total: 350,
              restaurantId: { restaurantName: 'Spice Garden', address: { addressLine: '18 Church St' } },
              deliveryAddress: {
                recipientName: 'Asha',
                addressLine: '42 Main Rd',
                city: 'Bengaluru',
                phone: '9876543210',
              },
            },
          },
          openAssignments: [],
        },
      },
    });

    renderWithProviders(<DeliveryActiveOrderPage />);
    expect(await screen.findByText('FW-261208-888')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Mark Order Picked Up/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Release Task/i })).toBeInTheDocument();
  });

  it('renders DeliveryProfilePage with Government ID and KYC document management', () => {
    vi.spyOn(api, 'get').mockResolvedValue({ data: { data: { cloudinaryConfigured: false } } });
    renderWithProviders(<DeliveryProfilePage />);
    expect(screen.getByPlaceholderText(/Government ID \/ Aadhar Number/i)).toHaveValue('1234-5678');

    fireEvent.click(screen.getByRole('button', { name: /Add Document/i }));
    expect(screen.getByPlaceholderText(/Document Label/i)).toBeInTheDocument();
  });
});
