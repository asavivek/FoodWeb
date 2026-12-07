import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import {
  Search,
  ArrowRight,
  Flame,
  Star,
  Clock,
  Tag,
  Smartphone,
  Quote,
  Sparkles,
  Plus,
} from 'lucide-react';
import { api } from '../../services/api';
import { RestaurantCard } from '../../components/customer/RestaurantCard';
import { DishCustomizationModal } from '../../components/customer/DishCustomizationModal';
import { useCartStore } from '../../store/cartStore';

const CUISINE_CATEGORIES = [
  { name: 'Biryani', image: 'https://images.unsplash.com/photo-1563379091339-03b21ab4a4f8?w=300&q=80' },
  { name: 'Pizza', image: 'https://images.unsplash.com/photo-1574071318508-1cdbab80d002?w=300&q=80' },
  { name: 'North Indian', image: 'https://images.unsplash.com/photo-1603894584373-5ac82b2ae398?w=300&q=80' },
  { name: 'Healthy', image: 'https://images.unsplash.com/photo-1512621776951-a57141f2eefd?w=300&q=80' },
  { name: 'South Indian', image: 'https://images.unsplash.com/photo-1630383249896-424e482df921?w=300&q=80' },
  { name: 'Desserts', image: 'https://images.unsplash.com/photo-1551024601-bec78aea704b?w=300&q=80' },
];

const TESTIMONIALS = [
  {
    name: 'Ananya R.',
    city: 'Bengaluru',
    quote: 'Live tracking is super accurate and customizations always arrive spot-on.',
  },
  {
    name: 'Siddharth M.',
    city: 'Mumbai',
    quote: 'Cleanest ordering flow I have used. Reordering my Friday biryani takes two clicks.',
  },
  {
    name: 'Priya K.',
    city: 'Hyderabad',
    quote: 'Love discovering verified local kitchens with transparent pricing and quick Razorpay checkout.',
  },
];

