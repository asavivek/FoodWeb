import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { SlidersHorizontal, Search } from 'lucide-react';
import { api } from '../../services/api';
import { RestaurantCard } from '../../components/customer/RestaurantCard';

const CUISINES = ['', 'North Indian', 'Biryani', 'Italian', 'Pizza', 'Healthy', 'South Indian', 'Desserts'];

export function RestaurantsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [q, setQ] = useState(searchParams.get('q') || '');
  const [cuisine, setCuisine] = useState(searchParams.get('cuisine') || '');
  const [pureVeg, setPureVeg] = useState(searchParams.get('pureVeg') === 'true');
  const [minRating, setMinRating] = useState(searchParams.get('minRating') || '');
  const [maxPrice, setMaxPrice] = useState(searchParams.get('maxPrice') || '');
  const [maxDeliveryTime, setMaxDeliveryTime] = useState(searchParams.get('maxDeliveryTime') || '');
  const [sort, setSort] = useState(searchParams.get('sort') || 'rating');
  const [page, setPage] = useState(1);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['restaurants', { q, cuisine, pureVeg, minRating, maxPrice, maxDeliveryTime, sort, page }],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (q) params.set('q', q);
      if (cuisine) params.set('cuisine', cuisine);
      if (pureVeg) params.set('pureVeg', 'true');
      if (minRating) params.set('minRating', minRating);
      if (maxPrice) params.set('maxPrice', maxPrice);
      if (maxDeliveryTime) params.set('maxDeliveryTime', maxDeliveryTime);
      params.set('sort', sort);
      params.set('page', String(page));
      params.set('limit', '9');
      const res = await api.get(`/restaurants?${params.toString()}`);
      return res.data;
    },
  });

  const restaurants = data?.data?.restaurants || [];
  const meta = data?.meta || { page: 1, totalPages: 1, total: 0 };

  const resetFilters = () => {
    setQ('');
    setCuisine('');
    setPureVeg(false);
    setMinRating('');
    setMaxPrice('');
    setMaxDeliveryTime('');
    setSort('rating');
    setPage(1);
    setSearchParams({});
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
      <div className="flex flex-col justify-between gap-4 border-b border-stone-200 pb-6 md:flex-row md:items-end">
        <div>
          <h1 className="font-display text-3xl font-bold text-charcoal">All Restaurants</h1>
          <p className="mt-1 text-sm text-stone-500">
            Showing {meta.total} verified kitchens ready to cook
          </p>
        </div>

        <div className="relative w-full md:w-80">
          <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400" />
          <input
            type="search"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
            placeholder="Search restaurant or dish..."
            className="input-field pl-10"
          />
        </div>
      </div>

      {/* Filter Bar */}
      <div className="mt-6 flex flex-wrap items-center gap-3 rounded-2xl border border-stone-200 bg-white p-4">
        <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase text-stone-500">
          <SlidersHorizontal className="h-4 w-4 text-primary" />
          Filters
        </span>

        <select
          value={cuisine}
          onChange={(e) => {
            setCuisine(e.target.value);
            setPage(1);
          }}
          className="rounded-xl border border-stone-200 bg-canvas px-3 py-2 text-xs font-semibold"
        >
          <option value="">All Cuisines</option>
          {CUISINES.filter(Boolean).map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>

        <button
          type="button"
          onClick={() => {
            setPureVeg((v) => !v);
            setPage(1);
          }}
          className={`rounded-xl border px-3 py-2 text-xs font-bold transition-colors ${
            pureVeg
              ? 'border-success bg-green-50 text-success'
              : 'border-stone-200 bg-canvas text-stone-600'
          }`}
        >
          Pure Veg Only
        </button>

        <select
          value={minRating}
          onChange={(e) => {
            setMinRating(e.target.value);
            setPage(1);
          }}
          className="rounded-xl border border-stone-200 bg-canvas px-3 py-2 text-xs font-semibold"
        >
          <option value="">Any Rating</option>
          <option value="4.5">4.5+ Stars</option>
          <option value="4.0">4.0+ Stars</option>
          <option value="3.5">3.5+ Stars</option>
        </select>

        <select
          value={maxPrice}
          onChange={(e) => {
            setMaxPrice(e.target.value);
            setPage(1);
          }}
          className="rounded-xl border border-stone-200 bg-canvas px-3 py-2 text-xs font-semibold"
        >
          <option value="">Any Budget</option>
          <option value="450">Under ₹450 for two</option>
          <option value="600">Under ₹600 for two</option>
          <option value="800">Under ₹800 for two</option>
        </select>

        <select
          value={maxDeliveryTime}
          onChange={(e) => {
            setMaxDeliveryTime(e.target.value);
            setPage(1);
          }}
          className="rounded-xl border border-stone-200 bg-canvas px-3 py-2 text-xs font-semibold"
        >
          <option value="">Any Speed</option>
          <option value="25">Under 25 mins</option>
          <option value="35">Under 35 mins</option>
        </select>

        <select
          value={sort}
          onChange={(e) => setSort(e.target.value)}
          className="ml-auto rounded-xl border border-stone-200 bg-canvas px-3 py-2 text-xs font-semibold"
        >
          <option value="rating">Top Rated</option>
          <option value="deliveryTime">Fastest Delivery</option>
          <option value="priceLow">Price: Low to High</option>
          <option value="priceHigh">Price: High to Low</option>
        </select>

        <button
          type="button"
          onClick={resetFilters}
          className="text-xs font-semibold text-primary hover:underline"
        >
          Reset
        </button>
      </div>

      {isLoading ? (
        <div className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <div key={i} className="h-72 animate-pulse rounded-2xl bg-stone-200" />
          ))}
        </div>
      ) : isError ? (
        <div className="card-surface mt-8 p-12 text-center">
          <h3 className="font-display text-lg font-bold text-charcoal">Unable to load restaurants</h3>
          <p className="mt-1 text-sm text-stone-500">Please check your connection and try again.</p>
          <button type="button" onClick={() => refetch()} className="btn-primary mt-5">
            Retry
          </button>
        </div>
      ) : restaurants.length === 0 ? (
        <div className="card-surface mt-8 p-12 text-center">
          <h3 className="font-display text-lg font-bold text-charcoal">No matching restaurants</h3>
          <p className="mt-1 text-sm text-stone-500">Try clearing a filter or searching another cuisine.</p>
          <button type="button" onClick={resetFilters} className="btn-primary mt-5">
            Clear All Filters
          </button>
        </div>
      ) : (
        <>
          <div className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {restaurants.map((r) => (
              <RestaurantCard key={r._id} restaurant={r} />
            ))}
          </div>

          {meta.totalPages > 1 && (
            <div className="mt-10 flex items-center justify-center gap-3">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
                className="btn-secondary px-4 py-2 text-xs"
              >
                Previous
              </button>
              <span className="text-sm font-semibold text-stone-600">
                Page {meta.page} of {meta.totalPages}
              </span>
              <button
                type="button"
                disabled={page >= meta.totalPages}
                onClick={() => setPage((p) => p + 1)}
                className="btn-secondary px-4 py-2 text-xs"
              >
                Next
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
