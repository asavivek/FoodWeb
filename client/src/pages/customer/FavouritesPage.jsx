import { useQuery } from '@tanstack/react-query';
import { api } from '../../services/api';
import { RestaurantCard } from '../../components/customer/RestaurantCard';

export function FavouritesPage() {
  const { data: favourites = [], isLoading } = useQuery({
    queryKey: ['favourites'],
    queryFn: async () => {
      const res = await api.get('/users/favourites');
      return res.data.data.favourites;
    },
  });

  if (isLoading) {
    return <div className="h-48 animate-pulse rounded-2xl bg-stone-200" />;
  }

  return (
    <div>
      <h2 className="font-display text-xl font-bold text-charcoal">Favourite Restaurants</h2>
      {favourites.length === 0 ? (
        <div className="card-surface mt-4 p-8 text-center text-sm text-stone-500">
          You haven't saved any favourite restaurants yet.
        </div>
      ) : (
        <div className="mt-4 grid gap-6 sm:grid-cols-2">
          {favourites.map((r) => (
            <RestaurantCard key={r._id} restaurant={r} />
          ))}
        </div>
      )}
    </div>
  );
}
