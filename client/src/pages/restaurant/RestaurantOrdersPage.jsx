import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { api, getApiErrorMessage } from '../../services/api';
import { markSocketEventProcessed, useSocket } from '../../hooks/useSocket';
import { StatusBadge } from '../../components/common/StatusBadge';

export function RestaurantOrdersPage() {
  const queryClient = useQueryClient();
  const [statusFilter, setStatusFilter] = useState('');
  const [rejectingId, setRejectingId] = useState(null);
  const [rejectReason, setRejectReason] = useState('');

  const { data: orders = [], isLoading, isError, error, refetch } = useQuery({
    queryKey: ['restaurant-orders', statusFilter],
    queryFn: async () => {
      const qs = statusFilter ? `?status=${statusFilter}` : '';
      const res = await api.get(`/restaurant/orders${qs}`);
      return res.data.data.orders;
    },
    retry: false,
  });

  const socket = useSocket();

  useEffect(() => {
    if (!socket) return;

    const onNewOrder = (payload) => {
      if (
        !markSocketEventProcessed(payload, `rest-new:${payload?.orderId || payload?.orderNumber || ''}`)
      ) {
        return;
      }
      toast.success(`New Order ${payload.orderNumber}!`);
      queryClient.invalidateQueries({ queryKey: ['restaurant-orders'] });
    };

    const onUpdate = (payload) => {
      if (
        payload &&
        !markSocketEventProcessed(
          payload,
          `rest-upd:${payload?.orderId || ''}:${payload?.orderStatus || ''}:${payload?.statusVersion || ''}`
        )
      ) {
        return;
      }
      queryClient.invalidateQueries({ queryKey: ['restaurant-orders'] });
    };

    const onReconnect = () => {
      queryClient.invalidateQueries({ queryKey: ['restaurant-orders'] });
    };

    const statusEvents = [
      'order:status',
      'order:accepted',
      'order:rejected',
      'order:cancelled',
      'delivery:accepted',
      'delivery:pickedup',
      'delivery:outfordelivery',
      'delivery:delivered',
      'delivery:completed',
    ];
    socket.on('order:created', onNewOrder);
    socket.on('order:placed', onNewOrder);
    statusEvents.forEach((ev) => socket.on(ev, onUpdate));
    socket.on('connect', onReconnect);
    socket.io?.on?.('reconnect', onReconnect);

    return () => {
      socket.off('order:created', onNewOrder);
      socket.off('order:placed', onNewOrder);
      statusEvents.forEach((ev) => socket.off(ev, onUpdate));
      socket.off('connect', onReconnect);
      socket.io?.off?.('reconnect', onReconnect);
    };
  }, [queryClient, socket]);

  const acceptMutation = useMutation({
    mutationFn: (id) => api.patch(`/restaurant/orders/${id}/accept`),
    onSuccess: () => {
      toast.success('Order accepted');
      queryClient.invalidateQueries({ queryKey: ['restaurant-orders'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const rejectMutation = useMutation({
    mutationFn: ({ id, reason }) => api.patch(`/restaurant/orders/${id}/reject`, { reason }),
    onSuccess: () => {
      toast.success('Order rejected');
      setRejectingId(null);
      setRejectReason('');
      queryClient.invalidateQueries({ queryKey: ['restaurant-orders'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const statusMutation = useMutation({
    mutationFn: ({ id, status }) => api.patch(`/restaurant/orders/${id}/status`, { status }),
    onSuccess: () => {
      toast.success('Order status updated');
      queryClient.invalidateQueries({ queryKey: ['restaurant-orders'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-xl font-bold text-charcoal">Incoming & Active Orders</h2>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-xl border border-stone-200 bg-white px-3.5 py-2 text-xs font-semibold"
        >
          <option value="">All Orders</option>
          <option value="ORDER_PLACED">New (Order Placed)</option>
          <option value="RESTAURANT_ACCEPTED">Accepted</option>
          <option value="PREPARING">Preparing</option>
          <option value="READY_FOR_PICKUP">Ready for Pickup</option>
          <option value="PICKED_UP">Picked Up</option>
          <option value="OUT_FOR_DELIVERY">Out for Delivery</option>
          <option value="DELIVERED">Delivered</option>
          <option value="DELIVERY_FAILED">Delivery Failed</option>
          <option value="RESTAURANT_REJECTED">Rejected</option>
          <option value="CANCELLED">Cancelled</option>
          <option value="REFUND_PENDING">Refund Pending</option>
          <option value="REFUNDED">Refunded</option>
        </select>
      </div>

      {isLoading ? (
        <div className="h-48 animate-pulse rounded-2xl bg-stone-200" />
      ) : isError ? (
        <div className="card-surface p-8 text-center">
          <p className="font-semibold text-charcoal">
            {getApiErrorMessage(error, 'Unable to load restaurant orders.')}
          </p>
          {error?.response?.status === 404 ? (
            <Link to="/restaurant/profile" className="btn-primary mt-4 inline-flex">
              Set Up Restaurant Profile
            </Link>
          ) : error?.response?.status !== 403 ? (
            <button type="button" onClick={() => refetch()} className="btn-primary mt-4">
              Retry
            </button>
          ) : null}
        </div>
      ) : orders.length === 0 ? (
        <div className="card-surface p-8 text-center text-sm text-stone-500">
          No orders match the selected filter.
        </div>
      ) : (
        <div className="space-y-4">
          {orders.map((order) => (
            <div key={order._id} className="card-surface p-5">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-stone-100 pb-3">
                <div>
                  <span className="font-mono text-xs font-bold text-primary">{order.orderNumber}</span>
                  <h3 className="font-display text-base font-bold text-charcoal">
                    {order.customerId?.name} • {order.customerId?.phone}
                  </h3>
                  <p className="text-xs text-stone-400">
                    {new Date(order.createdAt).toLocaleString()} • {order.paymentMethod} ({order.paymentStatus})
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <StatusBadge status={order.orderStatus} />
                  <span className="font-display text-lg font-extrabold">₹{order.total}</span>
                </div>
              </div>

              <div className="mt-3 space-y-1 text-sm">
                {order.items.map((item, idx) => (
                  <p key={idx} className="text-stone-700">
                    <span className="font-bold">{item.quantity}x</span> {item.name}
                    {item.selectedCustomizations?.length > 0 && (
                      <span className="text-xs text-stone-500">
                        {' '}
                        ({item.selectedCustomizations.map((c) => c.optionName).join(', ')})
                      </span>
                    )}
                  </p>
                ))}
                {order.specialInstructions && (
                  <p className="text-xs italic text-amber-700">Note: {order.specialInstructions}</p>
                )}
              </div>

              <div className="mt-4 flex flex-wrap gap-2">
                {order.orderStatus === 'ORDER_PLACED' && (
                  <>
                    <button
                      type="button"
                      disabled={acceptMutation.isPending}
                      onClick={() => acceptMutation.mutate(order._id)}
                      className="btn-primary px-4 py-2 text-xs disabled:opacity-55"
                    >
                      Accept Order
                    </button>
                    <button
                      type="button"
                      disabled={rejectMutation.isPending}
                      onClick={() => setRejectingId(order._id)}
                      className="btn-secondary border-red-200 text-danger hover:bg-red-50 px-4 py-2 text-xs"
                    >
                      Reject Order
                    </button>
                  </>
                )}
                {order.orderStatus === 'RESTAURANT_ACCEPTED' && (
                  <button
                    type="button"
                    disabled={statusMutation.isPending}
                    onClick={() => statusMutation.mutate({ id: order._id, status: 'PREPARING' })}
                    className="btn-primary px-4 py-2 text-xs disabled:opacity-55"
                  >
                    Start Preparing
                  </button>
                )}
                {order.orderStatus === 'PREPARING' && (
                  <button
                    type="button"
                    disabled={statusMutation.isPending}
                    onClick={() =>
                      statusMutation.mutate({ id: order._id, status: 'READY_FOR_PICKUP' })
                    }
                    className="btn-primary bg-success hover:bg-green-700 px-4 py-2 text-xs disabled:opacity-55"
                  >
                    Mark Ready for Pickup
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {rejectingId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-charcoal/60 p-4">
          <div className="card-surface w-full max-w-md p-6">
            <h3 className="font-display text-lg font-bold text-charcoal">Reject Order</h3>
            <textarea
              rows={3}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Reason for rejecting (e.g. Item out of stock)..."
              className="input-field mt-3"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setRejectingId(null)} className="btn-secondary">
                Cancel
              </button>
              <button
                type="button"
                disabled={rejectReason.trim().length < 3}
                onClick={() => rejectMutation.mutate({ id: rejectingId, reason: rejectReason })}
                className="btn-primary bg-danger hover:bg-red-700"
              >
                Confirm Reject
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
