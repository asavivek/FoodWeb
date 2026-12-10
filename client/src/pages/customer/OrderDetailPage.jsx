import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { CheckCircle2, CreditCard, Phone, Star, XCircle } from 'lucide-react';
import { api, getApiErrorMessage } from '../../services/api';
import { useAuthStore } from '../../store/authStore';
import { launchRazorpayCheckoutForOrder } from '../../utils/razorpayCheckout';
import { RazorpaySimulatorModal } from '../../components/common/RazorpaySimulatorModal';
import {
  isFreshOrderEvent,
  markSocketEventProcessed,
  useSocket,
} from '../../hooks/useSocket';
import { StatusBadge } from '../../components/common/StatusBadge';
import { DeliveryTrackingMap } from '../../components/common/DeliveryTrackingMap';

const LIFECYCLE_STEPS = [
  { key: 'ORDER_PLACED', label: 'Placed' },
  { key: 'RESTAURANT_ACCEPTED', label: 'Accepted' },
  { key: 'PREPARING', label: 'Preparing' },
  { key: 'READY_FOR_PICKUP', label: 'Ready' },
  { key: 'PICKED_UP', label: 'Picked Up' },
  { key: 'OUT_FOR_DELIVERY', label: 'On the Way' },
  { key: 'DELIVERED', label: 'Delivered' },
];

