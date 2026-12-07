import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { Plus, Trash2 } from 'lucide-react';
import { api, getApiErrorMessage } from '../../services/api';
import { StatusBadge } from '../../components/common/StatusBadge';

export function AdminCouponsPage() {
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    code: '',
    description: '',
    discountType: 'FLAT',
    discountValue: 50,
    minimumOrderAmount: 199,
    validUntil: new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10),
  });

  const { data: coupons = [] } = useQuery({
    queryKey: ['admin-coupons'],
    queryFn: async () => (await api.get('/admin/coupons')).data.data.coupons,
  });

  const createMutation = useMutation({
    mutationFn: () =>
      api.post('/admin/coupons', {
        ...form,
        discountValue: Number(form.discountValue),
        minimumOrderAmount: Number(form.minimumOrderAmount),
      }),
    onSuccess: () => {
      toast.success('Coupon created');
      setForm({ ...form, code: '', description: '' });
      queryClient.invalidateQueries({ queryKey: ['admin-coupons'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const toggleMutation = useMutation({
    mutationFn: (id) => api.patch(`/admin/coupons/${id}/toggle`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['admin-coupons'] }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id) => api.delete(`/admin/coupons/${id}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['admin-coupons'] }),
  });

  return (
    <div className="space-y-6">
      <h2 className="font-display text-xl font-bold text-charcoal">Coupon & Promo Management</h2>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          createMutation.mutate();
        }}
        className="card-surface grid gap-3 p-5 sm:grid-cols-6"
      >
        <input
          placeholder="CODE (e.g. FEST50)"
          value={form.code}
          onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
          className="input-field uppercase"
          required
        />
        <select
          value={form.discountType}
          onChange={(e) => setForm({ ...form, discountType: e.target.value })}
          className="input-field"
        >
          <option value="FLAT">Flat (₹)</option>
          <option value="PERCENTAGE">Percent (%)</option>
        </select>
        <input
          type="number"
          placeholder="Value"
          value={form.discountValue}
          onChange={(e) => setForm({ ...form, discountValue: e.target.value })}
          className="input-field"
          required
        />
        <input
          type="number"
          placeholder="Min Order"
          value={form.minimumOrderAmount}
          onChange={(e) => setForm({ ...form, minimumOrderAmount: e.target.value })}
          className="input-field"
        />
        <input
          type="date"
          value={form.validUntil}
          onChange={(e) => setForm({ ...form, validUntil: e.target.value })}
          className="input-field"
          required
        />
        <button type="submit" className="btn-primary">
          <Plus className="h-4 w-4" /> Create
        </button>
      </form>

      <div className="card-surface divide-y divide-stone-100">
        {coupons.map((c) => (
          <div key={c._id} className="flex items-center justify-between p-4">
            <div>
              <span className="font-mono text-sm font-extrabold text-primary">{c.code}</span>
              <p className="text-xs text-stone-500">
                {c.discountType === 'FLAT' ? `₹${c.discountValue} OFF` : `${c.discountValue}% OFF`} • Min ₹{c.minimumOrderAmount} • Used {c.usedCount}/{c.usageLimit}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => toggleMutation.mutate(c._id)}
                className="btn-secondary px-3 py-1 text-xs"
              >
                {c.isActive ? 'Disable' : 'Enable'}
              </button>
              <button
                type="button"
                onClick={() => deleteMutation.mutate(c._id)}
                className="p-2 text-stone-400 hover:text-danger"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function AdminReviewsPage() {
  const queryClient = useQueryClient();
  const { data: reviews = [] } = useQuery({
    queryKey: ['admin-reviews'],
    queryFn: async () => (await api.get('/admin/reviews')).data.data.reviews,
  });

  const toggleMutation = useMutation({
    mutationFn: (id) => api.patch(`/admin/reviews/${id}/visibility`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['admin-reviews'] }),
  });

  return (
    <div className="space-y-4">
      <h2 className="font-display text-xl font-bold text-charcoal">Review Moderation</h2>
      <div className="card-surface divide-y divide-stone-100">
        {reviews.map((r) => (
          <div key={r._id} className="flex items-center justify-between p-4">
            <div>
              <p className="text-sm font-bold text-charcoal">
                {r.restaurantId?.restaurantName} • {r.rating}★ by {r.customerId?.name}
              </p>
              <p className="text-xs text-stone-600">{r.comment}</p>
            </div>
            <button
              type="button"
              onClick={() => toggleMutation.mutate(r._id)}
              className="btn-secondary px-3 py-1 text-xs"
            >
              {r.isVisible ? 'Hide' : 'Show'}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

export function AdminSupportPage() {
  const queryClient = useQueryClient();
  const [replies, setReplies] = useState({});
  const { data: tickets = [] } = useQuery({
    queryKey: ['admin-support'],
    queryFn: async () => (await api.get('/admin/support')).data.data.tickets,
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, payload }) => api.patch(`/admin/support/${id}`, payload),
    onSuccess: () => {
      toast.success('Ticket updated');
      queryClient.invalidateQueries({ queryKey: ['admin-support'] });
    },
  });

  return (
    <div className="space-y-4">
      <h2 className="font-display text-xl font-bold text-charcoal">Support Tickets & Disputes</h2>
      {tickets.map((t) => (
        <div key={t._id} className="card-surface p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="font-mono text-xs font-bold text-primary">{t.ticketNumber}</span>
              <h3 className="font-display text-base font-bold">{t.subject}</h3>
              <p className="text-xs text-stone-400">From {t.userId?.name} ({t.userId?.email})</p>
            </div>
            <div className="flex items-center gap-2">
              <StatusBadge status={t.status} />
              <select
                value={t.status}
                onChange={(e) => updateMutation.mutate({ id: t._id, payload: { status: e.target.value } })}
                className="rounded-xl border border-stone-200 px-2.5 py-1 text-xs font-semibold"
              >
                <option value="OPEN">OPEN</option>
                <option value="IN_PROGRESS">IN_PROGRESS</option>
                <option value="RESOLVED">RESOLVED</option>
                <option value="CLOSED">CLOSED</option>
              </select>
            </div>
          </div>
          <p className="text-sm text-stone-600">{t.description}</p>
          <div className="flex gap-2">
            <input
              value={replies[t._id] || ''}
              onChange={(e) => setReplies({ ...replies, [t._id]: e.target.value })}
              placeholder="Send admin response..."
              className="input-field py-2 text-xs"
            />
            <button
              type="button"
              onClick={() => {
                if (replies[t._id]?.trim()) {
                  updateMutation.mutate({ id: t._id, payload: { reply: replies[t._id].trim() } });
                  setReplies({ ...replies, [t._id]: '' });
                }
              }}
              className="btn-primary px-4 py-2 text-xs"
            >
              Send Reply
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

export function AdminSettingsPage() {
  const queryClient = useQueryClient();
  const { data: settings } = useQuery({
    queryKey: ['admin-settings'],
    queryFn: async () => (await api.get('/admin/settings')).data.data.settings,
  });

  const [form, setForm] = useState({
    taxRatePercent: 5,
    platformFee: 5,
    defaultDeliveryFee: 35,
    freeDeliveryThreshold: 499,
    defaultCommissionRate: 15,
    deliveryPartnerBasePayout: 40,
  });

  useEffect(() => {
    if (settings) {
      setForm({
        taxRatePercent: settings.taxRatePercent,
        platformFee: settings.platformFee,
        defaultDeliveryFee: settings.defaultDeliveryFee,
        freeDeliveryThreshold: settings.freeDeliveryThreshold,
        defaultCommissionRate: settings.defaultCommissionRate,
        deliveryPartnerBasePayout: settings.deliveryPartnerBasePayout,
      });
    }
  }, [settings]);

  const saveMutation = useMutation({
    mutationFn: () =>
      api.patch('/admin/settings', {
        taxRatePercent: Number(form.taxRatePercent),
        platformFee: Number(form.platformFee),
        defaultDeliveryFee: Number(form.defaultDeliveryFee),
        freeDeliveryThreshold: Number(form.freeDeliveryThreshold),
        defaultCommissionRate: Number(form.defaultCommissionRate),
        deliveryPartnerBasePayout: Number(form.deliveryPartnerBasePayout),
      }),
    onSuccess: () => {
      toast.success('Platform settings saved');
      queryClient.invalidateQueries({ queryKey: ['admin-settings'] });
    },
  });

  return (
    <div className="card-surface max-w-2xl p-6">
      <h2 className="font-display text-xl font-bold text-charcoal">Global Platform Settings</h2>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          saveMutation.mutate();
        }}
        className="mt-5 grid gap-4 sm:grid-cols-2"
      >
        <div>
          <label className="mb-1 block text-xs font-bold uppercase text-stone-500">Tax Rate (%)</label>
          <input
            type="number"
            value={form.taxRatePercent}
            onChange={(e) => setForm({ ...form, taxRatePercent: e.target.value })}
            className="input-field"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-bold uppercase text-stone-500">Platform Fee (₹)</label>
          <input
            type="number"
            value={form.platformFee}
            onChange={(e) => setForm({ ...form, platformFee: e.target.value })}
            className="input-field"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-bold uppercase text-stone-500">Default Delivery Fee (₹)</label>
          <input
            type="number"
            value={form.defaultDeliveryFee}
            onChange={(e) => setForm({ ...form, defaultDeliveryFee: e.target.value })}
            className="input-field"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-bold uppercase text-stone-500">Free Delivery Above (₹)</label>
          <input
            type="number"
            value={form.freeDeliveryThreshold}
            onChange={(e) => setForm({ ...form, freeDeliveryThreshold: e.target.value })}
            className="input-field"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-bold uppercase text-stone-500">Commission Rate (%)</label>
          <input
            type="number"
            value={form.defaultCommissionRate}
            onChange={(e) => setForm({ ...form, defaultCommissionRate: e.target.value })}
            className="input-field"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-bold uppercase text-stone-500">Rider Payout Base (₹)</label>
          <input
            type="number"
            value={form.deliveryPartnerBasePayout}
            onChange={(e) => setForm({ ...form, deliveryPartnerBasePayout: e.target.value })}
            className="input-field"
          />
        </div>
        <div className="sm:col-span-2">
          <button type="submit" className="btn-primary">Save Settings</button>
        </div>
      </form>
    </div>
  );
}

export function AdminActivityLogsPage() {
  const { data: logs = [] } = useQuery({
    queryKey: ['admin-activity-logs'],
    queryFn: async () => (await api.get('/admin/activity-logs')).data.data.logs,
  });

  return (
    <div className="space-y-4">
      <h2 className="font-display text-xl font-bold text-charcoal">System Activity Logs</h2>
      <div className="card-surface overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-stone-200 bg-canvas font-bold uppercase text-stone-500">
            <tr>
              <th className="px-4 py-3">Timestamp</th>
              <th className="px-4 py-3">Actor</th>
              <th className="px-4 py-3">Action</th>
              <th className="px-4 py-3">Target</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {logs.map((l) => (
              <tr key={l._id}>
                <td className="px-4 py-3 text-stone-500">{new Date(l.createdAt).toLocaleString()}</td>
                <td className="px-4 py-3 font-semibold">{l.actorId?.email || l.actorRole}</td>
                <td className="px-4 py-3 font-mono font-bold text-primary">{l.action}</td>
                <td className="px-4 py-3 text-stone-500">{l.targetType} {l.targetId}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
