import { NavLink, Outlet } from 'react-router-dom';
import { User, MapPin, Package, Heart, Star, LayoutGrid } from 'lucide-react';

const LINKS = [
  { to: '/account', label: 'Overview', icon: LayoutGrid, end: true },
  { to: '/account/profile', label: 'Profile', icon: User },
  { to: '/account/addresses', label: 'Addresses', icon: MapPin },
  { to: '/account/orders', label: 'My Orders', icon: Package },
  { to: '/account/favourites', label: 'Favourites', icon: Heart },
  { to: '/account/reviews', label: 'My Reviews', icon: Star },
];

export function CustomerAccountLayout() {
  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <div className="grid gap-6 lg:grid-cols-12">
        <aside className="lg:col-span-3">
          <div className="card-surface p-3">
            <p className="px-3 py-2 text-xs font-bold uppercase tracking-wider text-stone-400">
              Customer Account
            </p>
            <nav className="mt-1 flex flex-row gap-1 overflow-x-auto lg:flex-col">
              {LINKS.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.end}
                    className={({ isActive }) =>
                      `flex shrink-0 items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors ${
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
          </div>
        </aside>
        <section className="lg:col-span-9">
          <Outlet />
        </section>
      </div>
    </div>
  );
}