export function OrderDetailPage() {
  const { id } = useParams();
  const { user } = useAuthStore();
  const queryClient = useQueryClient();
  const [riderLocation, setRiderLocation] = useState(null);
  const [cancelReason, setCancelReason] = useState('');
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const [retryingPayment, setRetryingPayment] = useState(false);
  const [paymentRetryError, setPaymentRetryError] = useState('');
  const [showSandboxModal, setShowSandboxModal] = useState(false);

  const { data: order, isLoading, isError, refetch } = useQuery({
    queryKey: ['order-detail', id],
    queryFn: async () => {
      const res = await api.get(`/orders/${id}`);
      return res.data.data.order;
    },
  });

  const { data: payConfig } = useQuery({
    queryKey: ['payment-config'],
    queryFn: async () => {
      const res = await api.get('/payments/config-status');
      return res.data.data;
    },
    enabled: Boolean(
      order &&
        order.paymentMethod === 'RAZORPAY' &&
        ['PENDING', 'FAILED'].includes(order.paymentStatus)
    ),
  });

  useEffect(() => {
    if (order?.deliveryPartnerId?.deliveryProfile?.currentLocation?.lat) {
      setRiderLocation(order.deliveryPartnerId.deliveryProfile.currentLocation);
    }
  }, [order]);

  const socket = useSocket();

  useEffect(() => {
    if (!socket || !id) return;

    let mounted = true;
    const joinOrderRoom = () => {
      socket.emit('order:join', id);
    };

    if (socket.connected) {
      joinOrderRoom();
    } else {
      joinOrderRoom();
    }

    const handleReconnect = () => {
      if (!mounted) return;
      joinOrderRoom();
      queryClient.invalidateQueries({ queryKey: ['order-detail', id] });
    };

    const refreshOrder = (payload) => {
      if (payload?.orderId && payload.orderId !== id) return;
      if (
        !markSocketEventProcessed(
          payload,
          `order-detail:${id}:${payload?.orderStatus || ''}:${payload?.statusVersion || ''}`
        )
      ) {
        return;
      }
      const current = queryClient.getQueryData(['order-detail', id]);
      if (!isFreshOrderEvent(current, payload)) return;
      queryClient.invalidateQueries({ queryKey: ['order-detail', id] });
    };

    const handleLocation = (payload) => {
      if (payload?.orderId === id && payload.location) {
        setRiderLocation(payload.location);
      }
    };

    const events = [
      'order:status',
      'order:accepted',
      'order:rejected',
      'order:preparing',
      'order:ready',
      'delivery:accepted',
      'delivery:pickedup',
      'delivery:outfordelivery',
      'delivery:delivered',
      'delivery:completed',
      'order:cancelled',
    ];
    events.forEach((ev) => socket.on(ev, refreshOrder));
    socket.on('delivery:location', handleLocation);
    socket.on('connect', handleReconnect);
    socket.io?.on?.('reconnect', handleReconnect);

    return () => {
      mounted = false;
      socket.emit('order:leave', id);
      events.forEach((ev) => socket.off(ev, refreshOrder));
      socket.off('delivery:location', handleLocation);
      socket.off('connect', handleReconnect);
      socket.io?.off?.('reconnect', handleReconnect);
    };
  }, [id, queryClient, socket]);

  const cancelMutation = useMutation({
    mutationFn: () => api.patch(`/orders/${id}/cancel`, { reason: cancelReason }),
    onSuccess: () => {
      toast.success('Order cancelled');
      setShowCancelModal(false);
      queryClient.invalidateQueries({ queryKey: ['order-detail', id] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const reviewMutation = useMutation({
    mutationFn: () => api.post('/reviews', { orderId: id, rating, comment }),
    onSuccess: () => {
      toast.success('Thank you for your review!');
      queryClient.invalidateQueries({ queryKey: ['order-detail', id] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const isSandboxRetryMode =
    payConfig?.razorpayConfigured === false && payConfig?.sandboxEnabled !== false;

  const handleSandboxRetrySuccess = async ({
    razorpayOrderId,
    razorpayPaymentId,
    razorpaySignature,
    paymentMethod: sandboxMethod,
  }) => {
    if (!order) return;
    setRetryingPayment(true);
    setPaymentRetryError('');
    try {
      await api.post('/payments/verify', {
        orderId: order._id,
        razorpayOrderId,
        razorpayPaymentId,
        razorpaySignature,
        paymentMethod: sandboxMethod,
        isSandbox: true,
      });
      setShowSandboxModal(false);
      toast.success('Payment verified and confirmed!');
      queryClient.invalidateQueries({ queryKey: ['order-detail', id] });
    } catch (err) {
      const msg = getApiErrorMessage(err, 'Sandbox payment verification failed.');
      setShowSandboxModal(false);
      setPaymentRetryError(msg);
      toast.error(msg);
    } finally {
      setRetryingPayment(false);
    }
  };

  const handleRetryPayment = async () => {
    if (!order || retryingPayment) return;
    setPaymentRetryError('');

    if (isSandboxRetryMode) {
      setShowSandboxModal(true);
      return;
    }

    setRetryingPayment(true);
    try {
      await launchRazorpayCheckoutForOrder({
        order,
        user,
        onVerifyingChange: (verifying) => setRetryingPayment(verifying),
        onSuccess: async () => {
          toast.success('Payment verified and confirmed!');
          setRetryingPayment(false);
          queryClient.invalidateQueries({ queryKey: ['order-detail', id] });
        },
        onError: (msg) => {
          setPaymentRetryError(msg);
          toast.error(msg);
          setRetryingPayment(false);
          queryClient.invalidateQueries({ queryKey: ['order-detail', id] });
        },
        onDismiss: () => {
          setPaymentRetryError('Payment checkout dismissed. You can retry anytime.');
          setRetryingPayment(false);
        },
      });
    } catch (err) {
      const msg = getApiErrorMessage(err, 'Unable to initiate payment.');
      setPaymentRetryError(msg);
      toast.error(msg);
      setRetryingPayment(false);
    }
  };

  if (isLoading) return <div className="h-72 animate-pulse rounded-2xl bg-stone-200" />;
  if (isError) {
    return (
      <div className="card-surface p-8 text-center">
        <p className="font-semibold text-charcoal">Could not load order details.</p>
        <button type="button" onClick={() => refetch()} className="btn-primary mt-4">
          Retry
        </button>
      </div>
    );
  }
  if (!order) return <div className="card-surface p-8 text-center">Order not found.</div>;

  const currentStepIndex = LIFECYCLE_STEPS.findIndex((s) => s.key === order.orderStatus);
  const canCancel = ['ORDER_PLACED', 'RESTAURANT_ACCEPTED'].includes(order.orderStatus);
  const isTerminalNegative = [
    'CANCELLED',
    'RESTAURANT_REJECTED',
    'DELIVERY_FAILED',
    'REFUND_PENDING',
    'REFUNDED',
  ].includes(order.orderStatus);

  return (
    <div className="space-y-6">
      <div className="card-surface p-6">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-stone-100 pb-4">
          <div>
            <p className="font-mono text-xs font-bold text-primary">{order.orderNumber}</p>
            <h2 className="font-display text-2xl font-bold text-charcoal">
              {order.restaurantId?.restaurantName}
            </h2>
            <p className="text-xs text-stone-500">
              Placed on {new Date(order.createdAt).toLocaleString()} • {order.paymentMethod} (
              {order.paymentStatus})
            </p>
          </div>
          <div className="flex items-center gap-3">
            <StatusBadge status={order.orderStatus} />
            {canCancel && (
              <button
                type="button"
                onClick={() => setShowCancelModal(true)}
                className="rounded-xl border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-bold text-danger hover:bg-red-100"
              >
                Cancel Order
              </button>
            )}
          </div>
        </div>

        {/* Live Stepper */}
        {!isTerminalNegative ? (
          <div className="mt-6 grid grid-cols-4 gap-x-2 gap-y-4 sm:grid-cols-7">
            {LIFECYCLE_STEPS.map((step, idx) => {
              const reached = idx <= currentStepIndex;
              return (
                <div key={step.key} className="flex flex-col items-center text-center">
                  <div
                    className={`flex h-8 w-8 items-center justify-center rounded-full text-xs font-bold ${
                      reached
                        ? 'bg-primary text-white shadow'
                        : 'border border-stone-200 bg-canvas text-stone-400'
                    }`}
                  >
                    {reached ? <CheckCircle2 className="h-4 w-4" /> : idx + 1}
                  </div>
                  <span
                    className={`mt-1.5 text-[10px] font-semibold ${
                      reached ? 'text-charcoal' : 'text-stone-400'
                    }`}
                  >
                    {step.label}
                  </span>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="mt-4 flex items-center gap-2 rounded-xl bg-red-50 p-4 text-sm text-danger">
            <XCircle className="h-5 w-5 shrink-0" />
            <span>
              {order.cancellationReason || order.rejectionReason || 'This order was closed.'}
              {order.paymentStatus === 'REFUND_PENDING' && ' • Refund is being processed.'}
              {order.paymentStatus === 'PARTIALLY_REFUNDED' && ' • Partial refund processed.'}
              {order.paymentStatus === 'REFUNDED' && ' • Refund completed.'}
            </span>
          </div>
        )}

        {!isTerminalNegative &&
          order.paymentMethod === 'RAZORPAY' &&
          ['PENDING', 'FAILED'].includes(order.paymentStatus) && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-800">
              <div>
                <p>
                  Online payment status: <span className="font-bold">{order.paymentStatus}</span>.
                  Complete payment to confirm online receipt.
                </p>
                {paymentRetryError && (
                  <p className="mt-1 font-semibold text-danger">{paymentRetryError}</p>
                )}
              </div>
              <button
                type="button"
                disabled={retryingPayment}
                onClick={handleRetryPayment}
                className="btn-primary px-3.5 py-2 text-xs disabled:opacity-55"
              >
                <CreditCard className="h-3.5 w-3.5" />
                {retryingPayment
                  ? 'Verifying...'
                  : order.paymentStatus === 'FAILED'
                    ? 'Retry Payment'
                    : 'Complete Payment'}
              </button>
            </div>
          )}

        {order.paymentStatus === 'PARTIALLY_REFUNDED' && !isTerminalNegative && (
          <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-800">
            A partial refund has been processed for this order.
          </div>
        )}
      </div>

      {/* Live Delivery Map */}
      <DeliveryTrackingMap
        restaurant={order.restaurantId}
        deliveryAddress={order.deliveryAddress}
        riderLocation={riderLocation}
        orderStatus={order.orderStatus}
      />

      {order.deliveryPartnerId && (
        <div className="card-surface flex items-center justify-between p-5">
          <div>
            <p className="text-xs font-bold uppercase text-stone-400">Assigned Delivery Partner</p>
            <p className="font-display text-lg font-bold text-charcoal">
              {order.deliveryPartnerId.name}
            </p>
            <p className="text-xs text-stone-500">
              {order.deliveryPartnerId.deliveryProfile?.vehicleType}{' '}
              {order.deliveryPartnerId.deliveryProfile?.vehicleNumber}
            </p>
          </div>
          <a
            href={`tel:${order.deliveryPartnerId.phone}`}
            className="btn-secondary px-4 py-2 text-xs"
          >
            <Phone className="h-4 w-4 text-primary" />
            Call Rider
          </a>
        </div>
      )}

      {/* Items & Receipt */}
      <div className="card-surface p-6">
        <h3 className="font-display text-lg font-bold text-charcoal">Order Summary</h3>
        <div className="mt-4 divide-y divide-stone-100">
          {order.items.map((item, idx) => (
            <div key={idx} className="flex justify-between py-3 text-sm">
              <div>
                <p className="font-semibold text-charcoal">
                  {item.quantity}x {item.name}
                </p>
                {item.selectedCustomizations?.length > 0 && (
                  <p className="text-xs text-stone-500">
                    {item.selectedCustomizations.map((c) => c.optionName).join(', ')}
                  </p>
                )}
              </div>
              <span className="font-bold">₹{item.lineTotal.toFixed(2)}</span>
            </div>
          ))}
        </div>
        <div className="mt-4 space-y-1.5 border-t border-stone-200 pt-4 text-sm">
          <div className="flex justify-between text-stone-500">
            <span>Subtotal</span>
            <span>₹{order.subtotal.toFixed(2)}</span>
          </div>
          {order.discount > 0 && (
            <div className="flex justify-between text-success">
              <span>Discount</span>
              <span>-₹{order.discount.toFixed(2)}</span>
            </div>
          )}
          <div className="flex justify-between text-stone-500">
            <span>Delivery + Platform Fee + GST</span>
            <span>₹{(order.deliveryFee + order.platformFee + order.tax).toFixed(2)}</span>
          </div>
          <div className="flex justify-between pt-2 text-base font-extrabold text-charcoal">
            <span>Total</span>
            <span>₹{order.total.toFixed(2)}</span>
          </div>
        </div>
      </div>

      {/* Review Box if delivered and not yet reviewed */}
      {order.orderStatus === 'DELIVERED' && !order.isReviewed && (
        <div className="card-surface p-6">
          <h3 className="font-display text-lg font-bold text-charcoal">Rate Your Experience</h3>
          <div className="mt-3 flex gap-2">
            {[1, 2, 3, 4, 5].map((star) => (
              <button
                key={star}
                type="button"
                onClick={() => setRating(star)}
                className={`rounded-lg p-2 ${
                  star <= rating ? 'text-amber-500' : 'text-stone-300'
                }`}
              >
                <Star className="h-6 w-6 fill-current" />
              </button>
            ))}
          </div>
          <textarea
            rows={2}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="Share feedback on food quality and delivery..."
            className="input-field mt-3"
          />
          <button
            type="button"
            disabled={reviewMutation.isPending}
            onClick={() => reviewMutation.mutate()}
            className="btn-primary mt-3"
          >
            Submit Review
          </button>
        </div>
      )}

      {showCancelModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-charcoal/60 p-4">
          <div className="card-surface w-full max-w-md p-6">
            <h3 className="font-display text-lg font-bold text-charcoal">Cancel Order</h3>
            <p className="mt-1 text-xs text-stone-500">
              Please share why you want to cancel this order.
            </p>
            <textarea
              rows={3}
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="Reason for cancellation..."
              className="input-field mt-3"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCancelModal(false)}
                className="btn-secondary"
              >
                Keep Order
              </button>
              <button
                type="button"
                disabled={cancelReason.trim().length < 3 || cancelMutation.isPending}
                onClick={() => cancelMutation.mutate()}
                className="btn-primary bg-danger hover:bg-red-700"
              >
                Confirm Cancel
              </button>
            </div>
          </div>
        </div>
      )}
      <RazorpaySimulatorModal
        isOpen={showSandboxModal}
        order={order}
        user={user}
        isVerifying={retryingPayment}
        onSimulateSuccess={handleSandboxRetrySuccess}
        onSimulateFailure={(msg) => {
          setShowSandboxModal(false);
          setPaymentRetryError(msg);
          toast.error(msg);
        }}
        onDismiss={() => {
          setShowSandboxModal(false);
          setPaymentRetryError('Payment checkout dismissed. You can retry anytime.');
        }}
      />
    </div>
  );
}
