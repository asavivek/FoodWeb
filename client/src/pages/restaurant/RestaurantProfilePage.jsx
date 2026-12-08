import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { api, getApiErrorMessage } from '../../services/api';
import { useAuthStore } from '../../store/authStore';
import { ImageUploader } from '../../components/common/ImageUploader';
import { StatusBadge } from '../../components/common/StatusBadge';

export function RestaurantProfilePage() {
  const queryClient = useQueryClient();
  const refreshMe = useAuthStore((s) => s.refreshMe);

  const { data: restaurant, isLoading, isError, refetch } = useQuery({
    queryKey: ['my-restaurant'],
    queryFn: async () => {
      const res = await api.get('/restaurants/me/profile');
      return res.data.data.restaurant;
    },
  });

  const [form, setForm] = useState({
    restaurantName: '',
    description: '',
    phone: '',
    cuisineTypes: '',
    promoTag: '',
    addressLine: '',
    city: '',
    state: '',
    postalCode: '',
    openTime: '09:00',
    closeTime: '23:00',
    minimumOrder: 99,
    estimatedDeliveryTime: 30,
    priceForTwo: 400,
    isPureVeg: false,
    isOpen: false,
    isDeliveryAvailable: true,
    baseFee: 30,
    freeDeliveryAbove: 499,
    logo: { url: '', publicId: '' },
    banner: { url: '', publicId: '' },
  });

  useEffect(() => {
    if (restaurant) {
      setForm({
        restaurantName: restaurant.restaurantName || '',
        description: restaurant.description || '',
        phone: restaurant.phone || '',
        cuisineTypes: (restaurant.cuisineTypes || []).join(', '),
        promoTag: restaurant.promoTag || '',
        addressLine: restaurant.address?.addressLine || '',
        city: restaurant.address?.city || '',
        state: restaurant.address?.state || '',
        postalCode: restaurant.address?.postalCode || '',
        openTime: restaurant.operatingHours?.openTime || '09:00',
        closeTime: restaurant.operatingHours?.closeTime || '23:00',
        minimumOrder: restaurant.minimumOrder ?? 99,
        estimatedDeliveryTime: restaurant.estimatedDeliveryTime ?? 30,
        priceForTwo: restaurant.priceForTwo ?? 400,
        isPureVeg: Boolean(restaurant.isPureVeg),
        isOpen: restaurant.approvalStatus === 'APPROVED' ? Boolean(restaurant.isOpen) : false,
        isDeliveryAvailable: restaurant.isDeliveryAvailable ?? true,
        baseFee: restaurant.deliverySettings?.baseFee ?? 30,
        freeDeliveryAbove: restaurant.deliverySettings?.freeDeliveryAbove ?? 499,
        logo: restaurant.logo || { url: '', publicId: '' },
        banner: restaurant.banner || { url: '', publicId: '' },
      });
    }
  }, [restaurant]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        restaurantName: form.restaurantName,
        description: form.description,
        phone: form.phone,
        cuisineTypes: form.cuisineTypes.split(',').map((s) => s.trim()).filter(Boolean),
        promoTag: form.promoTag,
        address: {
          addressLine: form.addressLine,
          city: form.city,
          state: form.state,
          postalCode: form.postalCode,
        },
        operatingHours: { openTime: form.openTime, closeTime: form.closeTime },
        minimumOrder: Number(form.minimumOrder),
        estimatedDeliveryTime: Number(form.estimatedDeliveryTime),
        priceForTwo: Number(form.priceForTwo),
        isPureVeg: form.isPureVeg,
        ...(restaurant?.approvalStatus === 'APPROVED'
          ? { isOpen: form.isOpen, isDeliveryAvailable: form.isDeliveryAvailable }
          : {}),
        deliverySettings: {
          baseFee: Number(form.baseFee),
          freeDeliveryAbove: Number(form.freeDeliveryAbove),
        },
        logo: form.logo,
        banner: form.banner,
      };
      if (restaurant?._id) {
        return api.patch(`/restaurants/${restaurant._id}`, payload);
      }
      return api.post('/restaurants', payload);
    },
    onSuccess: async () => {
      toast.success('Restaurant profile saved!');
      await refreshMe();
      queryClient.invalidateQueries({ queryKey: ['my-restaurant'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  if (isLoading) return <div className="h-64 animate-pulse rounded-2xl bg-stone-200" />;
  if (isError) {
    return (
      <div className="card-surface p-8 text-center">
        <p className="font-semibold text-charcoal">Could not load your restaurant profile.</p>
        <button type="button" onClick={() => refetch()} className="btn-primary mt-4">
          Retry
        </button>
      </div>
    );
  }

  const isApproved = restaurant?.approvalStatus === 'APPROVED';
  const isBlockedStatus = ['SUSPENDED', 'REJECTED'].includes(restaurant?.approvalStatus);

  return (
    <div className="card-surface max-w-4xl p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-100 pb-4">
        <div>
          <h2 className="font-display text-xl font-bold text-charcoal">Restaurant Profile</h2>
          <p className="text-sm text-stone-500">Manage branding, address, hours and availability</p>
        </div>
        <StatusBadge status={restaurant?.approvalStatus || 'PENDING_APPROVAL'} />
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          saveMutation.mutate();
        }}
        className="mt-6 space-y-5"
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <ImageUploader
            label="Restaurant Logo"
            value={form.logo}
            onChange={(logo) => setForm({ ...form, logo })}
            folder="foodweb/logos"
          />
          <ImageUploader
            label="Restaurant Banner"
            value={form.banner}
            onChange={(banner) => setForm({ ...form, banner })}
            folder="foodweb/banners"
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-semibold uppercase text-stone-600">
              Restaurant Name
            </label>
            <input
              value={form.restaurantName}
              onChange={(e) => setForm({ ...form, restaurantName: e.target.value })}
              className="input-field"
              required
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold uppercase text-stone-600">
              Cuisine Types (comma separated)
            </label>
            <input
              value={form.cuisineTypes}
              onChange={(e) => setForm({ ...form, cuisineTypes: e.target.value })}
              className="input-field"
              placeholder="North Indian, Biryani, Chinese"
            />
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-semibold uppercase text-stone-600">
              Kitchen Phone
            </label>
            <input
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              placeholder="+91 9876543210"
              className="input-field"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold uppercase text-stone-600">
              Promo Tag (Optional)
            </label>
            <input
              value={form.promoTag}
              onChange={(e) => setForm({ ...form, promoTag: e.target.value })}
              placeholder="e.g. 20% OFF, Woodfired"
              className="input-field"
              maxLength={60}
            />
          </div>
        </div>

        <div>
          <label className="mb-1 block text-xs font-semibold uppercase text-stone-600">
            Description
          </label>
          <textarea
            rows={3}
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
            className="input-field"
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-5">
          <input
            placeholder="Address Line *"
            value={form.addressLine}
            onChange={(e) => setForm({ ...form, addressLine: e.target.value })}
            className="input-field sm:col-span-2"
            required
          />
          <input
            placeholder="City *"
            value={form.city}
            onChange={(e) => setForm({ ...form, city: e.target.value })}
            className="input-field"
            required
          />
          <input
            placeholder="State *"
            value={form.state}
            onChange={(e) => setForm({ ...form, state: e.target.value })}
            className="input-field"
            required
          />
          <input
            placeholder="Postal Code *"
            value={form.postalCode}
            onChange={(e) => setForm({ ...form, postalCode: e.target.value })}
            className="input-field"
            required
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-6">
          <div>
            <label className="mb-1 block text-xs font-semibold uppercase text-stone-600">Opens</label>
            <input
              type="time"
              value={form.openTime}
              onChange={(e) => setForm({ ...form, openTime: e.target.value })}
              className="input-field"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold uppercase text-stone-600">Closes</label>
            <input
              type="time"
              value={form.closeTime}
              onChange={(e) => setForm({ ...form, closeTime: e.target.value })}
              className="input-field"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold uppercase text-stone-600">Min Order (₹)</label>
            <input
              type="number"
              min="0"
              value={form.minimumOrder}
              onChange={(e) => setForm({ ...form, minimumOrder: e.target.value })}
              className="input-field"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold uppercase text-stone-600">ETA (mins)</label>
            <input
              type="number"
              min="5"
              max="180"
              value={form.estimatedDeliveryTime}
              onChange={(e) => setForm({ ...form, estimatedDeliveryTime: e.target.value })}
              className="input-field"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold uppercase text-stone-600">Delivery Fee (₹)</label>
            <input
              type="number"
              min="0"
              value={form.baseFee}
              onChange={(e) => setForm({ ...form, baseFee: e.target.value })}
              className="input-field"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold uppercase text-stone-600">Free Above (₹)</label>
            <input
              type="number"
              min="0"
              value={form.freeDeliveryAbove}
              onChange={(e) => setForm({ ...form, freeDeliveryAbove: e.target.value })}
              className="input-field"
            />
          </div>
        </div>

        <div className="space-y-2 rounded-xl bg-canvas p-4 text-sm font-medium">
          <div className="flex flex-wrap gap-6">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={form.isOpen}
                disabled={!isApproved}
                onChange={(e) => setForm({ ...form, isOpen: e.target.checked })}
              />
              Accepting Orders (Open)
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={form.isDeliveryAvailable}
                disabled={!isApproved}
                onChange={(e) => setForm({ ...form, isDeliveryAvailable: e.target.checked })}
              />
              Delivery Available
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={form.isPureVeg}
                onChange={(e) => setForm({ ...form, isPureVeg: e.target.checked })}
              />
              Pure Vegetarian Kitchen
            </label>
          </div>
          {!isApproved && (
            <p className="text-xs text-amber-700">
              Live Open &amp; Delivery toggles unlock after an administrator approves your restaurant.
            </p>
          )}
        </div>

        <button
          type="submit"
          disabled={saveMutation.isPending || isBlockedStatus}
          className="btn-primary disabled:cursor-not-allowed disabled:opacity-55"
        >
          {saveMutation.isPending
            ? 'Saving...'
            : isBlockedStatus
              ? `Account ${restaurant?.approvalStatus}`
              : 'Save Restaurant Profile'}
        </button>
      </form>
    </div>
  );
}
