import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { api, getApiErrorMessage } from '../../services/api';
import { markSocketEventProcessed, useSocket } from '../../hooks/useSocket';
import { StatusBadge } from '../../components/common/StatusBadge';

export function AdminUsersPage() {
  const queryClient = useQueryClient();
  const [role, setRole] = useState('');
  const [q, setQ] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['admin-users', role, q],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (role) params.set('role', role);
      if (q) params.set('q', q);
      const res = await api.get(`/admin/users?${params.toString()}`);
      return res.data.data.users;
    },
  });

  const statusMutation = useMutation({
    mutationFn: ({ id, accountStatus }) => api.patch(`/admin/users/${id}/status`, { accountStatus }),
    onSuccess: () => {
      toast.success('User status updated');
      queryClient.invalidateQueries({ queryKey: ['admin-users'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-xl font-bold text-charcoal">User Management</h2>
        <div className="flex gap-2">
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search name or email..."
            className="input-field w-56 py-2 text-xs"
          />
          <select
            value={role}
            onChange={(e) => setRole(e.target.value)}
            className="rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs font-semibold"
          >
            <option value="">All Roles</option>
            <option value="CUSTOMER">Customers</option>
            <option value="RESTAURANT">Restaurants</option>
            <option value="DELIVERY">Delivery Partners</option>
            <option value="ADMIN">Admins</option>
          </select>
        </div>
      </div>

      <div className="card-surface overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-stone-200 bg-canvas text-xs font-bold uppercase text-stone-500">
            <tr>
              <th className="px-4 py-3">User</th>
              <th className="px-4 py-3">Role</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {isLoading ? (
              <tr><td colSpan={4} className="p-6 text-center text-stone-400">Loading...</td></tr>
            ) : (
              (data || []).map((u) => (
                <tr key={u._id}>
                  <td className="px-4 py-3">
                    <p className="font-semibold text-charcoal">{u.name}</p>
                    <p className="text-xs text-stone-400">{u.email} • {u.phone}</p>
                  </td>
                  <td className="px-4 py-3 text-xs font-bold">{u.role}</td>
                  <td className="px-4 py-3"><StatusBadge status={u.accountStatus} /></td>
                  <td className="px-4 py-3 text-right">
                    {u.role !== 'ADMIN' && (
                      <button
                        type="button"
                        onClick={() =>
                          statusMutation.mutate({
                            id: u._id,
                            accountStatus: u.accountStatus === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE',
                          })
                        }
                        className="btn-secondary px-3 py-1.5 text-xs"
                      >
                        {u.accountStatus === 'ACTIVE' ? 'Suspend' : 'Activate'}
                      </button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function AdminRestaurantsPage() {
  const queryClient = useQueryClient();
  const [statusFilter, setStatusFilter] = useState('');

  const { data: restaurants = [] } = useQuery({
    queryKey: ['admin-restaurants', statusFilter],
    queryFn: async () => {
      const qs = statusFilter ? `?status=${statusFilter}` : '';
      const res = await api.get(`/admin/restaurants${qs}`);
      return res.data.data.restaurants;
    },
  });

  const approveMutation = useMutation({
    mutationFn: ({ id, status }) => api.patch(`/admin/restaurants/${id}/approve`, { status }),
    onSuccess: () => {
      toast.success('Restaurant approval updated');
      queryClient.invalidateQueries({ queryKey: ['admin-restaurants'] });
    },
  });

  const suspendMutation = useMutation({
    mutationFn: (id) => api.patch(`/admin/restaurants/${id}/suspend`),
    onSuccess: () => {
      toast.success('Restaurant suspended');
      queryClient.invalidateQueries({ queryKey: ['admin-restaurants'] });
    },
  });

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="font-display text-xl font-bold text-charcoal">Restaurant Management</h2>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs font-semibold"
        >
          <option value="">All Statuses</option>
          <option value="PENDING_APPROVAL">Pending Approval</option>
          <option value="APPROVED">Approved</option>
          <option value="SUSPENDED">Suspended</option>
        </select>
      </div>

      <div className="card-surface overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-stone-200 bg-canvas text-xs font-bold uppercase text-stone-500">
            <tr>
              <th className="px-4 py-3">Restaurant</th>
              <th className="px-4 py-3">Owner</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {restaurants.map((r) => (
              <tr key={r._id}>
                <td className="px-4 py-3">
                  <p className="font-bold text-charcoal">{r.restaurantName}</p>
                  <p className="text-xs text-stone-400">{r.address?.city} • {(r.cuisineTypes || []).join(', ')}</p>
                </td>
                <td className="px-4 py-3 text-xs">
                  <p className="font-semibold">{r.ownerId?.name}</p>
                  <p className="text-stone-400">{r.ownerId?.email}</p>
                </td>
                <td className="px-4 py-3"><StatusBadge status={r.approvalStatus} /></td>
                <td className="px-4 py-3 text-right space-x-2">
                  {r.approvalStatus !== 'APPROVED' && (
                    <button
                      type="button"
                      onClick={() => approveMutation.mutate({ id: r._id, status: 'APPROVED' })}
                      className="btn-primary px-3 py-1.5 text-xs"
                    >
                      Approve
                    </button>
                  )}
                  {r.approvalStatus === 'PENDING_APPROVAL' && (
                    <button
                      type="button"
                      onClick={() => approveMutation.mutate({ id: r._id, status: 'REJECTED' })}
                      className="btn-secondary px-3 py-1.5 text-xs text-danger"
                    >
                      Reject
                    </button>
                  )}
                  {r.approvalStatus === 'APPROVED' && (
                    <button
                      type="button"
                      onClick={() => suspendMutation.mutate(r._id)}
                      className="btn-secondary px-3 py-1.5 text-xs text-danger"
                    >
                      Suspend
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function AdminDeliveryPartnersPage() {
  const queryClient = useQueryClient();
  const { data: partners = [] } = useQuery({
    queryKey: ['admin-delivery-partners'],
    queryFn: async () => {
      const res = await api.get('/admin/delivery-partners');
      return res.data.data.partners;
    },
  });

  const statusMutation = useMutation({
    mutationFn: ({ id, status }) => api.patch(`/admin/delivery-partners/${id}/status`, { status }),
    onSuccess: () => {
      toast.success('Delivery partner updated');
      queryClient.invalidateQueries({ queryKey: ['admin-delivery-partners'] });
    },
  });

  return (
    <div className="space-y-4">
      <h2 className="font-display text-xl font-bold text-charcoal">Delivery Partner Approvals</h2>
      <div className="card-surface overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-stone-200 bg-canvas text-xs font-bold uppercase text-stone-500">
            <tr>
              <th className="px-4 py-3">Partner</th>
              <th className="px-4 py-3">Vehicle</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {partners.map((p) => (
              <tr key={p._id}>
                <td className="px-4 py-3">
                  <p className="font-bold text-charcoal">{p.name}</p>
                  <p className="text-xs text-stone-400">{p.email} • {p.phone}</p>
                </td>
                <td className="px-4 py-3 text-xs">
                  {p.deliveryProfile?.vehicleType} {p.deliveryProfile?.vehicleNumber}
                </td>
                <td className="px-4 py-3">
                  <StatusBadge status={p.deliveryProfile?.approvalStatus} />
                </td>
                <td className="px-4 py-3 text-right space-x-2">
                  {p.deliveryProfile?.approvalStatus !== 'APPROVED' && (
                    <button
                      type="button"
                      onClick={() => statusMutation.mutate({ id: p._id, status: 'APPROVED' })}
                      className="btn-primary px-3 py-1.5 text-xs"
                    >
                      Approve
                    </button>
                  )}
                  {p.deliveryProfile?.approvalStatus === 'APPROVED' && (
                    <button
                      type="button"
                      onClick={() => statusMutation.mutate({ id: p._id, status: 'SUSPENDED' })}
                      className="btn-secondary px-3 py-1.5 text-xs text-danger"
                    >
                      Suspend
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function AdminOrdersPage() {
  const queryClient = useQueryClient();
  const { data: orders = [] } = useQuery({
    queryKey: ['admin-orders'],
    queryFn: async () => (await api.get('/admin/orders')).data.data.orders,
  });

  const socket = useSocket();

  useEffect(() => {
    if (!socket) return;
    const refresh = (payload) => {
      if (
        payload &&
        !markSocketEventProcessed(
          payload,
          `admin-orders:${payload?.orderId || ''}:${payload?.orderStatus || ''}:${payload?.statusVersion || ''}`
        )
      ) {
        return;
      }
      queryClient.invalidateQueries({ queryKey: ['admin-orders'] });
    };
    const onReconnect = () => queryClient.invalidateQueries({ queryKey: ['admin-orders'] });
    const events = ['order:created', 'order:status', 'order:cancelled', 'delivery:completed'];
    events.forEach((ev) => socket.on(ev, refresh));
    socket.on('connect', onReconnect);
    socket.io?.on?.('reconnect', onReconnect);
    return () => {
      events.forEach((ev) => socket.off(ev, refresh));
      socket.off('connect', onReconnect);
      socket.io?.off?.('reconnect', onReconnect);
    };
  }, [queryClient, socket]);

  return (
    <div className="space-y-4">
      <h2 className="font-display text-xl font-bold text-charcoal">Order Monitoring</h2>
      <div className="card-surface overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-stone-200 bg-canvas text-xs font-bold uppercase text-stone-500">
            <tr>
              <th className="px-4 py-3">Order</th>
              <th className="px-4 py-3">Customer</th>
              <th className="px-4 py-3">Restaurant</th>
              <th className="px-4 py-3">Total</th>
              <th className="px-4 py-3">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {orders.map((o) => (
              <tr key={o._id}>
                <td className="px-4 py-3 font-mono text-xs font-bold text-primary">{o.orderNumber}</td>
                <td className="px-4 py-3 text-xs">{o.customerId?.name}</td>
                <td className="px-4 py-3 text-xs font-semibold">{o.restaurantId?.restaurantName}</td>
                <td className="px-4 py-3 font-bold">₹{o.total}</td>
                <td className="px-4 py-3"><StatusBadge status={o.orderStatus} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function AdminPaymentsPage() {
  const { data: payments = [] } = useQuery({
    queryKey: ['admin-payments'],
    queryFn: async () => (await api.get('/admin/payments')).data.data.payments,
  });

  return (
    <div className="space-y-4">
      <h2 className="font-display text-xl font-bold text-charcoal">Payment Monitoring</h2>
      <div className="card-surface overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-stone-200 bg-canvas text-xs font-bold uppercase text-stone-500">
            <tr>
              <th className="px-4 py-3">Order</th>
              <th className="px-4 py-3">Provider</th>
              <th className="px-4 py-3">Amount</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Reference</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {payments.map((p) => (
              <tr key={p._id}>
                <td className="px-4 py-3 font-mono text-xs">{p.orderId?.orderNumber}</td>
                <td className="px-4 py-3 text-xs font-bold">{p.provider}</td>
                <td className="px-4 py-3 font-bold">₹{p.amount}</td>
                <td className="px-4 py-3"><StatusBadge status={p.paymentStatus} /></td>
                <td className="px-4 py-3 font-mono text-xs text-stone-400">{p.providerPaymentId || p.transactionReference || '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function AdminRefundsPage() {
  const queryClient = useQueryClient();
  const [partialAmounts, setPartialAmounts] = useState({});
  const { data: refunds = [] } = useQuery({
    queryKey: ['admin-refunds'],
    queryFn: async () => (await api.get('/admin/refunds')).data.data.refunds,
  });

  const socket = useSocket();

  useEffect(() => {
    if (!socket) return;
    const refresh = (payload) => {
      if (
        payload &&
        !markSocketEventProcessed(
          payload,
          `admin-refunds:${payload?.orderId || ''}:${payload?.orderStatus || ''}:${payload?.statusVersion || ''}`
        )
      ) {
        return;
      }
      queryClient.invalidateQueries({ queryKey: ['admin-refunds'] });
    };
    const onReconnect = () => queryClient.invalidateQueries({ queryKey: ['admin-refunds'] });
    const events = ['order:status', 'order:cancelled', 'order:rejected'];
    events.forEach((ev) => socket.on(ev, refresh));
    socket.on('connect', onReconnect);
    socket.io?.on?.('reconnect', onReconnect);
    return () => {
      events.forEach((ev) => socket.off(ev, refresh));
      socket.off('connect', onReconnect);
      socket.io?.off?.('reconnect', onReconnect);
    };
  }, [queryClient, socket]);

  const refundMutation = useMutation({
    mutationFn: ({ refundId, action, amount }) =>
      api.post('/payments/refund', {
        refundId,
        action,
        ...(amount ? { amount: Number(amount) } : {}),
      }),
    onSuccess: () => {
      toast.success('Refund updated');
      queryClient.invalidateQueries({ queryKey: ['admin-refunds'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  return (
    <div className="space-y-4">
      <h2 className="font-display text-xl font-bold text-charcoal">Refund Management</h2>
      <div className="card-surface overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-stone-200 bg-canvas text-xs font-bold uppercase text-stone-500">
            <tr>
              <th className="px-4 py-3">Order</th>
              <th className="px-4 py-3">Customer</th>
              <th className="px-4 py-3">Amount</th>
              <th className="px-4 py-3">Reason</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {refunds.map((r) => (
              <tr key={r._id}>
                <td className="px-4 py-3 font-mono text-xs">{r.orderId?.orderNumber}</td>
                <td className="px-4 py-3 text-xs">{r.customerId?.name}</td>
                <td className="px-4 py-3 font-bold">₹{r.amount}</td>
                <td className="px-4 py-3 text-xs text-stone-500">{r.reason}</td>
                <td className="px-4 py-3"><StatusBadge status={r.status} /></td>
                <td className="px-4 py-3 text-right space-x-2">
                  {r.status === 'PENDING' && (
                    <div className="inline-flex flex-wrap items-center justify-end gap-2">
                      <input
                        type="number"
                        min={1}
                        max={r.amount}
                        placeholder={`₹${r.amount}`}
                        value={partialAmounts[r._id] ?? ''}
                        onChange={(e) =>
                          setPartialAmounts((prev) => ({ ...prev, [r._id]: e.target.value }))
                        }
                        className="w-24 rounded-lg border border-stone-200 px-2 py-1 text-xs"
                        aria-label={`Refund amount for ${r.orderId?.orderNumber || r._id}`}
                      />
                      <button
                        type="button"
                        disabled={refundMutation.isPending}
                        onClick={() =>
                          refundMutation.mutate({
                            refundId: r._id,
                            action: 'APPROVE_PROCESS',
                            amount: partialAmounts[r._id] || undefined,
                          })
                        }
                        className="btn-primary px-3 py-1 text-xs disabled:opacity-55"
                      >
                        Process Refund
                      </button>
                      <button
                        type="button"
                        disabled={refundMutation.isPending}
                        onClick={() => refundMutation.mutate({ refundId: r._id, action: 'REJECT' })}
                        className="btn-secondary px-3 py-1 text-xs text-danger disabled:opacity-55"
                      >
                        Reject
                      </button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
