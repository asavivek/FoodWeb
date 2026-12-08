import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RestaurantDashboardPage } from '../pages/restaurant/RestaurantDashboardPage';
import { RestaurantProfilePage } from '../pages/restaurant/RestaurantProfilePage';
import { RestaurantMenuPage } from '../pages/restaurant/RestaurantMenuPage';
import { RestaurantOrdersPage } from '../pages/restaurant/RestaurantOrdersPage';
import { ImageUploader } from '../components/common/ImageUploader';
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

describe('Phase 6 - Restaurant Partner Dashboard UI & Validation', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('renders onboarding CTA when partner has no restaurant (404) and analytics metrics when approved', async () => {
    vi.spyOn(api, 'get').mockRejectedValueOnce({ response: { status: 404 } });
    const { unmount } = renderWithProviders(<RestaurantDashboardPage />);
    expect(await screen.findByText('Complete Your Restaurant Onboarding')).toBeInTheDocument();
    unmount();

    vi.spyOn(api, 'get').mockResolvedValueOnce({
      data: {
        data: {
          restaurant: { restaurantName: 'Bistro', approvalStatus: 'APPROVED' },
          summary: {
            todayRevenue: 600,
            monthRevenue: 4500,
            netEarnings: 3825,
            commissionRate: 15,
            completedOrders: 10,
            cancelledOrders: 1,
            averageOrderValue: 450,
          },
          dailyRevenue: [],
          popularItems: [{ _id: 'Truffle Pasta', quantitySold: 12, revenue: 3600 }],
        },
      },
    });

    renderWithProviders(<RestaurantDashboardPage />);
    expect(await screen.findByText('₹3825')).toBeInTheDocument();
    expect(screen.getByText('Truffle Pasta')).toBeInTheDocument();
    expect(screen.getByText(/Avg ₹450 \/ order/i)).toBeInTheDocument();
  });

  it('renders full RestaurantProfilePage address/delivery fields and locks live toggles when pending approval', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        data: {
          restaurant: {
            _id: 'r1',
            restaurantName: 'Pending Kitchen',
            approvalStatus: 'PENDING_APPROVAL',
            address: { addressLine: '1 St', city: 'BLR', state: 'KA', postalCode: '560001' },
            isOpen: false,
            isDeliveryAvailable: true,
          },
        },
      },
    });

    renderWithProviders(<RestaurantProfilePage />);
    expect(await screen.findByDisplayValue('Pending Kitchen')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('State *')).toHaveValue('KA');
    expect(screen.getByText(/Live Open & Delivery toggles unlock after/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Accepting Orders/i)).toBeDisabled();
  });

  it('renders menu availability stats, orders workflow buttons, and unconfigured Cloudinary helper', async () => {
    vi.spyOn(api, 'get').mockImplementation((url) => {
      if (url === '/menu/categories') {
        return Promise.resolve({ data: { data: { categories: [{ _id: 'c1', name: 'Starters' }] } } });
      }
      if (url === '/menu/my-items') {
        return Promise.resolve({
          data: {
            data: {
              items: [
                {
                  _id: 'm1',
                  name: 'Paneer Tikka',
                  price: 250,
                  foodType: 'VEG',
                  availability: true,
                  categoryId: { _id: 'c1', name: 'Starters' },
                },
              ],
            },
          },
        });
      }
      if (url === '/restaurant/orders') {
        return Promise.resolve({
          data: {
            data: {
              orders: [
                {
                  _id: 'o1',
                  orderNumber: 'FW-261208-001',
                  orderStatus: 'ORDER_PLACED',
                  paymentMethod: 'COD',
                  paymentStatus: 'PENDING',
                  total: 295,
                  createdAt: new Date().toISOString(),
                  customerId: { name: 'Asha', phone: '9876543210' },
                  items: [{ name: 'Paneer Tikka', quantity: 1 }],
                },
              ],
            },
          },
        });
      }
      if (url === '/uploads/status') {
        return Promise.resolve({ data: { data: { cloudinaryConfigured: false } } });
      }
      return Promise.resolve({ data: { data: {} } });
    });

    const { unmount } = renderWithProviders(<RestaurantMenuPage />);
    expect(await screen.findByText('Paneer Tikka')).toBeInTheDocument();
    expect(screen.getByText(/1 available • 0 sold out/i)).toBeInTheDocument();
    unmount();

    const { unmount: unmountOrders } = renderWithProviders(<RestaurantOrdersPage />);
    expect(await screen.findByText('FW-261208-001')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Accept Order/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Reject Order/i })).toBeInTheDocument();
    unmountOrders();

    renderWithProviders(<ImageUploader label="Logo" value={{ url: '' }} onChange={() => {}} />);
    expect(
      await screen.findByText(/Cloudinary unconfigured — paste HTTPS image URL/i)
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Upload/i })).toBeDisabled();
  });
});
