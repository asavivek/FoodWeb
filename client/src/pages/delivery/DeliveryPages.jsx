import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { MapPin, Navigation, Phone, Wallet, Power, CheckCircle2 } from 'lucide-react';
import { api, getApiErrorMessage } from '../../services/api';
import { useAuthStore } from '../../store/authStore';
import { getSocket } from '../../hooks/useSocket';
import { StatusBadge } from '../../components/common/StatusBadge';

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

  const { data } = useQuery({
    queryKey: ['delivery-assignments'],
    enabled: user?.deliveryProfile?.approvalStatus === 'APPROVED',
    queryFn: async () => {
      const res = await api.get('/delivery/assignments');
      return res.data.data;
    },
  });

  const isOnline = Boolean(user?.deliveryProfile?.isOnline);
  const approved = user?.deliveryProfile?.approvalStatus === 'APPROVED';

  return (
    <div className="space-y-6">
      {!approved && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          Your delivery partner account is currently{' '}
          <StatusBadge status={user?.deliveryProfile?.approvalStatus} />. You can go online once an administrator approves your documents.
        </div>
      )}

      <div className="card-surface flex items-center justify-between p-6">
        <div>
          <h2 className="font-display text-xl font-bold text-charcoal">
            Hello, {user?.name?.split(' ')[0]}
          </h2>
          <p className="text-sm text-stone-500">
            Status: <span className="font-bold">{isOnline ? 'Online & Ready' : 'Offline'}</span>
          </p>
        </div>
        <button
          type="button"
          disabled={!approved || toggleMutation.isPending}
          onClick={() => toggleMutation.mutate(!isOnline)}
          className={`inline-flex items-center gap-2 rounded-2xl px-5 py-3 text-sm font-bold text-white shadow transition-colors ${
            isOnline ? 'bg-success hover:bg-green-700' : 'bg-charcoal hover:bg-stone-800'
          } disabled:opacity-50`}
        >
          <Power className="h-4 w-4" />
          {isOnline ? 'Go Offline' : 'Go Online'}
        </button>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="card-surface p-5">
          <p className="text-xs font-bold uppercase text-stone-400">Active Delivery</p>
          <p className="mt-2 font-display text-2xl font-extrabold text-charcoal">
            {data?.activeAssignment ? '1 Active' : 'None'}
          </p>
        </div>
        <div className="card-surface p-5">
          <p className="text-xs font-bold uppercase text-stone-400">Open Requests</p>
          <p className="mt-2 font-display text-2xl font-extrabold text-primary">
            {data?.openAssignments?.length || 0}
          </p>
        </div>
        <div className="card-surface p-5">
          <p className="text-xs font-bold uppercase text-stone-400">Total Deliveries</p>
          <p className="mt-2 font-display text-2xl font-extrabold text-charcoal">
            {user?.deliveryProfile?.totalDeliveries || 0}
          </p>
        </div>
      </div>
    </div>
  );
}

