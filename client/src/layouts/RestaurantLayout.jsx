import { useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  Store,
  Utensils,
  FolderKanban,
  ClipboardList,
  BarChart3,
  Settings,
  LogOut,
  Menu,
  X,
} from 'lucide-react';
import { Logo } from '../components/common/Logo';
import { NotificationBell } from '../components/common/NotificationBell';
import { StatusBadge } from '../components/common/StatusBadge';
import { useAuthStore } from '../store/authStore';

const NAV_ITEMS = [
  { to: '/restaurant/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/restaurant/orders', label: 'Live Orders', icon: ClipboardList },
  { to: '/restaurant/menu', label: 'Menu Items', icon: Utensils },
  { to: '/restaurant/categories', label: 'Categories', icon: FolderKanban },
  { to: '/restaurant/analytics', label: 'Analytics', icon: BarChart3 },
  { to: '/restaurant/profile', label: 'Restaurant Profile', icon: Store },
  { to: '/restaurant/settings', label: 'Settings', icon: Settings },
];

export function RestaurantLayout() {
  const { user, restaurant, logout } = useAuthStore();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const navigate = useNavigate();

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  return (
    <div className="flex min-h-screen bg-canvas">
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-64 transform border-r border-stone-200 bg-white transition-transform lg:static lg:translate-x-0 ${
          drawerOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex h-16 items-center justify-between border-b border-stone-200 px-5">
          <Logo to="/restaurant/dashboard" subtitle="Partner Hub" />
          <button
            type="button"
            onClick={() => setDrawerOpen(false)}
            className="rounded-lg p-1 text-stone-500 lg:hidden"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex h-[calc(100vh-4rem)] flex-col justify-between p-4">
          <nav className="space-y-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  onClick={() => setDrawerOpen(false)}
                  className={({ isActive }) =>
                    `flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors ${
                      isActive
                        ? 'bg-primary text-white shadow-sm'
                        : 'text-charcoal hover:bg-cream hover:text-primary'
                    }`
                  }
                >
                  <Icon className="h-4 w-4" />
                  <span>{item.label}</span>
                </NavLink>
              );
            })}
          </nav>

          <div className="border-t border-stone-200 pt-4">
            <div className="mb-3 rounded-xl bg-cream p-3">
              <p className="truncate text-sm font-semibold text-charcoal">
                {restaurant?.restaurantName || user?.name}
              </p>
              <div className="mt-1.5">
                <StatusBadge status={restaurant?.approvalStatus || 'PENDING_APPROVAL'} />
              </div>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              className="flex w-full items-center gap-2.5 rounded-xl px-3.5 py-2 text-sm font-semibold text-danger hover:bg-red-50"
            >
              <LogOut className="h-4 w-4" />
              Sign out
            </button>
          </div>
        </div>
      </aside>

      <div className="flex flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between border-b border-stone-200 bg-white px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="rounded-xl border border-stone-200 p-2 text-charcoal lg:hidden"
              aria-label="Open menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <h1 className="font-display text-lg font-bold text-charcoal">
              {restaurant?.restaurantName || 'Restaurant Partner Portal'}
            </h1>
          </div>
          <div className="flex items-center gap-3 text-sm">
            <NotificationBell />
            <span className="hidden text-stone-500 sm:inline">{user?.email}</span>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
