import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { RotateCw, ArrowRight } from 'lucide-react';
import { api, getApiErrorMessage } from '../../services/api';
import { markSocketEventProcessed, useSocket } from '../../hooks/useSocket';
import { StatusBadge } from '../../components/common/StatusBadge';
import { useCartStore } from '../../store/cartStore';

export function OrdersPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const fetchCart = useCartStore((s) => s.fetchCart);
  const [page, setPage] = useState(1);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['my-orders', page],
    queryFn: async () => {
      const res = await api.get(`/orders?page=${page}&limit=10`);
      return res.data;
    },
  });

  const orders = data?.data?.orders || [];
  const meta = data?.meta || { page: 1, totalPages: 1 };

  const socket = useSocket();

  useEffect(() => {
    if (!socket) return;

    const refreshList = (payload) => {
      if (
        payload &&
        !markSocketEventProcessed(
          payload,
          `orders:${payload?.orderId || ''}:${payload?.orderStatus || ''}:${payload?.statusVersion || ''}`
        )
      ) {
        return;
      }
      queryClient.invalidateQueries({ queryKey: ['my-orders'] });
    };

    const handleReconnect = () => queryClient.invalidateQueries({ queryKey: ['my-orders'] });
    const events = [
      'order:created',
      'order:accepted',
      'order:rejected',
      'order:status',
      'order:cancelled',
      'delivery:completed',
    ];
    events.forEach((ev) => socket.on(ev, refreshList));
    socket.on('connect', handleReconnect);
    socket.io?.on?.('reconnect', handleReconnect);

    return () => {
      events.forEach((ev) => socket.off(ev, refreshList));
      socket.off('connect', handleReconnect);
      socket.io?.off?.('reconnect', handleReconnect);
    };
  }, [queryClient, socket]);

  const reorderMutation = useMutation({
    mutationFn: (id) => api.post(`/orders/${id}/reorder`),
    onSuccess: async () => {
      await fetchCart();
      toast.success('Items added to cart!');
      navigate('/cart');
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  if (isLoading) return <div className="h-48 animate-pulse rounded-2xl bg-stone-200" />;
  if (isError) {
    return (
      <div className="card-surface p-8 text-center">
        <p className="font-semibold text-charcoal">Unable to load your orders.</p>
        <button type="button" onClick={() => refetch()} className="btn-primary mt-4">
          Retry
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <h2 className="font-display text-xl font-bold text-charcoal">My Orders</h2>
      {orders.length === 0 ? (
        <div className="card-surface p-8 text-center text-sm text-stone-500">
          No orders yet.{' '}
          <Link to="/restaurants" className="font-semibold text-primary underline">
            Order your first meal!
          </Link>
        </div>
      ) : (
        orders.map((order) => (
          <div key={order._id} className="card-surface p-5">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-stone-100 pb-3">
              <div>
                <p className="font-mono text-xs font-bold text-primary">{order.orderNumber}</p>
                <h3 className="font-display text-lg font-bold text-charcoal">
                  {order.restaurantId?.restaurantName}
                </h3>
                <p className="text-xs text-stone-400">
                  {new Date(order.createdAt).toLocaleString()}
                </p>
              </div>
              <div className="flex flex-col items-end gap-1.5">
                <StatusBadge status={order.orderStatus} />
                <span className="text-sm font-extrabold text-charcoal">₹{order.total}</span>
              </div>
            </div>

            <p className="mt-3 text-xs text-stone-600">
              {order.items.map((i) => `${i.quantity}x ${i.name}`).join(', ')}
            </p>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => reorderMutation.mutate(order._id)}
                className="btn-secondary px-3.5 py-1.5 text-xs"
              >
                <RotateCw className="h-3.5 w-3.5" />
                Reorder
              </button>
              <Link
                to={`/account/orders/${order._id}`}
                className="inline-flex items-center gap-1 text-xs font-bold text-primary hover:underline"
              >
                Track & Details
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          </div>
        ))
      )}

      {meta.totalPages > 1 && (
        <div className="flex items-center justify-center gap-3 pt-2">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => p - 1)}
            className="btn-secondary px-4 py-1.5 text-xs"
          >
            Previous
          </button>
          <span className="text-xs font-semibold text-stone-600">
            Page {meta.page} of {meta.totalPages}
          </span>
          <button
            type="button"
            disabled={page >= meta.totalPages}
            onClick={() => setPage((p) => p + 1)}
            className="btn-secondary px-4 py-1.5 text-xs"
          >
            Next
          </button>
        </div>
      )}
    </div>
  );
}
