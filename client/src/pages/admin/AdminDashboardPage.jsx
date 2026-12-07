import { useQuery } from '@tanstack/react-query';
import {
  AreaChart,
  Area,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import { Users, Store, Bike, ShoppingCart, IndianRupee, Download } from 'lucide-react';
import { api } from '../../services/api';

const PIE_COLORS = ['#F15A24', '#16A34A', '#2563EB', '#D97706', '#DC2626', '#6B7280'];

export function AdminDashboardPage() {
  const { data, isLoading } = useQuery({
    queryKey: ['admin-analytics'],
    queryFn: async () => {
      const res = await api.get('/admin/analytics');
      return res.data.data;
    },
  });

  const handleExportCsv = async () => {
    const res = await api.get('/admin/export/orders', { responseType: 'blob' });
    const url = window.URL.createObjectURL(new Blob([res.data]));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'foodweb-orders-report.csv';
    a.click();
    window.URL.revokeObjectURL(url);
  };

  if (isLoading) return <div className="h-80 animate-pulse rounded-2xl bg-stone-200" />;

  const { overview = {}, charts = {} } = data || {};

  const kpis = [
    { label: 'Total Customers', value: overview.totalCustomers || 0, icon: Users },
    { label: 'Restaurants', value: overview.totalRestaurants || 0, icon: Store },
    { label: 'Delivery Partners', value: overview.totalDeliveryPartners || 0, icon: Bike },
    { label: 'Total Orders', value: overview.totalOrders || 0, icon: ShoppingCart },
    { label: 'Gross Revenue', value: `₹${(overview.totalRevenue || 0).toFixed(0)}`, icon: IndianRupee },
    { label: 'Platform Commission', value: `₹${(overview.totalCommission || 0).toFixed(0)}`, icon: IndianRupee },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold text-charcoal">Platform Overview & Analytics</h2>
          <p className="text-sm text-stone-500">Live MongoDB aggregations across orders, revenue & partners</p>
        </div>
        <button type="button" onClick={handleExportCsv} className="btn-secondary text-xs">
          <Download className="h-4 w-4 text-primary" />
          Export Orders CSV
        </button>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        {kpis.map((k) => {
          const Icon = k.icon;
          return (
            <div key={k.label} className="card-surface p-4">
              <div className="flex items-center justify-between text-stone-400">
                <span className="text-[11px] font-bold uppercase">{k.label}</span>
                <Icon className="h-4 w-4 text-primary" />
              </div>
              <p className="mt-2 font-display text-2xl font-extrabold text-charcoal">{k.value}</p>
            </div>
          );
        })}
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        <div className="card-surface p-6 lg:col-span-7">
          <h3 className="font-display text-base font-bold text-charcoal">Daily Revenue & Order Trends (30d)</h3>
          <div className="mt-4 h-64">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={charts.dailyRevenueTrends || []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#eee" />
                <XAxis dataKey="_id" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Area type="monotone" dataKey="revenue" stroke="#F15A24" fill="#FFF4E8" strokeWidth={2} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="card-surface p-6 lg:col-span-5">
          <h3 className="font-display text-base font-bold text-charcoal">Order Status Distribution</h3>
          <div className="mt-4 h-64">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={charts.orderStatusDist || []}
                  dataKey="count"
                  nameKey="_id"
                  cx="50%"
                  cy="50%"
                  outerRadius={85}
                  label
                >
                  {(charts.orderStatusDist || []).map((_, idx) => (
                    <Cell key={idx} fill={PIE_COLORS[idx % PIE_COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="card-surface p-6">
          <h3 className="font-display text-base font-bold text-charcoal">Top Performing Restaurants</h3>
          <div className="mt-4 h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={charts.topRestaurants || []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#eee" />
                <XAxis dataKey="restaurantName" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="revenue" fill="#242424" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="card-surface p-6">
          <h3 className="font-display text-base font-bold text-charcoal">Popular Cuisine Categories</h3>
          <div className="mt-4 h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={charts.popularCategories || []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#eee" />
                <XAxis dataKey="_id" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="count" fill="#F15A24" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </div>
  );
}
