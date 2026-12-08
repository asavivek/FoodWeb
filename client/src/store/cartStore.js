import { create } from 'zustand';
import toast from 'react-hot-toast';
import { api, getApiErrorMessage } from '../services/api';
import { useAuthStore } from './authStore';

const GUEST_CART_KEY = 'foodweb_guest_cart_v1';

function loadGuestCart() {
  try {
    const raw = localStorage.getItem(GUEST_CART_KEY);
    if (!raw) return { restaurant: null, items: [], subtotal: 0, total: 0 };
    return JSON.parse(raw);
  } catch {
    return { restaurant: null, items: [], subtotal: 0, total: 0 };
  }
}

function saveGuestCart(cart) {
  try {
    localStorage.setItem(GUEST_CART_KEY, JSON.stringify(cart));
  } catch {
    // Ignore storage errors
  }
}

function computeGuestTotals(items, restaurant = null) {
  const subtotal = Math.round(items.reduce((sum, i) => sum + i.unitPrice * i.quantity, 0) * 100) / 100;
  const tax = Math.round(subtotal * 0.05 * 100) / 100;
  const baseFee = restaurant?.deliverySettings?.baseFee ?? 35;
  const freeAbove = restaurant?.deliverySettings?.freeDeliveryAbove ?? 499;
  const deliveryFee = subtotal === 0 ? 0 : subtotal >= freeAbove ? 0 : baseFee;
  const platformFee = subtotal === 0 ? 0 : 5;
  const total = Math.round((subtotal + tax + deliveryFee + platformFee) * 100) / 100;
  return { subtotal, discount: 0, tax, deliveryFee, platformFee, total };
}

