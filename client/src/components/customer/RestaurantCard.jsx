import { Link } from 'react-router-dom';
import { Star, Clock, Bike, Sparkles } from 'lucide-react';

export function RestaurantCard({ restaurant }) {
  const imageUrl =
    restaurant.banner?.url ||
    restaurant.logo?.url ||
    'https://images.unsplash.com/photo-1517248135467-4c7edcad34c4?w=800&q=80';

  return (
    <Link
      to={`/restaurants/${restaurant.slug}`}
      className="card-surface group overflow-hidden transition-all duration-200 hover:-translate-y-1 hover:shadow-card-hover"
    >
      <div className="relative h-48 overflow-hidden bg-stone-100">
        <img
          src={imageUrl}
          alt={restaurant.restaurantName}
          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
          loading="lazy"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-transparent" />

        {restaurant.promoTag && (
          <span className="absolute left-3 top-3 inline-flex items-center gap-1 rounded-lg bg-primary px-2.5 py-1 text-xs font-bold text-white shadow">
            <Sparkles className="h-3 w-3" />
            {restaurant.promoTag}
          </span>
        )}

        {!restaurant.isOpen && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/55">
            <span className="rounded-full bg-white px-4 py-1.5 text-xs font-bold uppercase tracking-wider text-charcoal">
              Currently Closed
            </span>
          </div>
        )}

        <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between text-white">
          <span className="inline-flex items-center gap-1 rounded-lg bg-black/65 px-2 py-1 text-xs font-semibold backdrop-blur-sm">
            <Clock className="h-3.5 w-3.5 text-primary-300" />
            {restaurant.estimatedDeliveryTime || 30} mins
          </span>
          {restaurant.isPureVeg && (
            <span className="rounded-lg bg-success px-2 py-0.5 text-[11px] font-bold">
              PURE VEG
            </span>
          )}
        </div>
      </div>

      <div className="p-4">
        <div className="flex items-start justify-between gap-2">
          <h3 className="truncate font-display text-lg font-bold text-charcoal group-hover:text-primary">
            {restaurant.restaurantName}
          </h3>
          <span className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-green-50 px-2 py-0.5 text-xs font-bold text-success border border-green-200">
            <Star className="h-3.5 w-3.5 fill-current" />
            {restaurant.averageRating ? restaurant.averageRating.toFixed(1) : 'New'}
          </span>
        </div>

        <p className="mt-1 truncate text-xs text-stone-500">
          {(restaurant.cuisineTypes || []).join(' • ') || 'Multi-cuisine'}
        </p>

        <div className="mt-3 flex items-center justify-between border-t border-stone-100 pt-3 text-xs font-medium text-stone-600">
          <span>₹{restaurant.priceForTwo || 400} for two</span>
          <span className="inline-flex items-center gap-1">
            <Bike className="h-3.5 w-3.5 text-primary" />
            {restaurant.deliverySettings?.baseFee === 0
              ? 'Free delivery'
              : `₹${restaurant.deliverySettings?.baseFee ?? 30} delivery`}
          </span>
        </div>
      </div>
    </Link>
  );
}
