import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  ClipboardCheck,
  Navigation,
  History,
  Wallet,
  User,
  LogOut,
} from 'lucide-react';
import { Logo } from '../components/common/Logo';
import { NotificationBell } from '../components/common/NotificationBell';
import { StatusBadge } from '../components/common/StatusBadge';
import { useAuthStore } from '../store/authStore';

const MOBILE_TABS = [
  { to: '/delivery/dashboard', label: 'Home', icon: LayoutDashboard },
  { to: '/delivery/assignments', label: 'Tasks', icon: ClipboardCheck },
  { to: '/delivery/active-order', label: 'Active', icon: Navigation },
  { to: '/delivery/earnings', label: 'Earnings', icon: Wallet },
  { to: '/delivery/history', label: 'History', icon: History },
  { to: '/delivery/profile', label: 'Profile', icon: User },
];

export function DeliveryLayout() {
  const { user, logout } = useAuthStore();
  const navigate = useNavigate();

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  return (
    <div className="flex min-h-screen flex-col bg-canvas pb-20 md:pb-0">
      <header className="sticky top-0 z-30 border-b border-stone-200 bg-white">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between px-4">
          <Logo to="/delivery/dashboard" subtitle="Delivery Fleet" />
          <div className="flex items-center gap-3">
            <NotificationBell />
            <StatusBadge status={user?.deliveryProfile?.approvalStatus || 'PENDING_APPROVAL'} />
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 px-3 py-1.5 text-xs font-semibold text-danger hover:bg-red-50"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Sign out</span>
            </button>
          </div>
        </div>

        <nav className="mx-auto hidden max-w-5xl gap-2 border-t border-stone-100 px-4 py-2 md:flex">
          {MOBILE_TABS.map((tab) => {
            const Icon = tab.icon;
            return (
              <NavLink
                key={tab.to}
                to={tab.to}
                className={({ isActive }) =>
                  `flex items-center gap-2 rounded-xl px-3.5 py-2 text-sm font-medium transition-colors ${
                    isActive
                      ? 'bg-primary text-white'
                      : 'text-charcoal hover:bg-cream hover:text-primary'
                  }`
                }
              >
                <Icon className="h-4 w-4" />
                <span>{tab.label}</span>
              </NavLink>
            );
          })}
        </nav>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 p-4 sm:p-6">
        <Outlet />
      </main>

      {/* Mobile-first bottom navigation */}
      <nav className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-6 border-t border-stone-200 bg-white py-1.5 md:hidden">
        {MOBILE_TABS.map((tab) => {
          const Icon = tab.icon;
          return (
            <NavLink
              key={tab.to}
              to={tab.to}
              className={({ isActive }) =>
                `flex flex-col items-center gap-0.5 py-1 text-[10px] font-semibold ${
                  isActive ? 'text-primary' : 'text-stone-500'
                }`
              }
            >
              <Icon className="h-5 w-5" />
              <span>{tab.label}</span>
            </NavLink>
          );
        })}
      </nav>
    </div>
  );
}