export const useCartStore = create((set, get) => ({
  cart: {
    restaurant: null,
    items: [],
    subtotal: 0,
    discount: 0,
    appliedCoupon: null,
    tax: 0,
    deliveryFee: 0,
    platformFee: 0,
    total: 0,
  },
  isLoading: false,
  conflictModal: {
    open: false,
    pendingPayload: null,
    pendingRestaurant: null,
  },

  closeConflictModal: () =>
    set({ conflictModal: { open: false, pendingPayload: null, pendingRestaurant: null } }),

  fetchCart: async () => {
    const { isAuthenticated, user } = useAuthStore.getState();
    if (!isAuthenticated || user?.role !== 'CUSTOMER') {
      const guest = loadGuestCart();
      set({ cart: { ...guest, ...computeGuestTotals(guest.items || [], guest.restaurant) } });
      return;
    }

    set({ isLoading: true });
    try {
      // Sync guest cart items if any exist when logging in
      const guest = loadGuestCart();
      const res = await api.get('/cart');
      let serverCart = res.data.data.cart;

      if (guest.items?.length > 0 && (!serverCart.items || serverCart.items.length === 0)) {
        let skipped = 0;
        for (const gi of guest.items) {
          try {
            await api.post('/cart/items', {
              menuItemId: gi.menuItemId,
              quantity: gi.quantity,
              selectedCustomizations: gi.selectedCustomizations || [],
              selectedAddOns: gi.selectedAddOns || [],
              specialInstructions: gi.specialInstructions || '',
              replaceCart: false,
            });
          } catch {
            skipped += 1;
          }
        }
        localStorage.removeItem(GUEST_CART_KEY);
        if (skipped > 0) {
          toast.error(`${skipped} item(s) could not be synced because they are unavailable.`);
        }
        const synced = await api.get('/cart');
        serverCart = synced.data.data.cart;
      } else if (guest.items?.length > 0 && serverCart.items?.length > 0) {
        // Avoid leaving orphaned guest cart items after signing into an account with an active cart
        localStorage.removeItem(GUEST_CART_KEY);
      }

      set({ cart: serverCart, isLoading: false });
    } catch {
      set({ isLoading: false });
    }
  },

  addItem: async ({
    menuItem,
    restaurant,
    quantity = 1,
    selectedCustomizations = [],
    selectedAddOns = [],
    specialInstructions = '',
    replaceCart = false,
  }) => {
    const { isAuthenticated, user } = useAuthStore.getState();

    if (isAuthenticated && user?.role && user.role !== 'CUSTOMER') {
      toast.error('Only customer accounts can place food orders.');
      return false;
    }

    if (!isAuthenticated) {
      const current = get().cart;
      if (
        current.items?.length > 0 &&
        current.restaurant?._id &&
        current.restaurant._id !== restaurant._id &&
        !replaceCart
      ) {
        set({
          conflictModal: {
            open: true,
            pendingPayload: {
              menuItem,
              restaurant,
              quantity,
              selectedCustomizations,
              selectedAddOns,
              specialInstructions,
            },
            pendingRestaurant: restaurant,
          },
        });
        return false;
      }

      const unitDelta =
        selectedCustomizations.reduce((s, c) => s + (c.priceDelta || 0), 0) +
        selectedAddOns.reduce((s, a) => s + (a.price || 0), 0);
      const unitPrice = menuItem.price + unitDelta;

      const baseItems = replaceCart ? [] : [...(current.items || [])];
      const newItem = {
        _id: `guest-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        menuItemId: menuItem._id,
        name: menuItem.name,
        image: menuItem.image?.url || '',
        foodType: menuItem.foodType,
        basePrice: menuItem.price,
        quantity,
        selectedCustomizations,
        selectedAddOns,
        specialInstructions,
        unitPrice,
        lineTotal: unitPrice * quantity,
      };
      baseItems.push(newItem);
      const restaurantMeta = {
        _id: restaurant._id,
        restaurantName: restaurant.restaurantName,
        slug: restaurant.slug,
        deliverySettings: restaurant.deliverySettings,
        minimumOrder: restaurant.minimumOrder,
      };
      const nextCart = {
        restaurant: restaurantMeta,
        items: baseItems,
        ...computeGuestTotals(baseItems, restaurantMeta),
      };
      saveGuestCart(nextCart);
      set({ cart: nextCart });
      toast.success(`Added ${menuItem.name} to cart`);
      return true;
    }

    try {
      const res = await api.post('/cart/items', {
        menuItemId: menuItem._id,
        quantity,
        selectedCustomizations: selectedCustomizations.map((c) => ({
          groupName: c.groupName,
          optionName: c.optionName,
        })),
        selectedAddOns: selectedAddOns.map((a) => ({ name: a.name })),
        specialInstructions,
        replaceCart,
      });
      set({ cart: res.data.data.cart });
      toast.success(`Added ${menuItem.name} to cart`);
      return true;
    } catch (err) {
      if (err?.response?.status === 409 && err?.response?.data?.code === 'DIFFERENT_RESTAURANT') {
        set({
          conflictModal: {
            open: true,
            pendingPayload: {
              menuItem,
              restaurant,
              quantity,
              selectedCustomizations,
              selectedAddOns,
              specialInstructions,
            },
            pendingRestaurant: restaurant,
          },
        });
        return false;
      }
      toast.error(getApiErrorMessage(err, 'Could not add item to cart'));
      return false;
    }
  },

  confirmReplaceCart: async () => {
    const { pendingPayload } = get().conflictModal;
    get().closeConflictModal();
    if (!pendingPayload) return;
    await get().addItem({ ...pendingPayload, replaceCart: true });
  },

  updateQuantity: async (itemId, quantity) => {
    const { isAuthenticated } = useAuthStore.getState();
    if (!isAuthenticated) {
      const current = get().cart;
      const items =
        quantity <= 0
          ? current.items.filter((i) => i._id !== itemId)
          : current.items.map((i) =>
              i._id === itemId ? { ...i, quantity, lineTotal: i.unitPrice * quantity } : i
            );
      const nextCart = {
        restaurant: items.length > 0 ? current.restaurant : null,
        items,
        ...computeGuestTotals(items, items.length > 0 ? current.restaurant : null),
      };
      saveGuestCart(nextCart);
      set({ cart: nextCart });
      return;
    }

    try {
      const res = await api.patch(`/cart/items/${itemId}`, { quantity });
      set({ cart: res.data.data.cart });
    } catch (err) {
      toast.error(getApiErrorMessage(err));
    }
  },

  removeItem: async (itemId) => {
    return get().updateQuantity(itemId, 0);
  },

  clearCart: async () => {
    const { isAuthenticated } = useAuthStore.getState();
    if (!isAuthenticated) {
      localStorage.removeItem(GUEST_CART_KEY);
      set({
        cart: {
          restaurant: null,
          items: [],
          subtotal: 0,
          discount: 0,
          appliedCoupon: null,
          tax: 0,
          deliveryFee: 0,
          platformFee: 0,
          total: 0,
        },
      });
      return;
    }
    const res = await api.delete('/cart');
    set({ cart: res.data.data.cart });
  },

  applyCoupon: async (code) => {
    const res = await api.post('/cart/coupon', { code });
    set({ cart: res.data.data.cart });
    toast.success(res.data.message);
  },

  removeCoupon: async () => {
    const res = await api.delete('/cart/coupon');
    set({ cart: res.data.data.cart });
    toast.success('Coupon removed');
  },
}));
