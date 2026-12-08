import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import { IndianRupee, ShoppingBag, CheckCircle2, XCircle, Wallet, Store } from 'lucide-react';
import { api } from '../../services/api';
import { StatusBadge } from '../../components/common/StatusBadge';

export function RestaurantDashboardPage() {
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['restaurant-analytics'],
    queryFn: async () => {
      const res = await api.get('/restaurants/me/analytics');
      return res.data.data;
    },
    retry: false,
  });

  if (isLoading) return <div className="h-64 animate-pulse rounded-2xl bg-stone-200" />;

  if (isError) {
    if (error?.response?.status === 404) {
      return (
        <div className="card-surface p-8 text-center">
          <Store className="mx-auto h-12 w-12 text-primary" />
          <h2 className="mt-3 font-display text-xl font-bold text-charcoal">
            Complete Your Restaurant Onboarding
          </h2>
          <p className="mt-1 text-sm text-stone-500">
            Create your restaurant profile to start managing menus and receiving live orders.
          </p>
          <Link to="/restaurant/profile" className="btn-primary mt-5 inline-flex">
            Set Up Restaurant Profile
          </Link>
        </div>
      );
    }
    return (
      <div className="card-surface p-8 text-center">
        <p className="font-semibold text-charcoal">Unable to load restaurant analytics.</p>
        <button type="button" onClick={() => refetch()} className="btn-primary mt-4">
          Retry
        </button>
      </div>
    );
  }

  const { restaurant, summary, dailyRevenue, popularItems } = data || {};
  const isSuspendedOrRejected = ['SUSPENDED', 'REJECTED'].includes(restaurant?.approvalStatus);

  return (
    <div className="space-y-6">
      {restaurant?.approvalStatus !== 'APPROVED' && (
        <div
          className={`rounded-2xl border p-4 text-sm ${
            isSuspendedOrRejected
              ? 'border-red-200 bg-red-50 text-danger'
              : 'border-amber-200 bg-amber-50 text-amber-900'
          }`}
        >
          Your restaurant status is <StatusBadge status={restaurant?.approvalStatus} />.{' '}
          {isSuspendedOrRejected
            ? 'Store operations and menu changes are currently disabled. Contact support for review.'
            : 'You can prepare your profile and menu now; live orders start once an administrator approves your kitchen.'}
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <div className="card-surface p-5">
          <div className="flex items-center justify-between text-stone-500">
            <span className="text-xs font-bold uppercase">Today&apos;s Revenue</span>
            <IndianRupee className="h-4 w-4 text-primary" />
          </div>
          <p className="mt-2 font-display text-2xl font-extrabold text-charcoal">
            ₹{(summary?.todayRevenue || 0).toFixed(0)}
          </p>
        </div>
        <div className="card-surface p-5">
          <div className="flex items-center justify-between text-stone-500">
            <span className="text-xs font-bold uppercase">Monthly Revenue</span>
            <IndianRupee className="h-4 w-4 text-primary" />
          </div>
          <p className="mt-2 font-display text-2xl font-extrabold text-charcoal">
            ₹{(summary?.monthRevenue || 0).toFixed(0)}
          </p>
        </div>
        <div className="card-surface p-5">
          <div className="flex items-center justify-between text-stone-500">
            <span className="text-xs font-bold uppercase">Net Payout</span>
            <Wallet className="h-4 w-4 text-success" />
          </div>
          <p className="mt-2 font-display text-2xl font-extrabold text-charcoal">
            ₹{(summary?.netEarnings || 0).toFixed(0)}
          </p>
          <p className="mt-0.5 text-[11px] text-stone-400">
            After {summary?.commissionRate ?? 15}% platform fee
          </p>
        </div>
        <div className="card-surface p-5">
          <div className="flex items-center justify-between text-stone-500">
            <span className="text-xs font-bold uppercase">Completed Orders</span>
            <CheckCircle2 className="h-4 w-4 text-success" />
          </div>
          <p className="mt-2 font-display text-2xl font-extrabold text-charcoal">
            {summary?.completedOrders || 0}
          </p>
          <p className="mt-0.5 text-[11px] text-stone-400">
            Avg ₹{(summary?.averageOrderValue || 0).toFixed(0)} / order
          </p>
        </div>
        <div className="card-surface p-5">
          <div className="flex items-center justify-between text-stone-500">
            <span className="text-xs font-bold uppercase">Cancelled / Rejected</span>
            <XCircle className="h-4 w-4 text-danger" />
          </div>
          <p className="mt-2 font-display text-2xl font-extrabold text-charcoal">
            {summary?.cancelledOrders || 0}
          </p>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        <div className="card-surface p-6 lg:col-span-7">
          <h3 className="font-display text-lg font-bold text-charcoal">Daily Revenue (Last 30 Days)</h3>
          <div className="mt-4 h-64">
            {dailyRevenue?.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={dailyRevenue}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#eee" />
                  <XAxis dataKey="_id" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey="revenue" fill="#F15A24" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="flex h-full items-center justify-center text-sm text-stone-400">
                No completed orders in the last 30 days yet.
              </div>
            )}
          </div>
        </div>

        <div className="card-surface p-6 lg:col-span-5">
          <h3 className="flex items-center gap-2 font-display text-lg font-bold text-charcoal">
            <ShoppingBag className="h-5 w-5 text-primary" />
            Popular Dishes
          </h3>
          <div className="mt-4 space-y-3">
            {popularItems?.length > 0 ? (
              popularItems.map((item) => (
                <div key={item._id} className="flex items-center justify-between border-b border-stone-100 pb-2 text-sm">
                  <span className="font-medium text-charcoal">{item._id}</span>
                  <span className="text-xs font-bold text-primary">
                    {item.quantitySold} sold (₹{item.revenue})
                  </span>
                </div>
              ))
            ) : (
              <p className="text-sm text-stone-400">No dish sales recorded yet.</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
