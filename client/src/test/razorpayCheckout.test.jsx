import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockGet = vi.fn();
const mockPost = vi.fn();
const mockToastSuccess = vi.fn();
const mockToastError = vi.fn();
const mockFetchCart = vi.fn();

vi.mock('../services/api', () => ({
  api: {
    get: (...args) => mockGet(...args),
    post: (...args) => mockPost(...args),
    patch: vi.fn(),
  },
  getApiErrorMessage: (err, fb = 'Error') => err?.message || fb,
  getAccessTokenMemory: () => 'test-token',
}));

vi.mock('react-hot-toast', () => ({
  default: Object.assign(vi.fn(), {
    success: (...args) => mockToastSuccess(...args),
    error: (...args) => mockToastError(...args),
  }),
}));

vi.mock('../store/authStore', () => ({
  useAuthStore: () => ({
    isAuthenticated: true,
    user: { _id: 'c1', name: 'Priya', email: 'priya@test.com', phone: '9876543210', role: 'CUSTOMER' },
  }),
}));

vi.mock('../hooks/useSocket', () => ({
  useSocket: () => null,
  isFreshOrderEvent: () => true,
  markSocketEventProcessed: () => true,
}));

import { useCartStore } from '../store/cartStore';
import { CheckoutPage } from '../pages/customer/CheckoutPage';
import { CheckoutSuccessPage } from '../pages/customer/CheckoutSuccessPage';
import { OrderDetailPage } from '../pages/customer/OrderDetailPage';

