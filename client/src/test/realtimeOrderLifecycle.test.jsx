import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockGet = vi.fn();
const mockPost = vi.fn();
const mockPatch = vi.fn();
const mockToastSuccess = vi.fn();

const handlers = new Map();
const mockSocket = {
  connected: true,
  disconnect: vi.fn(),
  emit: vi.fn(),
  on: vi.fn((event, cb) => {
    if (!handlers.has(event)) handlers.set(event, new Set());
    handlers.get(event).add(cb);
  }),
  off: vi.fn((event, cb) => {
    handlers.get(event)?.delete(cb);
  }),
  io: {
    on: vi.fn((event, cb) => {
      if (!handlers.has(`io:${event}`)) handlers.set(`io:${event}`, new Set());
      handlers.get(`io:${event}`).add(cb);
    }),
    off: vi.fn((event, cb) => {
      handlers.get(`io:${event}`)?.delete(cb);
    }),
  },
  __trigger(event, payload) {
    handlers.get(event)?.forEach((cb) => cb(payload));
  },
};

vi.mock('../services/api', () => ({
  api: {
    get: (...args) => mockGet(...args),
    post: (...args) => mockPost(...args),
    patch: (...args) => mockPatch(...args),
  },
  getApiErrorMessage: (err, fb = 'Error') => err?.message || fb,
  getAccessTokenMemory: () => 'test-token',
}));

vi.mock('socket.io-client', () => ({
  io: vi.fn(() => mockSocket),
}));

vi.mock('react-hot-toast', () => ({
  default: Object.assign(vi.fn(), {
    success: (...args) => mockToastSuccess(...args),
    error: vi.fn(),
  }),
}));

vi.mock('../store/authStore', () => ({
  useAuthStore: () => ({
    isAuthenticated: true,
    user: {
      _id: 'u1',
      role: 'DELIVERY',
      deliveryProfile: { approvalStatus: 'APPROVED', isOnline: true },
    },
    refreshMe: vi.fn(),
  }),
}));

import {
  clearProcessedSocketEvents,
  isFreshOrderEvent,
  markSocketEventProcessed,
  useSocketConnection,
} from '../hooks/useSocket';
import { OrderDetailPage } from '../pages/customer/OrderDetailPage';
import { RestaurantOrdersPage } from '../pages/restaurant/RestaurantOrdersPage';
import { DeliveryActiveOrderPage } from '../pages/delivery/DeliveryPages';

function SocketMountedWrapper({ children }) {
  useSocketConnection();
  return children;
}

