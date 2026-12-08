import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { Star, Clock, MapPin, Heart, Plus, ShoppingBag, Search } from 'lucide-react';
import { api, getApiErrorMessage } from '../../services/api';
import { useAuthStore } from '../../store/authStore';
import { useCartStore } from '../../store/cartStore';
import { DishCustomizationModal } from '../../components/customer/DishCustomizationModal';

export function RestaurantDetailPage() {
  const { slug } = useParams();
  const { isAuthenticated, user, refreshMe } = useAuthStore();
  const { cart, addItem } = useCartStore();
  const queryClient = useQueryClient();

  const [foodFilter, setFoodFilter] = useState('ALL');
  const [dishSearch, setDishSearch] = useState('');
  const [selectedDish, setSelectedDish] = useState(null);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['restaurant-detail', slug],
    queryFn: async () => {
      const res = await api.get(`/restaurants/${slug}`);
      return res.data.data;
    },
  });

  const favMutation = useMutation({
    mutationFn: async (restaurantId) => {
      const res = await api.post(`/users/favourites/${restaurantId}`);
      return res.data.data;
    },
    onSuccess: async (result) => {
      toast.success(result.isFavourite ? 'Saved to favourites' : 'Removed from favourites');
      await refreshMe();
      queryClient.invalidateQueries({ queryKey: ['favourites'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  if (isLoading) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-10">
        <div className="h-64 animate-pulse rounded-3xl bg-stone-200" />
        <div className="mt-6 h-40 animate-pulse rounded-2xl bg-stone-200" />
      </div>
    );
  }

  if (error || !data?.restaurant) {
    const isNotFound = error?.response?.status === 404 || (!error && !data?.restaurant);
    return (
      <div className="mx-auto max-w-2xl px-4 py-16 text-center">
        <h1 className="font-display text-2xl font-bold text-charcoal">
          {isNotFound ? 'Restaurant not found' : 'Unable to load restaurant'}
        </h1>
        <p className="mt-2 text-sm text-stone-500">
          {isNotFound
            ? 'It may be closed or awaiting approval.'
            : 'Please check your connection and try again.'}
        </p>
        <div className="mt-6 flex justify-center gap-3">
          {!isNotFound && (
            <button type="button" onClick={() => refetch()} className="btn-primary">
              Retry
            </button>
          )}
          <Link to="/restaurants" className={isNotFound ? 'btn-primary' : 'btn-secondary'}>
            Browse Restaurants
          </Link>
        </div>
      </div>
    );
  }

  const { restaurant, categories, menuItems, reviews } = data;
  const canOrderFromRestaurant = restaurant.isOpen && restaurant.isDeliveryAvailable !== false;
  const isFav = (user?.favourites || []).some((id) => id === restaurant._id);

  const filteredItems = (menuItems || []).filter((item) => {
    if (foodFilter === 'VEG' && !['VEG', 'VEGAN'].includes(item.foodType)) return false;
    if (foodFilter === 'NON_VEG' && !['NON_VEG', 'EGG'].includes(item.foodType)) return false;
    if (dishSearch && !item.name.toLowerCase().includes(dishSearch.toLowerCase())) return false;
    return true;
  });

  const handleAddClick = (item) => {
    if ((item.customizations?.length || 0) > 0 || (item.addOns?.length || 0) > 0) {
      setSelectedDish(item);
    } else {
      addItem({ menuItem: item, restaurant, quantity: 1 });
    }
  };

  return (
    <div className="pb-24">
      {/* Restaurant Hero */}
      <div className="bg-charcoal text-white">
        <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
          <div className="grid items-center gap-6 md:grid-cols-12">
            <div className="md:col-span-4">
              <img
                src={
                  restaurant.banner?.url ||
                  restaurant.logo?.url ||
                  'https://images.unsplash.com/photo-1517248135467-4c7edcad34c4?w=800&q=80'
                }
                alt={restaurant.restaurantName}
                className="h-48 w-full rounded-2xl object-cover shadow-lg"
              />
            </div>
            <div className="md:col-span-8">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <h1 className="font-display text-3xl font-extrabold">{restaurant.restaurantName}</h1>
                  <p className="mt-1 text-sm text-stone-300">
                    {(restaurant.cuisineTypes || []).join(' • ')}
                  </p>
                </div>
                {isAuthenticated && user?.role === 'CUSTOMER' && (
                  <button
                    type="button"
                    onClick={() => favMutation.mutate(restaurant._id)}
                    className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-bold transition-colors ${
                      isFav
                        ? 'border-primary bg-primary text-white'
                        : 'border-stone-600 bg-stone-800 text-stone-200 hover:border-primary'
                    }`}
                  >
                    <Heart className={`h-4 w-4 ${isFav ? 'fill-current' : ''}`} />
                    {isFav ? 'Favourited' : 'Save'}
                  </button>
                )}
              </div>

              <p className="mt-3 max-w-2xl text-sm text-stone-300">{restaurant.description}</p>

              <div className="mt-5 flex flex-wrap gap-4 text-xs font-semibold">
                <span className="inline-flex items-center gap-1 rounded-lg bg-stone-800 px-3 py-1.5 text-green-400">
                  <Star className="h-4 w-4 fill-current" />
                  {restaurant.averageRating?.toFixed(1) || 'New'} ({restaurant.totalReviews || 0} reviews)
                </span>
                <span className="inline-flex items-center gap-1 rounded-lg bg-stone-800 px-3 py-1.5">
                  <Clock className="h-4 w-4 text-primary-300" />
                  {restaurant.estimatedDeliveryTime} mins delivery
                </span>
                <span className="inline-flex items-center gap-1 rounded-lg bg-stone-800 px-3 py-1.5">
                  <MapPin className="h-4 w-4 text-primary-300" />
                  {restaurant.address?.addressLine}, {restaurant.address?.city}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Menu Controls */}
      <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        {!canOrderFromRestaurant && (
          <div className="mb-6 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-800">
            This kitchen is currently closed or has paused deliveries. Ordering is temporarily unavailable.
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-stone-200 pb-4">
          <div className="flex items-center gap-2">
            {['ALL', 'VEG', 'NON_VEG'].map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setFoodFilter(f)}
                className={`rounded-xl px-4 py-2 text-xs font-bold transition-colors ${
                  foodFilter === f
                    ? 'bg-primary text-white'
                    : 'border border-stone-200 bg-white text-stone-600 hover:bg-cream'
                }`}
              >
                {f === 'ALL' ? 'All Items' : f === 'VEG' ? 'Veg Only' : 'Non-Veg'}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400" />
            <input
              type="search"
              value={dishSearch}
              onChange={(e) => setDishSearch(e.target.value)}
              placeholder="Search in menu..."
              className="input-field pl-9 py-2"
            />
          </div>
        </div>

        {/* Categorized Menu */}
        <div className="mt-8 space-y-10">
          {(categories || []).map((cat) => {
            const catItems = filteredItems.filter(
              (m) => m.categoryId === cat._id || m.categoryId?._id === cat._id
            );
            if (catItems.length === 0) return null;

            return (
              <div key={cat._id}>
                <h2 className="font-display text-xl font-bold text-charcoal">{cat.name}</h2>
                {cat.description && <p className="text-xs text-stone-500">{cat.description}</p>}

                <div className="mt-4 grid gap-4 md:grid-cols-2">
                  {catItems.map((item) => (
                    <div
                      key={item._id}
                      className={`card-surface flex justify-between gap-4 p-4 ${
                        !item.availability ? 'opacity-60' : ''
                      }`}
                    >
                      <div className="flex flex-1 flex-col justify-between">
                        <div>
                          <div className="flex items-center gap-2">
                            <span
                              className={`inline-block h-3 w-3 rounded-sm border-2 ${
                                ['VEG', 'VEGAN'].includes(item.foodType)
                                  ? 'border-success bg-success/20'
                                  : 'border-danger bg-danger/20'
                              }`}
                            />
                            {item.isBestseller && (
                              <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                                BESTSELLER
                              </span>
                            )}
                          </div>
                          <h3 className="mt-1 font-display text-base font-bold text-charcoal">
                            {item.name}
                          </h3>
                          <p className="mt-0.5 text-sm font-bold text-charcoal">₹{item.price}</p>
                          <p className="mt-1.5 text-xs leading-relaxed text-stone-500 line-clamp-2">
                            {item.description}
                          </p>
                        </div>
                        {(item.customizations?.length > 0 || item.addOns?.length > 0) && (
                          <span className="mt-2 text-[11px] font-medium text-stone-400">
                            Customizable
                          </span>
                        )}
                      </div>

                      <div className="flex w-28 shrink-0 flex-col items-center justify-between gap-2">
                        <img
                          src={
                            item.image?.url ||
                            'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?w=400&q=80'
                          }
                          alt={item.name}
                          className="h-24 w-28 rounded-xl object-cover"
                        />
                        <button
                          type="button"
                          disabled={!item.availability || !canOrderFromRestaurant}
                          onClick={() => handleAddClick(item)}
                          className="btn-primary w-full py-1.5 text-xs"
                        >
                          {!item.availability ? (
                            'Sold Out'
                          ) : !canOrderFromRestaurant ? (
                            'Closed'
                          ) : (
                            <>
                              <Plus className="h-3.5 w-3.5" />
                              Add
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>

        {/* Reviews */}
        {reviews && reviews.length > 0 && (
          <div className="mt-14 border-t border-stone-200 pt-8">
            <h2 className="font-display text-xl font-bold text-charcoal">Customer Reviews</h2>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              {reviews.map((rev) => (
                <div key={rev._id} className="card-surface p-4">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-bold text-charcoal">
                      {rev.customerId?.name || 'Customer'}
                    </span>
                    <span className="inline-flex items-center gap-1 rounded bg-green-50 px-2 py-0.5 text-xs font-bold text-success">
                      <Star className="h-3 w-3 fill-current" />
                      {rev.rating}
                    </span>
                  </div>
                  {rev.comment && <p className="mt-2 text-sm text-stone-600">{rev.comment}</p>}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Floating Cart Bar */}
      {cart?.items?.length > 0 && (
        <div className="fixed inset-x-0 bottom-4 z-30 mx-auto max-w-xl px-4">
          <Link
            to="/cart"
            className="flex items-center justify-between rounded-2xl bg-primary px-5 py-3.5 text-white shadow-xl transition-transform hover:scale-[1.01]"
          >
            <div>
              <p className="text-xs font-semibold opacity-90">
                {cart.items.reduce((s, i) => s + i.quantity, 0)} items • ₹{cart.subtotal}
              </p>
              <p className="text-sm font-bold">{cart.restaurant?.restaurantName}</p>
            </div>
            <span className="inline-flex items-center gap-2 rounded-xl bg-white/20 px-4 py-2 text-sm font-bold">
              View Cart
              <ShoppingBag className="h-4 w-4" />
            </span>
          </Link>
        </div>
      )}

      {selectedDish && (
        <DishCustomizationModal
          item={selectedDish}
          restaurant={restaurant}
          onClose={() => setSelectedDish(null)}
          onAdd={addItem}
        />
      )}
    </div>
  );
}
