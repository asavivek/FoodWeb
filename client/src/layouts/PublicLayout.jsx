import { useState } from 'react';
import { Link, Outlet, useNavigate } from 'react-router-dom';
import {
  MapPin,
  Search,
  ShoppingBag,
  User,
  LogOut,
  ChevronDown,
  Menu,
  X,
  Heart,
  Package,
  LayoutDashboard,
} from 'lucide-react';
import { Logo } from '../components/common/Logo';
import { NotificationBell } from '../components/common/NotificationBell';
import { ROLE_HOME_ROUTES, useAuthStore } from '../store/authStore';
import { useCartStore } from '../store/cartStore';

export function PublicLayout() {
  const { isAuthenticated, user, logout } = useAuthStore();
  const cartItems = useCartStore((s) => s.cart?.items || []);
  const cartCount = cartItems.reduce((sum, i) => sum + (i.quantity || 1), 0);
  const [city, setCity] = useState('Bengaluru');
  const [searchQuery, setSearchQuery] = useState('');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const navigate = useNavigate();

  const handleSearch = (e) => {
    e.preventDefault();
    if (searchQuery.trim()) {
      navigate(`/search?q=${encodeURIComponent(searchQuery.trim())}`);
      setMobileMenuOpen(false);
    }
  };

  const handleLogout = async () => {
    await logout();
    setProfileMenuOpen(false);
    navigate('/login');
  };

  return (
    <div className="flex min-h-screen flex-col bg-canvas">
      <header className="sticky top-0 z-40 border-b border-stone-200/80 bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-6">
            <Logo to="/" />

            <div className="hidden items-center gap-1.5 rounded-xl border border-stone-200 bg-canvas px-3 py-1.5 text-sm md:flex">
              <MapPin className="h-4 w-4 text-primary" />
              <select
                aria-label="Select city"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="bg-transparent font-medium text-charcoal focus:outline-none"
              >
                <option value="Bengaluru">Bengaluru</option>
                <option value="Mumbai">Mumbai</option>
                <option value="Delhi NCR">Delhi NCR</option>
                <option value="Hyderabad">Hyderabad</option>
                <option value="Pune">Pune</option>
              </select>
            </div>
          </div>

          <form onSubmit={handleSearch} className="hidden max-w-md flex-1 lg:flex">
            <div className="relative w-full">
              <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search restaurants, biryani, sourdough pizza..."
                className="w-full rounded-xl border border-stone-200 bg-canvas py-2 pl-10 pr-4 text-sm text-charcoal placeholder:text-stone-400 focus:border-primary focus:bg-white focus:outline-none focus:ring-2 focus:ring-primary/20"
              />
            </div>
          </form>

          <nav className="hidden items-center gap-3 md:flex">
            <Link
              to="/restaurants"
              className="rounded-lg px-3 py-2 text-sm font-medium text-charcoal hover:bg-cream hover:text-primary"
            >
              Restaurants
            </Link>

            <Link
              to="/cart"
              className="relative inline-flex items-center gap-2 rounded-xl border border-stone-200 bg-white px-3.5 py-2 text-sm font-semibold text-charcoal hover:border-primary/40 hover:bg-cream"
            >
              <ShoppingBag className="h-4 w-4 text-primary" />
              <span>Cart</span>
              {cartCount > 0 && (
                <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-primary px-1.5 text-[11px] font-bold text-white">
                  {cartCount}
                </span>
              )}
            </Link>

            <NotificationBell />

            {isAuthenticated && user ? (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setProfileMenuOpen((v) => !v)}
                  className="inline-flex items-center gap-2 rounded-xl bg-charcoal px-3.5 py-2 text-sm font-semibold text-white hover:bg-stone-800"
                >
                  <User className="h-4 w-4 text-primary-300" />
                  <span className="max-w-[110px] truncate">{user.name.split(' ')[0]}</span>
                  <ChevronDown className="h-3.5 w-3.5" />
                </button>

                {profileMenuOpen && (
                  <div className="absolute right-0 mt-2 w-56 rounded-2xl border border-stone-200 bg-white p-2 shadow-xl">
                    <div className="border-b border-stone-100 px-3 py-2">
                      <p className="text-sm font-semibold text-charcoal truncate">{user.name}</p>
                      <p className="text-xs text-stone-500 truncate">{user.email}</p>
                      <span className="mt-1 inline-block rounded bg-cream px-1.5 py-0.5 text-[10px] font-bold text-primary">
                        {user.role}
                      </span>
                    </div>

                    {user.role !== 'CUSTOMER' ? (
                      <Link
                        to={ROLE_HOME_ROUTES[user.role]}
                        onClick={() => setProfileMenuOpen(false)}
                        className="mt-1 flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-medium text-charcoal hover:bg-cream"
                      >
                        <LayoutDashboard className="h-4 w-4 text-primary" />
                        Go to Dashboard
                      </Link>
                    ) : (
                      <>
                        <Link
                          to="/account"
                          onClick={() => setProfileMenuOpen(false)}
                          className="mt-1 flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-medium text-charcoal hover:bg-cream"
                        >
                          <User className="h-4 w-4 text-primary" />
                          My Account
                        </Link>
                        <Link
                          to="/account/orders"
                          onClick={() => setProfileMenuOpen(false)}
                          className="flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-medium text-charcoal hover:bg-cream"
                        >
                          <Package className="h-4 w-4 text-primary" />
                          Orders
                        </Link>
                        <Link
                          to="/account/favourites"
                          onClick={() => setProfileMenuOpen(false)}
                          className="flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-medium text-charcoal hover:bg-cream"
                        >
                          <Heart className="h-4 w-4 text-primary" />
                          Favourites
                        </Link>
                      </>
                    )}

                    <button
                      type="button"
                      onClick={handleLogout}
                      className="mt-1 flex w-full items-center gap-2 rounded-xl px-3 py-2 text-sm font-medium text-danger hover:bg-red-50"
                    >
                      <LogOut className="h-4 w-4" />
                      Sign out
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <Link to="/login" className="btn-secondary px-4 py-2">
                  Sign in
                </Link>
                <Link to="/register" className="btn-primary px-4 py-2">
                  Get Started
                </Link>
              </div>
            )}
          </nav>

          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            className="inline-flex rounded-xl border border-stone-200 p-2 text-charcoal md:hidden"
            aria-label="Toggle navigation menu"
          >
            {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>

        {mobileMenuOpen && (
          <div className="border-t border-stone-200 bg-white px-4 py-4 md:hidden">
            <form onSubmit={handleSearch} className="mb-3">
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search food or restaurants..."
                className="input-field"
              />
            </form>
            <div className="flex flex-col gap-2">
              <Link
                to="/restaurants"
                onClick={() => setMobileMenuOpen(false)}
                className="rounded-xl px-3 py-2 text-sm font-medium hover:bg-cream"
              >
                Browse Restaurants
              </Link>
              <Link
                to="/cart"
                onClick={() => setMobileMenuOpen(false)}
                className="rounded-xl px-3 py-2 text-sm font-medium hover:bg-cream"
              >
                Cart
              </Link>
              {isAuthenticated && user ? (
                <>
                  <Link
                    to={user.role === 'CUSTOMER' ? '/account' : ROLE_HOME_ROUTES[user.role]}
                    onClick={() => setMobileMenuOpen(false)}
                    className="rounded-xl px-3 py-2 text-sm font-semibold text-primary hover:bg-cream"
                  >
                    {user.role === 'CUSTOMER' ? 'My Account' : 'Open Dashboard'}
                  </Link>
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="rounded-xl px-3 py-2 text-left text-sm font-semibold text-danger hover:bg-red-50"
                  >
                    Sign out
                  </button>
                </>
              ) : (
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <Link
                    to="/login"
                    onClick={() => setMobileMenuOpen(false)}
                    className="btn-secondary text-center"
                  >
                    Sign in
                  </Link>
                  <Link
                    to="/register"
                    onClick={() => setMobileMenuOpen(false)}
                    className="btn-primary text-center"
                  >
                    Sign up
                  </Link>
                </div>
              )}
            </div>
          </div>
        )}
      </header>

      <main className="flex-1">
        <Outlet />
      </main>

      <footer className="border-t border-stone-200 bg-charcoal text-stone-300">
        <div className="mx-auto grid max-w-7xl gap-8 px-4 py-12 sm:grid-cols-2 sm:px-6 lg:grid-cols-4 lg:px-8">
          <div>
            <Logo to="/" dark />
            <p className="mt-3 text-sm leading-relaxed text-stone-400">
              Connecting hungry food lovers with curated local kitchens and fast, reliable delivery partners.
            </p>
          </div>
          <div>
            <h4 className="text-sm font-semibold uppercase tracking-wider text-white">Explore</h4>
            <ul className="mt-3 space-y-2 text-sm">
              <li><Link to="/restaurants" className="hover:text-primary-300">All Restaurants</Link></li>
              <li><Link to="/search" className="hover:text-primary-300">Search Dishes</Link></li>
              <li><Link to="/about" className="hover:text-primary-300">About FoodWeb</Link></li>
              <li><Link to="/contact" className="hover:text-primary-300">Customer Support</Link></li>
            </ul>
          </div>
          <div>
            <h4 className="text-sm font-semibold uppercase tracking-wider text-white">Partner With Us</h4>
            <ul className="mt-3 space-y-2 text-sm">
              <li><Link to="/register?role=RESTAURANT" className="hover:text-primary-300">Partner Restaurant</Link></li>
              <li><Link to="/register?role=DELIVERY" className="hover:text-primary-300">Deliver with FoodWeb</Link></li>
            </ul>
          </div>
          <div>
            <h4 className="text-sm font-semibold uppercase tracking-wider text-white">Legal</h4>
            <ul className="mt-3 space-y-2 text-sm">
              <li><Link to="/privacy-policy" className="hover:text-primary-300">Privacy Policy</Link></li>
              <li><Link to="/terms" className="hover:text-primary-300">Terms of Service</Link></li>
            </ul>
          </div>
        </div>
        <div className="border-t border-stone-800 py-4 text-center text-xs text-stone-500">
          © {new Date().getFullYear()} FoodWeb Technologies. All rights reserved.
        </div>
      </footer>
    </div>
  );
}
