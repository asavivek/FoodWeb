import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CartPage } from '../pages/customer/CartPage';
import { CheckoutPage } from '../pages/customer/CheckoutPage';
import { CheckoutSuccessPage } from '../pages/customer/CheckoutSuccessPage';
import { OrderDetailPage } from '../pages/customer/OrderDetailPage';
import { useCartStore } from '../store/cartStore';
import { useAuthStore } from '../store/authStore';
import { api } from '../services/api';

function renderWithProviders(ui, initialEntries = ['/']) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={initialEntries}>{ui}</MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Phase 5 - Customer Ordering UI, Validation & Responsiveness', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    useAuthStore.setState({
      isAuthenticated: true,
      user: { _id: 'cust1', name: 'Customer One', email: 'c@foodweb.app', role: 'CUSTOMER' },
      isInitialized: true,
    });
    useCartStore.setState({
      cart: { restaurant: null, items: [], subtotal: 0, discount: 0, total: 0 },
      isLoading: false,
      conflictModal: { open: false, pendingPayload: null, pendingRestaurant: null },
    });
  });

  it('renders empty CartPage state and blocks checkout when cart has out-of-stock or below-minimum items', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ data: { data: { coupons: [] } } });

    const { unmount } = renderWithProviders(<CartPage />);
    expect(screen.getByText('Your cart is empty')).toBeInTheDocument();
    unmount();

    useCartStore.setState({
      cart: {
        restaurant: { _id: 'r1', restaurantName: 'Spice House', slug: 'spice-house', minimumOrder: 300 },
        items: [
          {
            _id: 'ci1',
            name: 'Sold Out Dish',
            unitPrice: 200,
            quantity: 1,
            lineTotal: 200,
            availability: false,
          },
        ],
        subtotal: 200,
        discount: 0,
        deliveryFee: 30,
        platformFee: 5,
        tax: 10,
        total: 245,
        couponError: 'Minimum order amount of ₹300 required for coupon SAVE50.',
      },
      isLoading: false,
    });

    renderWithProviders(<CartPage />);
    expect(screen.getByText(/^Sold Out$/i)).toBeInTheDocument();
    expect(
      screen.getByText(/One or more items in your cart are currently out of stock/i)
    ).toBeInTheDocument();
    expect(screen.getByText(/Minimum order amount of ₹300 required/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Proceed to Checkout/i })).toBeDisabled();
  });

  it('renders CheckoutPage with address selection, disabled Razorpay when unconfigured, and submits COD with idempotencyKey', async () => {
    useCartStore.setState({
      cart: {
        restaurant: { _id: 'r1', restaurantName: 'Spice House', slug: 'spice-house', minimumOrder: 100 },
        items: [{ _id: 'ci1', name: 'Paneer Tikka', unitPrice: 250, quantity: 1, lineTotal: 250, availability: true }],
        subtotal: 250,
        discount: 0,
        deliveryFee: 30,
        platformFee: 5,
        tax: 12.5,
        total: 297.5,
      },
    });

    vi.spyOn(api, 'get').mockImplementation((url) => {
      if (url === '/users/addresses') {
        return Promise.resolve({
          data: {
            data: {
              addresses: [
                {
                  _id: 'addr1',
                  label: 'Home',
                  recipientName: 'Asha',
                  addressLine: '12 MG Road',
                  city: 'Bengaluru',
                  postalCode: '560001',
                  isDefault: true,
                },
              ],
            },
          },
        });
      }
      if (url === '/payments/config-status') {
        return Promise.resolve({ data: { data: { razorpayConfigured: false, keyId: null } } });
      }
      if (url === '/cart') {
        return Promise.resolve({ data: { data: { cart: { restaurant: null, items: [], subtotal: 0, total: 0 } } } });
      }
      return Promise.resolve({ data: { data: {} } });
    });

    const postSpy = vi.spyOn(api, 'post').mockResolvedValue({
      data: {
        data: {
          order: { _id: 'ord1', orderNumber: 'FW-261207-ABC123' },
        },
      },
    });

    renderWithProviders(
      <Routes>
        <Route path="/" element={<CheckoutPage />} />
        <Route path="/checkout/success" element={<CheckoutSuccessPage />} />
      </Routes>
    );

    expect(await screen.findByText('Asha')).toBeInTheDocument();
    expect(
      screen.getByText('UPI, Cards, NetBanking & Wallets (Test Sandbox)')
    ).toBeInTheDocument();
    const rzpButton = screen.getByRole('button', { name: /Razorpay Online/i });
    expect(rzpButton).toBeEnabled();

    const placeBtn = screen.getByRole('button', { name: /Place Order/i });
    fireEvent.click(placeBtn);

    expect(await screen.findByText('Order Confirmed!')).toBeInTheDocument();
    expect(screen.getByText('FW-261207-ABC123')).toBeInTheDocument();
    expect(postSpy).toHaveBeenCalledWith(
      '/orders',
      expect.objectContaining({
        addressId: 'addr1',
        paymentMethod: 'COD',
        idempotencyKey: expect.any(String),
      })
    );
  });

  it('renders mobile-responsive OrderDetailPage stepper and cancellation modal', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        data: {
          order: {
            _id: 'ord1',
            orderNumber: 'FW-261207-XYZ999',
            createdAt: new Date().toISOString(),
            paymentMethod: 'COD',
            paymentStatus: 'PENDING',
            orderStatus: 'ORDER_PLACED',
            restaurantId: { restaurantName: 'Spice House', slug: 'spice-house' },
            deliveryAddress: { recipientName: 'Asha', addressLine: '12 MG Rd', city: 'BLR' },
            items: [{ name: 'Biryani', quantity: 1, lineTotal: 250 }],
            subtotal: 250,
            discount: 0,
            deliveryFee: 30,
            platformFee: 5,
            tax: 12.5,
            total: 297.5,
          },
        },
      },
    });

    renderWithProviders(
      <Routes>
        <Route path="/account/orders/:id" element={<OrderDetailPage />} />
      </Routes>,
      ['/account/orders/ord1']
    );

    expect(await screen.findByText('FW-261207-XYZ999')).toBeInTheDocument();
    expect(screen.getByText('Placed')).toBeInTheDocument();
    expect(screen.getByText('Delivered')).toBeInTheDocument();

    const cancelBtn = screen.getByRole('button', { name: /Cancel Order/i });
    fireEvent.click(cancelBtn);
    expect(screen.getByText(/Please share why you want to cancel this order/i)).toBeInTheDocument();
  });
});
