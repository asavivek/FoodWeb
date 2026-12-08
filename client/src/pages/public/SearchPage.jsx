import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Search, Plus } from 'lucide-react';
import { api } from '../../services/api';
import { RestaurantCard } from '../../components/customer/RestaurantCard';
import { DishCustomizationModal } from '../../components/customer/DishCustomizationModal';
import { useCartStore } from '../../store/cartStore';

export function SearchPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialQ = searchParams.get('q') || '';
  const [queryText, setQueryText] = useState(initialQ);
  const [submittedQ, setSubmittedQ] = useState(initialQ);
  const [selectedDish, setSelectedDish] = useState(null);
  const addItem = useCartStore((s) => s.addItem);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['search-catalog', submittedQ],
    queryFn: async () => {
      if (!submittedQ.trim()) return { restaurants: [], menuItems: [] };
      const res = await api.get(`/restaurants/search?q=${encodeURIComponent(submittedQ.trim())}`);
      return res.data.data;
    },
  });

  const handleSubmit = (e) => {
    e.preventDefault();
    setSubmittedQ(queryText);
    setSearchParams(queryText ? { q: queryText } : {});
  };

  const restaurants = data?.restaurants || [];
  const menuItems = data?.menuItems || [];

  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
      <form onSubmit={handleSubmit} className="mx-auto flex max-w-2xl gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400" />
          <input
            type="search"
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            placeholder="Search dishes, cuisines, or restaurants..."
            className="input-field pl-10"
          />
        </div>
        <button type="submit" className="btn-primary">
          Search
        </button>
      </form>

      {isLoading ? (
        <div className="mt-10 grid gap-6 sm:grid-cols-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-48 animate-pulse rounded-2xl bg-stone-200" />
          ))}
        </div>
      ) : isError ? (
        <div className="card-surface mt-10 p-10 text-center">
          <p className="font-semibold text-charcoal">Search failed. Please try again.</p>
          <button type="button" onClick={() => refetch()} className="btn-primary mt-4">
            Retry
          </button>
        </div>
      ) : (
        <div className="mt-10 space-y-10">
          {restaurants.length > 0 && (
            <div>
              <h2 className="font-display text-xl font-bold text-charcoal">
                Restaurants ({restaurants.length})
              </h2>
              <div className="mt-4 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
                {restaurants.map((r) => (
                  <RestaurantCard key={r._id} restaurant={r} />
                ))}
              </div>
            </div>
          )}

          {menuItems.length > 0 && (
            <div>
              <h2 className="font-display text-xl font-bold text-charcoal">
                Dishes ({menuItems.length})
              </h2>
              <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {menuItems.map((item) => (
                  <div key={item._id} className="card-surface flex items-center justify-between gap-4 p-4">
                    <div className="min-w-0">
                      <Link
                        to={`/restaurants/${item.restaurantId?.slug}`}
                        className="text-xs font-semibold text-primary hover:underline"
                      >
                        {item.restaurantId?.restaurantName}
                      </Link>
                      <h3 className="truncate font-display text-base font-bold text-charcoal">
                        {item.name}
                      </h3>
                      <p className="mt-1 text-sm font-bold text-charcoal">₹{item.price}</p>
                    </div>
                    <button
                      type="button"
                      disabled={!item.availability || item.restaurantId?.isOpen === false}
                      onClick={() => {
                        if (item.customizations?.length || item.addOns?.length) {
                          setSelectedDish(item);
                        } else {
                          addItem({ menuItem: item, restaurant: item.restaurantId, quantity: 1 });
                        }
                      }}
                      className="btn-primary shrink-0 px-3 py-2 text-xs"
                    >
                      {!item.availability ? (
                        'Sold Out'
                      ) : item.restaurantId?.isOpen === false ? (
                        'Closed'
                      ) : (
                        <>
                          <Plus className="h-3.5 w-3.5" />
                          Add
                        </>
                      )}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {submittedQ && restaurants.length === 0 && menuItems.length === 0 && (
            <div className="card-surface p-10 text-center">
              <p className="text-sm text-stone-500">
                No restaurants or dishes matched "{submittedQ}".
              </p>
            </div>
          )}
        </div>
      )}

      {selectedDish && (
        <DishCustomizationModal
          item={selectedDish}
          restaurant={selectedDish.restaurantId}
          onClose={() => setSelectedDish(null)}
          onAdd={addItem}
        />
      )}
    </div>
  );
}