function renderWithClient(ui, initialEntry = '/') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <SocketMountedWrapper>{ui}</SocketMountedWrapper>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Phase 8 - Frontend Real-Time Order Lifecycle & Reconnect Recovery', () => {
  beforeEach(() => {
    handlers.clear();
    clearProcessedSocketEvents();
    vi.clearAllMocks();
  });

  it('deduplicates repeated socket event IDs and rejects stale out-of-order updates', () => {
    expect(markSocketEventProcessed({ eventId: 'evt-1' })).toBe(true);
    expect(markSocketEventProcessed({ eventId: 'evt-1' })).toBe(false);

    const currentOrder = { statusHistory: [{ status: 'ORDER_PLACED' }, { status: 'PREPARING' }] };
    expect(isFreshOrderEvent(currentOrder, { statusVersion: 1 })).toBe(false);
    expect(isFreshOrderEvent(currentOrder, { statusVersion: 2 })).toBe(true);
  });

  it('joins order room, avoids duplicate event refetches, recovers on reconnect, and renders DELIVERY_FAILED', async () => {
    let fetchCount = 0;
    mockGet.mockImplementation(() => {
      fetchCount += 1;
      return Promise.resolve({
        data: {
          data: {
            order: {
              _id: 'ord-1',
              orderNumber: 'FW-LIVE-01',
              orderStatus: fetchCount > 1 ? 'DELIVERY_FAILED' : 'PICKED_UP',
              paymentMethod: 'RAZORPAY',
              paymentStatus: fetchCount > 1 ? 'REFUND_PENDING' : 'PAID',
              cancellationReason: fetchCount > 1 ? 'Customer unreachable' : '',
              createdAt: new Date().toISOString(),
              restaurantId: { restaurantName: 'Curry House', address: { addressLine: '1 Rd' } },
              deliveryAddress: { addressLine: '99 Lane' },
              items: [{ name: 'Biryani', quantity: 1, lineTotal: 250 }],
              subtotal: 250,
              deliveryFee: 30,
              platformFee: 5,
              tax: 12.5,
              discount: 0,
              total: 297.5,
              statusHistory: [{ status: 'ORDER_PLACED' }, { status: 'PICKED_UP' }],
            },
          },
        },
      });
    });

    renderWithClient(
      <Routes>
        <Route path="/account/orders/:id" element={<OrderDetailPage />} />
      </Routes>,
      '/account/orders/ord-1'
    );

    await waitFor(() => expect(screen.getByText('FW-LIVE-01')).toBeInTheDocument());
    expect(mockSocket.emit).toHaveBeenCalledWith('order:join', 'ord-1');

    // Duplicate eventId triggers at most one refetch
    mockSocket.__trigger('order:status', {
      eventId: 'dup-1',
      orderId: 'ord-1',
      orderStatus: 'OUT_FOR_DELIVERY',
      statusVersion: 3,
    });
    mockSocket.__trigger('order:status', {
      eventId: 'dup-1',
      orderId: 'ord-1',
      orderStatus: 'OUT_FOR_DELIVERY',
      statusVersion: 3,
    });

    await waitFor(() => expect(fetchCount).toBe(2));

    // Reconnect triggers room rejoin + API recovery
    mockSocket.__trigger('connect');
    await waitFor(() => expect(fetchCount).toBe(3));
    expect(screen.getByText(/Customer unreachable/i)).toBeInTheDocument();
    expect(screen.getByText(/Refund is being processed/i)).toBeInTheDocument();
  });

  it('deduplicates order:created + order:placed on RestaurantOrdersPage and supports failDelivery on DeliveryActiveOrderPage', async () => {
    mockGet.mockImplementation((url) => {
      if (url.startsWith('/restaurant/orders')) {
        return Promise.resolve({ data: { data: { orders: [] } } });
      }
      if (url === '/delivery/assignments') {
        return Promise.resolve({
          data: {
            data: {
              activeAssignment: {
                _id: 'assign-1',
                orderId: {
                  _id: 'ord-2',
                  orderNumber: 'FW-DEL-02',
                  orderStatus: 'OUT_FOR_DELIVERY',
                  paymentMethod: 'COD',
                  total: 320,
                  restaurantId: { restaurantName: 'Kitchen 2', address: { addressLine: '1 St' } },
                  deliveryAddress: { recipientName: 'Ravi', addressLine: '2 Rd', city: 'BLR', phone: '9876543210' },
                },
              },
              openAssignments: [],
            },
          },
        });
      }
      return Promise.resolve({ data: { data: {} } });
    });
    mockPost.mockResolvedValue({ data: { message: 'Delivery marked as failed.' } });

    const { unmount } = renderWithClient(<RestaurantOrdersPage />);
    await waitFor(() => expect(screen.getByText(/Incoming & Active Orders/i)).toBeInTheDocument());

    const samePayload = { eventId: 'evt-new-1', orderId: 'o1', orderNumber: 'FW-999' };
    mockSocket.__trigger('order:created', samePayload);
    mockSocket.__trigger('order:placed', samePayload);
    expect(mockToastSuccess).toHaveBeenCalledTimes(1);
    unmount();

    renderWithClient(<DeliveryActiveOrderPage />);
    await waitFor(() => expect(screen.getByText('FW-DEL-02')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: /Report Issue/i }));
    fireEvent.change(screen.getByPlaceholderText(/Describe the issue/i), {
      target: { value: 'Customer unreachable after 3 calls' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Mark Delivery Failed/i }));

    await waitFor(() =>
      expect(mockPost).toHaveBeenCalledWith('/delivery/orders/ord-2/fail', {
        reason: 'Customer unreachable after 3 calls',
      })
    );
  });
});
