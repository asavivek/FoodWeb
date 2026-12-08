import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import {
  MapPin,
  Navigation,
  Phone,
  Wallet,
  Power,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
  Plus,
  X,
} from 'lucide-react';
import { api, getApiErrorMessage } from '../../services/api';
import { useAuthStore } from '../../store/authStore';
import { markSocketEventProcessed, useSocket } from '../../hooks/useSocket';
import { StatusBadge } from '../../components/common/StatusBadge';
import { ImageUploader } from '../../components/common/ImageUploader';

function ApprovalRestrictionNotice({ profile }) {
  const status = profile?.approvalStatus || 'PENDING_APPROVAL';
  const isBlocked = ['SUSPENDED', 'REJECTED'].includes(status);

  return (
    <div
      className={`rounded-2xl border p-4 text-sm ${
        isBlocked
          ? 'border-red-200 bg-red-50 text-danger'
          : 'border-amber-200 bg-amber-50 text-amber-900'
      }`}
    >
      Your delivery partner account is currently <StatusBadge status={status} />.{' '}
      {isBlocked
        ? profile?.rejectionReason ||
          'Assignment access is suspended. Contact support for assistance.'
        : 'You can go online and claim deliveries once an administrator approves your documents.'}
    </div>
  );
}

export function DeliveryDashboardPage() {
  const { user, refreshMe } = useAuthStore();
  const queryClient = useQueryClient();

  const toggleMutation = useMutation({
    mutationFn: (isOnline) => api.patch('/delivery/availability', { isOnline }),
    onSuccess: async (res) => {
      toast.success(res.data.message);
      await refreshMe();
      queryClient.invalidateQueries({ queryKey: ['delivery-assignments'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const approved = user?.deliveryProfile?.approvalStatus === 'APPROVED';

  const { data, isError, refetch } = useQuery({
    queryKey: ['delivery-assignments'],
    enabled: approved,
    queryFn: async () => {
      const res = await api.get('/delivery/assignments');
      return res.data.data;
    },
    retry: false,
  });

  const isOnline = Boolean(user?.deliveryProfile?.isOnline);

  return (
    <div className="space-y-6">
      {!approved && <ApprovalRestrictionNotice profile={user?.deliveryProfile} />}

      <div className="card-surface flex flex-col justify-between gap-4 p-6 sm:flex-row sm:items-center">
        <div>
          <h2 className="font-display text-xl font-bold text-charcoal">
            Hello, {user?.name?.split(' ')[0] || 'Partner'}
          </h2>
          <p className="text-sm text-stone-500">
            Status: <span className="font-bold">{isOnline ? 'Online & Ready' : 'Offline'}</span>
          </p>
        </div>
        <button
          type="button"
          disabled={!approved || toggleMutation.isPending}
          onClick={() => toggleMutation.mutate(!isOnline)}
          className={`inline-flex items-center justify-center gap-2 rounded-2xl px-5 py-3 text-sm font-bold text-white shadow transition-colors ${
            isOnline ? 'bg-success hover:bg-green-700' : 'bg-charcoal hover:bg-stone-800'
          } disabled:opacity-50`}
        >
          <Power className="h-4 w-4" />
          {isOnline ? 'Go Offline' : 'Go Online'}
        </button>
      </div>

      {isError && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-danger">
          Could not refresh live assignments.{' '}
          <button type="button" onClick={() => refetch()} className="font-bold underline">
            Retry
          </button>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-3">
        <Link to="/delivery/active-order" className="card-surface p-5 hover:border-primary/40">
          <p className="text-xs font-bold uppercase text-stone-400">Active Delivery</p>
          <p className="mt-2 font-display text-2xl font-extrabold text-charcoal">
            {data?.activeAssignment ? '1 Active' : 'None'}
          </p>
        </Link>
        <Link to="/delivery/assignments" className="card-surface p-5 hover:border-primary/40">
          <p className="text-xs font-bold uppercase text-stone-400">Open Requests</p>
          <p className="mt-2 font-display text-2xl font-extrabold text-primary">
            {data?.openAssignments?.length || 0}
          </p>
        </Link>
        <Link to="/delivery/history" className="card-surface p-5 hover:border-primary/40">
          <p className="text-xs font-bold uppercase text-stone-400">Total Deliveries</p>
          <p className="mt-2 font-display text-2xl font-extrabold text-charcoal">
            {user?.deliveryProfile?.totalDeliveries || 0}
          </p>
        </Link>
      </div>
    </div>
  );
}

export function DeliveryAssignmentsPage() {
  const { user, refreshMe } = useAuthStore();
  const queryClient = useQueryClient();
  const approved = user?.deliveryProfile?.approvalStatus === 'APPROVED';
  const isOnline = Boolean(user?.deliveryProfile?.isOnline);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['delivery-assignments'],
    enabled: approved,
    queryFn: async () => {
      const res = await api.get('/delivery/assignments');
      return res.data.data;
    },
    retry: false,
  });

  const socket = useSocket();

  useEffect(() => {
    if (!socket || !approved) return;
    const onAssigned = (payload) => {
      if (
        !markSocketEventProcessed(
          payload,
          `delivery-offer:${payload?.assignmentId || payload?.orderId || ''}`
        )
      ) {
        return;
      }
      toast('New delivery assignment available!', { icon: '🛵' });
      queryClient.invalidateQueries({ queryKey: ['delivery-assignments'] });
    };
    const onStatusChange = (payload) => {
      if (
        payload &&
        !markSocketEventProcessed(
          payload,
          `delivery-queue:${payload?.orderId || ''}:${payload?.orderStatus || ''}:${payload?.statusVersion || ''}`
        )
      ) {
        return;
      }
      queryClient.invalidateQueries({ queryKey: ['delivery-assignments'] });
    };
    const onReconnect = () => queryClient.invalidateQueries({ queryKey: ['delivery-assignments'] });

    socket.on('delivery:assigned', onAssigned);
    socket.on('order:cancelled', onStatusChange);
    socket.on('order:status', onStatusChange);
    socket.on('connect', onReconnect);
    socket.io?.on?.('reconnect', onReconnect);
    return () => {
      socket.off('delivery:assigned', onAssigned);
      socket.off('order:cancelled', onStatusChange);
      socket.off('order:status', onStatusChange);
      socket.off('connect', onReconnect);
      socket.io?.off?.('reconnect', onReconnect);
    };
  }, [queryClient, approved, socket]);

  const goOnlineMutation = useMutation({
    mutationFn: () => api.patch('/delivery/availability', { isOnline: true }),
    onSuccess: async () => {
      await refreshMe();
      toast.success('You are now Online!');
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const acceptMutation = useMutation({
    mutationFn: (id) => api.post(`/delivery/assignments/${id}/accept`),
    onSuccess: () => {
      toast.success('Assignment accepted!');
      queryClient.invalidateQueries({ queryKey: ['delivery-assignments'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const declineMutation = useMutation({
    mutationFn: (id) => api.post(`/delivery/assignments/${id}/decline`),
    onSuccess: () => {
      toast.success('Assignment declined');
      queryClient.invalidateQueries({ queryKey: ['delivery-assignments'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  if (!approved) {
    return <ApprovalRestrictionNotice profile={user?.deliveryProfile} />;
  }

  if (isLoading) return <div className="h-48 animate-pulse rounded-2xl bg-stone-200" />;
  if (isError) {
    return (
      <div className="card-surface p-8 text-center">
        <p className="font-semibold text-charcoal">Unable to load assignments.</p>
        <button type="button" onClick={() => refetch()} className="btn-primary mt-4">
          Retry
        </button>
      </div>
    );
  }

  const openAssignments = data?.openAssignments || [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-xl font-bold text-charcoal">Available Assignments</h2>
        {!isOnline && (
          <button
            type="button"
            disabled={goOnlineMutation.isPending}
            onClick={() => goOnlineMutation.mutate()}
            className="btn-secondary px-3.5 py-1.5 text-xs"
          >
            Go Online for Live Alerts
          </button>
        )}
      </div>

      {data?.activeAssignment && (
        <div className="rounded-xl border border-primary/30 bg-cream px-4 py-3 text-xs font-medium text-charcoal">
          You currently have an active delivery. Complete it in{' '}
          <Link to="/delivery/active-order" className="font-bold text-primary underline">
            Active Delivery
          </Link>{' '}
          before claiming another.
        </div>
      )}

      {openAssignments.length === 0 ? (
        <div className="card-surface p-8 text-center text-sm text-stone-500">
          No open delivery requests right now. Stay online to receive instant alerts.
        </div>
      ) : (
        openAssignments.map((a) => (
          <div key={a._id} className="card-surface p-5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-mono text-xs font-bold text-primary">
                  {a.orderId?.orderNumber}
                </p>
                <h3 className="font-display text-lg font-bold text-charcoal">
                  Pickup: {a.orderId?.restaurantId?.restaurantName}
                </h3>
                <p className="text-xs text-stone-500">
                  {a.orderId?.restaurantId?.address?.addressLine},{' '}
                  {a.orderId?.restaurantId?.address?.city}
                </p>
                <p className="mt-2 text-xs font-semibold text-stone-700">
                  Dropoff Area: {a.orderId?.deliveryAddress?.city}
                  {a.orderId?.deliveryAddress?.postalCode
                    ? ` (${a.orderId.deliveryAddress.postalCode})`
                    : ''}
                </p>
              </div>
              <span className="shrink-0 rounded-xl bg-green-50 px-3 py-1.5 text-sm font-extrabold text-success">
                +₹{a.deliveryEarning}
              </span>
            </div>
            <div className="mt-4 flex flex-col gap-2.5 sm:flex-row">
              <button
                type="button"
                disabled={acceptMutation.isPending || Boolean(data?.activeAssignment)}
                onClick={() => acceptMutation.mutate(a._id)}
                className="btn-primary flex-1 disabled:opacity-55"
              >
                Accept Delivery
              </button>
              <button
                type="button"
                disabled={declineMutation.isPending}
                onClick={() => declineMutation.mutate(a._id)}
                className="btn-secondary sm:w-auto"
              >
                Decline
              </button>
            </div>
          </div>
        ))
      )}
    </div>
  );
}

export function DeliveryActiveOrderPage() {
  const { user } = useAuthStore();
  const queryClient = useQueryClient();
  const [sharingGps, setSharingGps] = useState(false);
  const [showIssueModal, setShowIssueModal] = useState(false);
  const [issueReason, setIssueReason] = useState('');

  const approved = user?.deliveryProfile?.approvalStatus === 'APPROVED';

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['delivery-assignments'],
    enabled: approved,
    queryFn: async () => {
      const res = await api.get('/delivery/assignments');
      return res.data.data;
    },
    retry: false,
  });

  const activeOrderId = data?.activeAssignment?.orderId?._id || null;

  const socket = useSocket();

  useEffect(() => {
    if (!socket || !approved) return;

    const joinActive = () => {
      if (activeOrderId) {
        socket.emit('order:join', activeOrderId);
      }
    };
    joinActive();

    const refresh = (payload) => {
      if (
        payload &&
        !markSocketEventProcessed(
          payload,
          `delivery-active:${payload?.orderId || ''}:${payload?.orderStatus || ''}:${payload?.statusVersion || ''}`
        )
      ) {
        return;
      }
      queryClient.invalidateQueries({ queryKey: ['delivery-assignments'] });
    };
    const onReconnect = () => {
      joinActive();
      queryClient.invalidateQueries({ queryKey: ['delivery-assignments'] });
    };

    const events = ['order:cancelled', 'order:status', 'delivery:completed'];
    events.forEach((ev) => socket.on(ev, refresh));
    socket.on('connect', onReconnect);
    socket.io?.on?.('reconnect', onReconnect);
    return () => {
      if (activeOrderId) socket.emit('order:leave', activeOrderId);
      events.forEach((ev) => socket.off(ev, refresh));
      socket.off('connect', onReconnect);
      socket.io?.off?.('reconnect', onReconnect);
    };
  }, [queryClient, approved, activeOrderId, socket]);

  const statusMutation = useMutation({
    mutationFn: ({ orderId, status }) =>
      api.patch(`/delivery/orders/${orderId}/status`, { status }),
    onSuccess: (res) => {
      toast.success(res.data.message);
      queryClient.invalidateQueries({ queryKey: ['delivery-assignments'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const releaseMutation = useMutation({
    mutationFn: (assignmentId) => api.post(`/delivery/assignments/${assignmentId}/release`),
    onSuccess: (res) => {
      toast.success(res.data.message);
      queryClient.invalidateQueries({ queryKey: ['delivery-assignments'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const issueMutation = useMutation({
    mutationFn: ({ orderId, reason }) => api.post(`/delivery/orders/${orderId}/issue`, { reason }),
    onSuccess: (res) => {
      toast.success(res.data.message);
      setShowIssueModal(false);
      setIssueReason('');
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const failMutation = useMutation({
    mutationFn: ({ orderId, reason }) => api.post(`/delivery/orders/${orderId}/fail`, { reason }),
    onSuccess: (res) => {
      toast.success(res.data.message);
      setShowIssueModal(false);
      setIssueReason('');
      queryClient.invalidateQueries({ queryKey: ['delivery-assignments'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const shareCurrentLocation = () => {
    if (!navigator.geolocation) {
      toast.error('Geolocation is not supported by your browser.');
      return;
    }
    setSharingGps(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          await api.patch('/delivery/location', {
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
          });
          toast.success('Live GPS location shared with customer!');
        } catch (err) {
          toast.error(getApiErrorMessage(err));
        } finally {
          setSharingGps(false);
        }
      },
      () => {
        toast.error('Location permission denied.');
        setSharingGps(false);
      }
    );
  };

  if (!approved) {
    return <ApprovalRestrictionNotice profile={user?.deliveryProfile} />;
  }

  if (isLoading) return <div className="h-48 animate-pulse rounded-2xl bg-stone-200" />;
  if (isError) {
    return (
      <div className="card-surface p-8 text-center">
        <p className="font-semibold text-charcoal">Unable to load active delivery.</p>
        <button type="button" onClick={() => refetch()} className="btn-primary mt-4">
          Retry
        </button>
      </div>
    );
  }

  const active = data?.activeAssignment;
  const order = active?.orderId;

  if (!active || !order) {
    return (
      <div className="card-surface p-8 text-center text-sm text-stone-500">
        You have no active delivery order right now. Check the{' '}
        <Link to="/delivery/assignments" className="font-bold text-primary underline">
          Tasks
        </Link>{' '}
        tab to accept one.
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="card-surface p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-mono text-xs font-bold text-primary">{order.orderNumber}</p>
            <h2 className="font-display text-xl font-bold text-charcoal">Active Delivery</h2>
          </div>
          <StatusBadge status={order.orderStatus} />
        </div>

        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          <div className="rounded-xl border border-stone-200 bg-canvas p-4">
            <p className="flex items-center gap-1.5 text-xs font-bold uppercase text-primary">
              <MapPin className="h-3.5 w-3.5" /> Pickup Restaurant
            </p>
            <p className="mt-1 font-bold text-charcoal">{order.restaurantId?.restaurantName}</p>
            <p className="text-xs text-stone-600">{order.restaurantId?.address?.addressLine}</p>
            {order.restaurantId?.phone && (
              <a
                href={`tel:${order.restaurantId.phone}`}
                className="mt-2 inline-flex items-center gap-1 text-xs font-bold text-primary"
              >
                <Phone className="h-3.5 w-3.5" /> {order.restaurantId.phone}
              </a>
            )}
          </div>
          <div className="rounded-xl border border-stone-200 bg-canvas p-4">
            <p className="flex items-center gap-1.5 text-xs font-bold uppercase text-success">
              <MapPin className="h-3.5 w-3.5" /> Customer Dropoff
            </p>
            <p className="mt-1 font-bold text-charcoal">{order.deliveryAddress?.recipientName}</p>
            <p className="text-xs text-stone-600">
              {order.deliveryAddress?.addressLine}, {order.deliveryAddress?.city}
            </p>
            <a
              href={`tel:${order.deliveryAddress?.phone}`}
              className="mt-2 inline-flex items-center gap-1 text-xs font-bold text-primary"
            >
              <Phone className="h-3.5 w-3.5" /> {order.deliveryAddress?.phone}
            </a>
          </div>
        </div>

        <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
          {order.orderStatus === 'READY_FOR_PICKUP' && (
            <>
              <button
                type="button"
                disabled={statusMutation.isPending}
                onClick={() => statusMutation.mutate({ orderId: order._id, status: 'PICKED_UP' })}
                className="btn-primary flex-1 py-3 disabled:opacity-55"
              >
                Mark Order Picked Up
              </button>
              <button
                type="button"
                disabled={releaseMutation.isPending}
                onClick={() => releaseMutation.mutate(active._id)}
                className="btn-secondary py-3"
              >
                <RotateCcw className="h-4 w-4 text-stone-600" />
                Release Task
              </button>
            </>
          )}
          {order.orderStatus === 'PICKED_UP' && (
            <button
              type="button"
              disabled={statusMutation.isPending}
              onClick={() =>
                statusMutation.mutate({ orderId: order._id, status: 'OUT_FOR_DELIVERY' })
              }
              className="btn-primary flex-1 py-3 disabled:opacity-55"
            >
              Start Out for Delivery
            </button>
          )}
          {order.orderStatus === 'OUT_FOR_DELIVERY' && (
            <button
              type="button"
              disabled={statusMutation.isPending}
              onClick={() => statusMutation.mutate({ orderId: order._id, status: 'DELIVERED' })}
              className="btn-primary flex-1 bg-success hover:bg-green-700 py-3 disabled:opacity-55"
            >
              <CheckCircle2 className="h-4 w-4" />
              Confirm Delivered {order.paymentMethod === 'COD' ? `(Collect ₹${order.total})` : ''}
            </button>
          )}

          {['PICKED_UP', 'OUT_FOR_DELIVERY'].includes(order.orderStatus) && (
            <>
              <button
                type="button"
                disabled={sharingGps}
                onClick={shareCurrentLocation}
                className="btn-secondary"
              >
                <Navigation className="h-4 w-4 text-primary" />
                {sharingGps ? 'Updating GPS...' : 'Ping Live GPS'}
              </button>
              <button
                type="button"
                onClick={() => setShowIssueModal(true)}
                className="btn-secondary border-amber-200 text-amber-800 hover:bg-amber-50"
              >
                <AlertTriangle className="h-4 w-4" />
                Report Issue
              </button>
            </>
          )}
        </div>
      </div>

      {showIssueModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-charcoal/60 p-4">
          <div className="card-surface w-full max-w-md p-6">
            <h3 className="font-display text-lg font-bold text-charcoal">Report Delivery Issue</h3>
            <p className="mt-1 text-xs text-stone-500">
              Notify the restaurant if the customer is unreachable or the address cannot be accessed.
            </p>
            <textarea
              rows={3}
              value={issueReason}
              onChange={(e) => setIssueReason(e.target.value)}
              placeholder="Describe the issue (min 5 characters)..."
              className="input-field mt-3"
            />
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowIssueModal(false)}
                className="btn-secondary"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  issueReason.trim().length < 5 || issueMutation.isPending || failMutation.isPending
                }
                onClick={() => issueMutation.mutate({ orderId: order._id, reason: issueReason })}
                className="btn-primary"
              >
                Send Alert
              </button>
              <button
                type="button"
                disabled={
                  issueReason.trim().length < 5 || issueMutation.isPending || failMutation.isPending
                }
                onClick={() => failMutation.mutate({ orderId: order._id, reason: issueReason })}
                className="btn-primary bg-danger hover:bg-red-700"
              >
                Mark Delivery Failed
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function DeliveryHistoryPage() {
  const { data: history = [], isLoading, isError, refetch } = useQuery({
    queryKey: ['delivery-history'],
    queryFn: async () => {
      const res = await api.get('/delivery/history');
      return res.data.data.history;
    },
  });

  if (isLoading) return <div className="h-48 animate-pulse rounded-2xl bg-stone-200" />;
  if (isError) {
    return (
      <div className="card-surface p-8 text-center">
        <p className="font-semibold text-charcoal">Could not load delivery history.</p>
        <button type="button" onClick={() => refetch()} className="btn-primary mt-4">
          Retry
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <h2 className="font-display text-xl font-bold text-charcoal">Completed Deliveries</h2>
      {history.length === 0 ? (
        <div className="card-surface p-8 text-center text-sm text-stone-500">
          No completed deliveries yet.
        </div>
      ) : (
        history.map((h) => (
          <div
            key={h._id}
            className="card-surface flex flex-col justify-between gap-2 p-4 sm:flex-row sm:items-center"
          >
            <div>
              <p className="font-mono text-xs font-bold text-primary">{h.orderId?.orderNumber}</p>
              <p className="font-semibold text-charcoal">
                {h.orderId?.restaurantId?.restaurantName}
              </p>
              <p className="text-xs text-stone-400">
                Delivered {new Date(h.deliveredAt).toLocaleString()}
              </p>
            </div>
            <span className="font-display text-base font-extrabold text-success">
              +₹{h.deliveryEarning}
            </span>
          </div>
        ))
      )}
    </div>
  );
}

export function DeliveryEarningsPage() {
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['delivery-earnings'],
    queryFn: async () => {
      const res = await api.get('/delivery/earnings');
      return res.data.data;
    },
  });

  if (isLoading) return <div className="h-48 animate-pulse rounded-2xl bg-stone-200" />;
  if (isError) {
    return (
      <div className="card-surface p-8 text-center">
        <p className="font-semibold text-charcoal">Could not load earnings summary.</p>
        <button type="button" onClick={() => refetch()} className="btn-primary mt-4">
          Retry
        </button>
      </div>
    );
  }

  const { summary, dailyBreakdown } = data || {};

  return (
    <div className="space-y-6">
      <h2 className="font-display text-xl font-bold text-charcoal">Earnings Overview</h2>
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="card-surface p-5">
          <p className="text-xs font-bold uppercase text-stone-400">Today</p>
          <p className="mt-2 font-display text-2xl font-extrabold text-charcoal">
            ₹{summary?.todayEarnings || 0}
          </p>
        </div>
        <div className="card-surface p-5">
          <p className="text-xs font-bold uppercase text-stone-400">This Month</p>
          <p className="mt-2 font-display text-2xl font-extrabold text-charcoal">
            ₹{summary?.monthEarnings || 0}
          </p>
        </div>
        <div className="card-surface p-5">
          <p className="text-xs font-bold uppercase text-stone-400">Lifetime Payouts</p>
          <p className="mt-2 font-display text-2xl font-extrabold text-success">
            ₹{summary?.totalEarnings || 0}
          </p>
        </div>
      </div>

      <div className="card-surface p-6">
        <h3 className="flex items-center gap-2 font-display text-base font-bold text-charcoal">
          <Wallet className="h-4 w-4 text-primary" /> Daily Breakdown
        </h3>
        <div className="mt-4 divide-y divide-stone-100">
          {dailyBreakdown?.length > 0 ? (
            dailyBreakdown.map((d) => (
              <div key={d._id} className="flex justify-between py-2.5 text-sm">
                <span className="text-stone-600">
                  {d._id} ({d.deliveries} deliveries)
                </span>
                <span className="font-bold text-charcoal">₹{d.earnings}</span>
              </div>
            ))
          ) : (
            <p className="text-sm text-stone-400">No earnings recorded yet.</p>
          )}
        </div>
      </div>
    </div>
  );
}

export function DeliveryProfilePage() {
  const { user, refreshMe } = useAuthStore();
  const [name, setName] = useState(user?.name || '');
  const [phone, setPhone] = useState(user?.phone || '');
  const [vehicleType, setVehicleType] = useState(user?.deliveryProfile?.vehicleType || 'SCOOTER');
  const [vehicleNumber, setVehicleNumber] = useState(user?.deliveryProfile?.vehicleNumber || '');
  const [licenseNumber, setLicenseNumber] = useState(user?.deliveryProfile?.licenseNumber || '');
  const [aadharOrIdNumber, setAadharOrIdNumber] = useState(
    user?.deliveryProfile?.aadharOrIdNumber || ''
  );
  const [documents, setDocuments] = useState(user?.deliveryProfile?.documents || []);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (user) {
      setName(user.name || '');
      setPhone(user.phone || '');
      setVehicleType(user.deliveryProfile?.vehicleType || 'SCOOTER');
      setVehicleNumber(user.deliveryProfile?.vehicleNumber || '');
      setLicenseNumber(user.deliveryProfile?.licenseNumber || '');
      setAadharOrIdNumber(user.deliveryProfile?.aadharOrIdNumber || '');
      setDocuments(user.deliveryProfile?.documents || []);
    }
  }, [user]);

  const status = user?.deliveryProfile?.approvalStatus || 'PENDING_APPROVAL';
  const isBlocked = ['SUSPENDED', 'REJECTED'].includes(status);

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.patch('/delivery/profile', {
        name,
        phone,
        vehicleType,
        vehicleNumber,
        licenseNumber,
        aadharOrIdNumber,
        documents: documents.filter((d) => d.label?.trim() && d.url?.trim()),
      });
      await refreshMe();
      toast.success('Delivery profile updated');
    } catch (err) {
      toast.error(getApiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="card-surface max-w-2xl p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-100 pb-4">
        <div>
          <h2 className="font-display text-xl font-bold text-charcoal">Delivery Partner Profile</h2>
          <p className="text-xs text-stone-500">Vehicle info, license, and KYC verification documents</p>
        </div>
        <StatusBadge status={status} />
      </div>

      {isBlocked && (
        <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-danger">
          Profile updates are locked while your account is {status}.
        </div>
      )}

      <form onSubmit={handleSave} className="mt-5 space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Full Name"
            className="input-field"
            required
          />
          <input
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="Phone Number"
            className="input-field"
            required
          />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <select
            value={vehicleType}
            onChange={(e) => setVehicleType(e.target.value)}
            className="input-field"
          >
            <option value="SCOOTER">Scooter</option>
            <option value="BIKE">Motorbike</option>
            <option value="BICYCLE">Bicycle</option>
            <option value="CAR">Car</option>
          </select>
          <input
            value={vehicleNumber}
            onChange={(e) => setVehicleNumber(e.target.value)}
            placeholder="Vehicle Number"
            className="input-field"
          />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <input
            value={licenseNumber}
            onChange={(e) => setLicenseNumber(e.target.value)}
            placeholder="Driving License Number"
            className="input-field"
          />
          <input
            value={aadharOrIdNumber}
            onChange={(e) => setAadharOrIdNumber(e.target.value)}
            placeholder="Government ID / Aadhar Number"
            className="input-field"
          />
        </div>

        <div className="space-y-3 rounded-xl border border-stone-200 bg-canvas p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase text-stone-600">Verification Documents</span>
            <button
              type="button"
              disabled={documents.length >= 5}
              onClick={() =>
                setDocuments((prev) => [...prev, { label: 'Driving License', url: '', publicId: '' }])
              }
              className="inline-flex items-center gap-1 text-xs font-bold text-primary hover:underline disabled:opacity-40"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Document
            </button>
          </div>
          {documents.map((doc, idx) => (
            <div key={idx} className="space-y-2 rounded-xl border border-stone-200 bg-white p-3">
              <div className="flex items-center gap-2">
                <input
                  value={doc.label}
                  onChange={(e) => {
                    const val = e.target.value;
                    setDocuments((prev) =>
                      prev.map((d, i) => (i === idx ? { ...d, label: val } : d))
                    );
                  }}
                  placeholder="Document Label (e.g. Driving License)"
                  className="input-field py-1.5 text-xs"
                />
                <button
                  type="button"
                  aria-label="Remove document"
                  onClick={() => setDocuments((prev) => prev.filter((_, i) => i !== idx))}
                  className="rounded-lg p-1 text-stone-400 hover:text-danger"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <ImageUploader
                label="Document Image"
                value={{ url: doc.url, publicId: doc.publicId }}
                onChange={(img) =>
                  setDocuments((prev) =>
                    prev.map((d, i) =>
                      i === idx ? { ...d, url: img.url, publicId: img.publicId || '' } : d
                    )
                  )
                }
                folder="foodweb/kyc"
              />
              {!doc.publicId && doc.url && (
                <p className="text-[11px] text-amber-700">
                  Legacy public document link — re-upload when Cloudinary is enabled to store privately.
                </p>
              )}
            </div>
          ))}
        </div>

        <button
          type="submit"
          disabled={saving || isBlocked}
          className="btn-primary disabled:cursor-not-allowed disabled:opacity-55"
        >
          {saving ? 'Saving...' : 'Update Profile'}
        </button>
      </form>
    </div>
  );
}