function renderWithClient(ui, initialEntry = '/') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>{ui}</MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Phase 9 - Frontend Razorpay Checkout & Retry Payment UI', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFetchCart.mockResolvedValue({});
    useCartStore.setState({
      fetchCart: mockFetchCart,
      cart: {
        restaurant: { _id: 'r1', restaurantName: 'Spice House', minimumOrder: 100 },
        items: [{ _id: 'ci1', name: 'Biryani', quantity: 1, lineTotal: 250, availability: true }],
        subtotal: 250,
        discount: 0,
        deliveryFee: 30,
        platformFee: 5,
        tax: 12.5,
        total: 297.5,
      },
    });
  });

  it('completes Razorpay checkout flow end-to-end when configured and prevents duplicate order on retry after failure', async () => {
    mockGet.mockImplementation((url) => {
      if (url === '/users/addresses') {
        return Promise.resolve({
          data: {
            data: {
              addresses: [
                {
                  _id: 'addr1',
                  label: 'Home',
                  recipientName: 'Priya',
                  addressLine: '12 Main Rd',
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
        return Promise.resolve({
          data: { data: { razorpayConfigured: true, keyId: 'rzp_test_ui', currency: 'INR' } },
        });
      }
      return Promise.resolve({ data: { data: {} } });
    });

    let capturedOptions = null;
    const mockRzpHandlers = {};
    window.Razorpay = vi.fn(function MockRazorpay(opts) {
      capturedOptions = opts;
      return {
        on: (ev, cb) => {
          mockRzpHandlers[ev] = cb;
        },
        open: vi.fn(),
      };
    });

    mockPost.mockImplementation((url) => {
      if (url === '/orders') {
        return Promise.resolve({
          data: { data: { order: { _id: 'ord-rzp-1', orderNumber: 'FW-RZP-1', total: 297.5 } } },
        });
      }
      if (url === '/payments/create-order') {
        return Promise.resolve({
          data: {
            data: {
              razorpayOrderId: 'order_rzp_mock',
              amount: 29750,
              currency: 'INR',
              keyId: 'rzp_test_ui',
            },
          },
        });
      }
      if (url === '/payments/verify') {
        return Promise.resolve({ data: { data: { order: { _id: 'ord-rzp-1', paymentStatus: 'PAID' } } } });
      }
      return Promise.resolve({ data: { data: {} } });
    });

    renderWithClient(
      <Routes>
        <Route path="/" element={<CheckoutPage />} />
        <Route path="/checkout/success" element={<CheckoutSuccessPage />} />
      </Routes>
    );

    expect(await screen.findByText('UPI, Cards, Net Banking')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Razorpay Online/i }));
    fireEvent.click(screen.getByRole('button', { name: /Place Order/i }));

    await waitFor(() => expect(capturedOptions).toBeTruthy());
    expect(capturedOptions.order_id).toBe('order_rzp_mock');

    // Simulate gateway failure first -> shows error + Retry Payment without calling /orders again
    mockRzpHandlers['payment.failed']({ error: { description: 'Bank declined transaction' } });
    expect(await screen.findByText(/Bank declined transaction/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Retry Payment/i }));
    await waitFor(() =>
      expect(mockPost.mock.calls.filter((c) => c[0] === '/payments/create-order')).toHaveLength(2)
    );
    expect(mockPost.mock.calls.filter((c) => c[0] === '/orders')).toHaveLength(1);

    // Complete payment handler
    await capturedOptions.handler({
      razorpay_order_id: 'order_rzp_mock',
      razorpay_payment_id: 'pay_rzp_ok',
      razorpay_signature: 'sig_ok',
    });

    expect(await screen.findByText('Order Confirmed!')).toBeInTheDocument();
    expect(mockFetchCart).toHaveBeenCalled();
  });

  it('allows customer to retry failed Razorpay payment from OrderDetailPage and refreshes receipt', async () => {
    let paid = false;
    mockGet.mockImplementation(() =>
      Promise.resolve({
        data: {
          data: {
            order: {
              _id: 'ord-retry-1',
              orderNumber: 'FW-RETRY-01',
              orderStatus: 'ORDER_PLACED',
              paymentMethod: 'RAZORPAY',
              paymentStatus: paid ? 'PAID' : 'FAILED',
              createdAt: new Date().toISOString(),
              restaurantId: { restaurantName: 'Spice House', address: { addressLine: '1 St' } },
              deliveryAddress: { addressLine: '2 Rd' },
              items: [{ name: 'Biryani', quantity: 1, lineTotal: 250 }],
              subtotal: 250,
              deliveryFee: 30,
              platformFee: 5,
              tax: 12.5,
              discount: 0,
              total: 297.5,
            },
          },
        },
      })
    );

    let capturedOptions = null;
    window.Razorpay = vi.fn(function MockRzp(opts) {
      capturedOptions = opts;
      return { on: vi.fn(), open: vi.fn() };
    });

    mockPost.mockImplementation((url) => {
      if (url === '/payments/create-order') {
        return Promise.resolve({
          data: {
            data: { razorpayOrderId: 'order_retry_2', amount: 29750, currency: 'INR', keyId: 'rzp_test_ui' },
          },
        });
      }
      if (url === '/payments/verify') {
        paid = true;
        return Promise.resolve({ data: { data: { order: { _id: 'ord-retry-1', paymentStatus: 'PAID' } } } });
      }
      return Promise.resolve({ data: { data: {} } });
    });

    renderWithClient(
      <Routes>
        <Route path="/account/orders/:id" element={<OrderDetailPage />} />
      </Routes>,
      '/account/orders/ord-retry-1'
    );

    const retryBtn = await screen.findByRole('button', { name: /Retry Payment/i });
    fireEvent.click(retryBtn);

    await waitFor(() => expect(capturedOptions?.order_id).toBe('order_retry_2'));
    await capturedOptions.handler({
      razorpay_order_id: 'order_retry_2',
      razorpay_payment_id: 'pay_retry_2',
      razorpay_signature: 'sig_retry_2',
    });

    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /Retry Payment/i })).not.toBeInTheDocument()
    );
    expect(mockToastSuccess).toHaveBeenCalledWith('Payment verified and confirmed!');
  });

  it('opens RazorpaySimulatorModal in Test Sandbox mode when live keys are unconfigured, handles failure retry, and confirms order', async () => {
    mockGet.mockImplementation((url) => {
      if (url === '/users/addresses') {
        return Promise.resolve({
          data: {
            data: {
              addresses: [
                {
                  _id: 'addr1',
                  label: 'Home',
                  recipientName: 'Priya',
                  addressLine: '12 Main Rd',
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
        return Promise.resolve({
          data: { data: { razorpayConfigured: false, sandboxEnabled: true, keyId: '', currency: 'INR' } },
        });
      }
      return Promise.resolve({ data: { data: {} } });
    });

    mockPost.mockImplementation((url) => {
      if (url === '/orders') {
        return Promise.resolve({
          data: { data: { order: { _id: 'ord-sbx-1', orderNumber: 'FW-SBX-1', total: 297.5 } } },
        });
      }
      if (url === '/payments/verify') {
        return Promise.resolve({
          data: { data: { order: { _id: 'ord-sbx-1', orderNumber: 'FW-SBX-1', paymentStatus: 'PAID' }, isSandbox: true } },
        });
      }
      return Promise.resolve({ data: { data: {} } });
    });

    renderWithClient(
      <Routes>
        <Route path="/" element={<CheckoutPage />} />
        <Route path="/checkout/success" element={<CheckoutSuccessPage />} />
      </Routes>
    );

    expect(
      await screen.findByText('UPI, Cards, NetBanking & Wallets (Test Sandbox)')
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Razorpay Online/i }));
    fireEvent.click(screen.getByRole('button', { name: /Place Order/i }));

    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('TEST MODE')).toBeInTheDocument();
    expect(screen.getByDisplayValue('success@razorpay')).toBeInTheDocument();

    // Switch through Card & NetBanking tabs
    fireEvent.click(screen.getByRole('button', { name: /^Card$/i }));
    expect(screen.getByDisplayValue('4111 •••• •••• 1111')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^NetBanking$/i }));
    expect(screen.getByRole('button', { name: 'HDFC' })).toBeInTheDocument();

    // Simulate Failure -> keeps pending order so retry does not create a second order
    fireEvent.click(screen.getByRole('button', { name: /Simulate Failure/i }));
    expect(await screen.findByText(/Simulated Razorpay payment declined/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Retry Payment/i }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Pay ₹297\.50 \(Simulate Success\)/i }));

    expect(await screen.findByText('Order Confirmed!')).toBeInTheDocument();
    expect(mockPost.mock.calls.filter((c) => c[0] === '/orders')).toHaveLength(1);
    expect(mockPost).toHaveBeenCalledWith(
      '/payments/verify',
      expect.objectContaining({
        orderId: 'ord-sbx-1',
        isSandbox: true,
      })
    );
    expect(mockFetchCart).toHaveBeenCalled();
  });
});