export function HomePage() {
  const [searchText, setSearchText] = useState('');
  const [activeDish, setActiveDish] = useState(null);
  const addItem = useCartStore((s) => s.addItem);
  const navigate = useNavigate();

  const { data: restaurantsData, isLoading: loadingRestaurants } = useQuery({
    queryKey: ['home-restaurants'],
    queryFn: async () => {
      const res = await api.get('/restaurants?limit=6&sort=rating');
      return res.data.data.restaurants;
    },
  });

  const { data: trendingItems } = useQuery({
    queryKey: ['home-trending-items'],
    queryFn: async () => {
      const res = await api.get('/restaurants/trending-items');
      return res.data.data.items;
    },
  });

  const { data: activeCoupons } = useQuery({
    queryKey: ['home-coupons'],
    queryFn: async () => {
      const res = await api.get('/coupons/active');
      return res.data.data.coupons;
    },
  });

  const handleHeroSearch = (e) => {
    e.preventDefault();
    if (searchText.trim()) {
      navigate(`/search?q=${encodeURIComponent(searchText.trim())}`);
    } else {
      navigate('/restaurants');
    }
  };

  const handleQuickAdd = (dish) => {
    if ((dish.customizations?.length || 0) > 0 || (dish.addOns?.length || 0) > 0) {
      setActiveDish(dish);
    } else {
      addItem({
        menuItem: dish,
        restaurant: dish.restaurantId,
        quantity: 1,
      });
    }
  };

  const restaurants = restaurantsData || [];
  const topRated = [...restaurants].sort((a, b) => (b.averageRating || 0) - (a.averageRating || 0));

  return (
    <div>
      {/* Hero Banner */}
      <section className="relative overflow-hidden bg-gradient-to-br from-cream via-canvas to-white py-14 sm:py-20">
        <div className="mx-auto grid max-w-7xl items-center gap-10 px-4 sm:px-6 lg:grid-cols-2 lg:px-8">
          <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/20 bg-white px-3.5 py-1.5 text-xs font-bold uppercase tracking-wider text-primary shadow-sm">
              <Flame className="h-3.5 w-3.5" />
              Freshly Prepared • Real-Time Delivery
            </span>
            <h1 className="mt-5 font-display text-4xl font-extrabold tracking-tight text-charcoal sm:text-5xl lg:text-6xl">
              Great food from <span className="text-primary">local kitchens</span>, delivered hot.
            </h1>
            <p className="mt-4 max-w-xl text-base leading-relaxed text-stone-600 sm:text-lg">
              Browse verified restaurants, customize portions & toppings, pay seamlessly with Razorpay or COD, and watch your rider arrive live.
            </p>

            <form
              onSubmit={handleHeroSearch}
              className="mt-7 flex flex-col gap-2.5 rounded-2xl border border-stone-200 bg-white p-2 shadow-card sm:flex-row"
            >
              <div className="relative flex-1">
                <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400" />
                <input
                  type="search"
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  placeholder="Search for biryani, sourdough pizza, paneer..."
                  className="w-full rounded-xl py-2.5 pl-10 pr-4 text-sm text-charcoal placeholder:text-stone-400 focus:outline-none"
                />
              </div>
              <button type="submit" className="btn-primary px-6 py-2.5">
                Find Food
                <ArrowRight className="h-4 w-4" />
              </button>
            </form>
          </motion.div>

          <div className="relative">
            <div className="overflow-hidden rounded-3xl border border-stone-200 bg-white p-3 shadow-card-hover">
              <img
                src="https://images.unsplash.com/photo-1504674900247-0877df9cc836?w=1000&q=80"
                alt="Curated culinary spread"
                className="h-72 w-full rounded-2xl object-cover sm:h-96"
              />
            </div>
          </div>
        </div>
      </section>

      {/* Cuisine Categories */}
      <section className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-2xl font-bold text-charcoal">Explore by Cuisine</h2>
          <Link to="/restaurants" className="text-sm font-semibold text-primary hover:underline">
            View all
          </Link>
        </div>
        <div className="mt-6 grid grid-cols-3 gap-4 sm:grid-cols-6">
          {CUISINE_CATEGORIES.map((c) => (
            <Link
              key={c.name}
              to={`/restaurants?cuisine=${encodeURIComponent(c.name)}`}
              className="group flex flex-col items-center rounded-2xl border border-stone-200/80 bg-white p-3 text-center shadow-sm transition-all hover:-translate-y-1 hover:border-primary/40 hover:shadow-card"
            >
              <img
                src={c.image}
                alt={c.name}
                className="h-20 w-20 rounded-full object-cover ring-2 ring-cream transition-transform group-hover:scale-105"
              />
              <span className="mt-3 text-sm font-bold text-charcoal group-hover:text-primary">
                {c.name}
              </span>
            </Link>
          ))}
        </div>
      </section>

      {/* Special Offers */}
      {activeCoupons && activeCoupons.length > 0 && (
        <section className="bg-cream/60 py-10">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="flex items-center gap-2">
              <Tag className="h-5 w-5 text-primary" />
              <h2 className="font-display text-2xl font-bold text-charcoal">Special Offers</h2>
            </div>
            <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {activeCoupons.map((coupon) => (
                <div
                  key={coupon._id}
                  className="flex items-center justify-between rounded-2xl border border-primary/20 bg-white p-5 shadow-sm"
                >
                  <div>
                    <span className="inline-block rounded-lg bg-cream px-2.5 py-1 font-mono text-xs font-extrabold text-primary">
                      {coupon.code}
                    </span>
                    <p className="mt-2 text-sm font-semibold text-charcoal">{coupon.description}</p>
                    <p className="mt-1 text-xs text-stone-500">
                      Min order ₹{coupon.minimumOrderAmount}
                    </p>
                  </div>
                  <Sparkles className="h-8 w-8 shrink-0 text-primary/30" />
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* Popular Restaurants */}
      <section className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-display text-2xl font-bold text-charcoal">Popular Restaurants</h2>
            <p className="mt-1 text-sm text-stone-500">Top approved kitchens near you</p>
          </div>
          <Link to="/restaurants" className="btn-secondary text-xs">
            Explore All
          </Link>
        </div>

        {loadingRestaurants ? (
          <div className="mt-6 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-72 animate-pulse rounded-2xl bg-stone-200" />
            ))}
          </div>
        ) : restaurants.length === 0 ? (
          <div className="card-surface mt-6 p-10 text-center">
            <p className="text-sm text-stone-500">
              No approved restaurants available yet. Seed the database or approve a partner in Admin!
            </p>
          </div>
        ) : (
          <div className="mt-6 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {restaurants.map((r) => (
              <RestaurantCard key={r._id} restaurant={r} />
            ))}
          </div>
        )}
      </section>

      {/* Trending Food Items */}
      {trendingItems && trendingItems.length > 0 && (
        <section className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
          <h2 className="font-display text-2xl font-bold text-charcoal">Trending Dishes</h2>
          <div className="mt-6 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {trendingItems.slice(0, 8).map((dish) => (
              <div key={dish._id} className="card-surface flex flex-col overflow-hidden">
                <div className="relative h-40 bg-stone-100">
                  <img
                    src={
                      dish.image?.url ||
                      'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?w=600&q=80'
                    }
                    alt={dish.name}
                    className="h-full w-full object-cover"
                  />
                  <span
                    className={`absolute left-3 top-3 rounded px-2 py-0.5 text-[10px] font-bold text-white ${
                      dish.foodType === 'VEG' || dish.foodType === 'VEGAN'
                        ? 'bg-success'
                        : 'bg-danger'
                    }`}
                  >
                    {dish.foodType}
                  </span>
                </div>
                <div className="flex flex-1 flex-col justify-between p-4">
                  <div>
                    <Link
                      to={`/restaurants/${dish.restaurantId?.slug}`}
                      className="text-xs font-semibold text-primary hover:underline"
                    >
                      {dish.restaurantId?.restaurantName}
                    </Link>
                    <h3 className="mt-1 font-display text-base font-bold text-charcoal line-clamp-1">
                      {dish.name}
                    </h3>
                  </div>
                  <div className="mt-4 flex items-center justify-between">
                    <span className="text-base font-bold text-charcoal">₹{dish.price}</span>
                    <button
                      type="button"
                      onClick={() => handleQuickAdd(dish)}
                      className="inline-flex items-center gap-1 rounded-xl bg-cream px-3 py-1.5 text-xs font-bold text-primary hover:bg-primary hover:text-white transition-colors"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Top Rated Strip */}
      {topRated.length > 0 && (
        <section className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
          <h2 className="font-display text-2xl font-bold text-charcoal">Top-Rated Kitchens</h2>
          <div className="mt-5 grid gap-4 sm:grid-cols-3">
            {topRated.slice(0, 3).map((r) => (
              <Link
                key={r._id}
                to={`/restaurants/${r.slug}`}
                className="card-surface flex items-center gap-4 p-4 hover:border-primary/40"
              >
                <img
                  src={r.logo?.url || r.banner?.url || 'https://images.unsplash.com/photo-1555396273-367ea4eb4db5?w=300&q=80'}
                  alt={r.restaurantName}
                  className="h-16 w-16 rounded-xl object-cover"
                />
                <div className="min-w-0 flex-1">
                  <h3 className="truncate font-display text-base font-bold text-charcoal">
                    {r.restaurantName}
                  </h3>
                  <div className="mt-1 flex items-center gap-3 text-xs text-stone-500">
                    <span className="inline-flex items-center gap-1 font-bold text-success">
                      <Star className="h-3.5 w-3.5 fill-current" />
                      {r.averageRating?.toFixed(1) || '4.5'}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3.5 w-3.5" />
                      {r.estimatedDeliveryTime}m
                    </span>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* Testimonials */}
      <section className="bg-white py-14 border-y border-stone-200/80">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <h2 className="text-center font-display text-2xl font-bold text-charcoal">
            Loved by foodies across India
          </h2>
          <div className="mt-8 grid gap-6 md:grid-cols-3">
            {TESTIMONIALS.map((t) => (
              <div key={t.name} className="rounded-2xl border border-stone-200 bg-canvas p-6">
                <Quote className="h-6 w-6 text-primary/40" />
                <p className="mt-3 text-sm leading-relaxed text-stone-600">"{t.quote}"</p>
                <p className="mt-4 text-xs font-bold text-charcoal">
                  {t.name} • <span className="font-normal text-stone-500">{t.city}</span>
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* App Promotion Banner */}
      <section className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8">
        <div className="flex flex-col items-center justify-between gap-8 rounded-3xl bg-charcoal px-8 py-12 text-white md:flex-row">
          <div className="max-w-xl">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/20 px-3 py-1 text-xs font-bold text-primary-300">
              <Smartphone className="h-3.5 w-3.5" />
              Partner & Delivery Network
            </span>
            <h2 className="mt-3 font-display text-3xl font-bold">
              Grow your restaurant or earn delivering with FoodWeb
            </h2>
            <p className="mt-2 text-sm text-stone-300">
              Real-time order dashboards, instant Razorpay settlements, and flexible rider schedules.
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Link to="/register?role=RESTAURANT" className="btn-primary">
              Register Restaurant
            </Link>
            <Link to="/register?role=DELIVERY" className="btn-secondary">
              Join as Rider
            </Link>
          </div>
        </div>
      </section>

      {activeDish && (
        <DishCustomizationModal
          item={activeDish}
          restaurant={activeDish.restaurantId}
          onClose={() => setActiveDish(null)}
          onAdd={addItem}
        />
      )}
    </div>
  );
}