export function DeliveryAssignmentsPage() {
  const queryClient = useQueryClient();

  const { data, isLoading } = useQuery({
    queryKey: ['delivery-assignments'],
    queryFn: async () => {
      const res = await api.get('/delivery/assignments');
      return res.data.data;
    },
  });

  useEffect(() => {
    const socket = getSocket();
    if (!socket) return;
    const onAssigned = () => {
      toast('New delivery assignment available!', { icon: '🛵' });
      queryClient.invalidateQueries({ queryKey: ['delivery-assignments'] });
    };
    socket.on('delivery:assigned', onAssigned);
    return () => socket.off('delivery:assigned', onAssigned);
  }, [queryClient]);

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
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['delivery-assignments'] }),
  });

  if (isLoading) return <div className="h-48 animate-pulse rounded-2xl bg-stone-200" />;

  const openAssignments = data?.openAssignments || [];

  return (
    <div className="space-y-4">
      <h2 className="font-display text-xl font-bold text-charcoal">Available Assignments</h2>
      {openAssignments.length === 0 ? (
        <div className="card-surface p-8 text-center text-sm text-stone-500">
          No open delivery requests right now. Stay online to receive instant alerts.
        </div>
      ) : (
        openAssignments.map((a) => (
          <div key={a._id} className="card-surface p-5">
            <div className="flex items-start justify-between">
              <div>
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
                  Dropoff: {a.orderId?.deliveryAddress?.addressLine},{' '}
                  {a.orderId?.deliveryAddress?.city}
                </p>
              </div>
              <span className="rounded-xl bg-green-50 px-3 py-1.5 text-sm font-extrabold text-success">
                +₹{a.deliveryEarning}
              </span>
            </div>
            <div className="mt-4 flex gap-3">
              <button
                type="button"
                disabled={acceptMutation.isPending}
                onClick={() => acceptMutation.mutate(a._id)}
                className="btn-primary flex-1"
              >
                Accept Delivery
              </button>
              <button
                type="button"
                onClick={() => declineMutation.mutate(a._id)}
                className="btn-secondary"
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
  const queryClient = useQueryClient();
  const [sharingGps, setSharingGps] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ['delivery-assignments'],
    queryFn: async () => {
      const res = await api.get('/delivery/assignments');
      return res.data.data;
    },
  });

  const statusMutation = useMutation({
    mutationFn: ({ orderId, status }) =>
      api.patch(`/delivery/orders/${orderId}/status`, { status }),
    onSuccess: (res) => {
      toast.success(res.data.message);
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

  if (isLoading) return <div className="h-48 animate-pulse rounded-2xl bg-stone-200" />;

  const active = data?.activeAssignment;
  const order = active?.orderId;

  if (!active || !order) {
    return (
      <div className="card-surface p-8 text-center text-sm text-stone-500">
        You have no active delivery order right now. Check the Tasks tab to accept one.
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="card-surface p-5">
        <div className="flex items-center justify-between">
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

        <div className="mt-5 flex flex-wrap gap-3">
          {order.orderStatus === 'READY_FOR_PICKUP' && (
            <button
              type="button"
              onClick={() => statusMutation.mutate({ orderId: order._id, status: 'PICKED_UP' })}
              className="btn-primary flex-1 py-3"
            >
              Mark Order Picked Up
            </button>
          )}
          {order.orderStatus === 'PICKED_UP' && (
            <button
              type="button"
              onClick={() =>
                statusMutation.mutate({ orderId: order._id, status: 'OUT_FOR_DELIVERY' })
              }
              className="btn-primary flex-1 py-3"
            >
              Start Out for Delivery
            </button>
          )}
          {order.orderStatus === 'OUT_FOR_DELIVERY' && (
            <button
              type="button"
              onClick={() => statusMutation.mutate({ orderId: order._id, status: 'DELIVERED' })}
              className="btn-primary flex-1 bg-success hover:bg-green-700 py-3"
            >
              <CheckCircle2 className="h-4 w-4" />
              Confirm Delivered {order.paymentMethod === 'COD' ? `(Collect ₹${order.total})` : ''}
            </button>
          )}

          {['PICKED_UP', 'OUT_FOR_DELIVERY'].includes(order.orderStatus) && (
            <button
              type="button"
              disabled={sharingGps}
              onClick={shareCurrentLocation}
              className="btn-secondary"
            >
              <Navigation className="h-4 w-4 text-primary" />
              {sharingGps ? 'Updating GPS...' : 'Ping Live GPS'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function DeliveryHistoryPage() {
  const { data: history = [], isLoading } = useQuery({
    queryKey: ['delivery-history'],
    queryFn: async () => {
      const res = await api.get('/delivery/history');
      return res.data.data.history;
    },
  });

  if (isLoading) return <div className="h-48 animate-pulse rounded-2xl bg-stone-200" />;

  return (
    <div className="space-y-4">
      <h2 className="font-display text-xl font-bold text-charcoal">Completed Deliveries</h2>
      {history.length === 0 ? (
        <div className="card-surface p-8 text-center text-sm text-stone-500">
          No completed deliveries yet.
        </div>
      ) : (
        history.map((h) => (
          <div key={h._id} className="card-surface flex items-center justify-between p-4">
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
  const { data, isLoading } = useQuery({
    queryKey: ['delivery-earnings'],
    queryFn: async () => {
      const res = await api.get('/delivery/earnings');
      return res.data.data;
    },
  });

  if (isLoading) return <div className="h-48 animate-pulse rounded-2xl bg-stone-200" />;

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
  const [saving, setSaving] = useState(false);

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
    <div className="card-surface max-w-xl p-6">
      <h2 className="font-display text-xl font-bold text-charcoal">Delivery Partner Profile</h2>
      <form onSubmit={handleSave} className="mt-5 space-y-4">
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" className="input-field" />
        <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Phone" className="input-field" />
        <select value={vehicleType} onChange={(e) => setVehicleType(e.target.value)} className="input-field">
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
        <input
          value={licenseNumber}
          onChange={(e) => setLicenseNumber(e.target.value)}
          placeholder="License Number"
          className="input-field"
        />
        <button type="submit" disabled={saving} className="btn-primary">
          {saving ? 'Saving...' : 'Update Profile'}
        </button>
      </form>
    </div>
  );
}
