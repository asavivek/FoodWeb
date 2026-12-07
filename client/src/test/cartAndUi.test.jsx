import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { RestaurantCard } from '../components/customer/RestaurantCard';
import { CartConflictModal } from '../components/common/CartConflictModal';
import { useCartStore } from '../store/cartStore';
import { useAuthStore } from '../store/authStore';

describe('Phase 2-4 Frontend Components & Cart Store', () => {
  beforeEach(() => {
    localStorage.clear();
    useAuthStore.setState({ isAuthenticated: false, user: null, isInitialized: true });
    useCartStore.setState({
      cart: { restaurant: null, items: [], subtotal: 0, total: 0 },
      conflictModal: { open: false, pendingPayload: null, pendingRestaurant: null },
    });
  });

  it('renders RestaurantCard with rating, cuisines, delivery time and promo badge', () => {
    render(
      <MemoryRouter>
        <RestaurantCard
          restaurant={{
            _id: 'r1',
            restaurantName: 'Spice Garden Kitchen',
            slug: 'spice-garden-kitchen',
            cuisineTypes: ['North Indian', 'Biryani'],
            averageRating: 4.7,
            estimatedDeliveryTime: 25,
            priceForTwo: 500,
            isOpen: true,
            promoTag: '20% OFF',
          }}
        />
      </MemoryRouter>
    );

    expect(screen.getByText('Spice Garden Kitchen')).toBeInTheDocument();
    expect(screen.getByText('4.7')).toBeInTheDocument();
    expect(screen.getByText('25 mins')).toBeInTheDocument();
    expect(screen.getByText('20% OFF')).toBeInTheDocument();
  });

  it('enforces single-restaurant rule in guest cart and triggers confirmation modal', async () => {
    const store = useCartStore.getState();

    await store.addItem({
      menuItem: { _id: 'm1', name: 'Biryani', price: 300, foodType: 'NON_VEG' },
      restaurant: { _id: 'rest1', restaurantName: 'Kitchen A', slug: 'kitchen-a' },
      quantity: 1,
    });
    expect(useCartStore.getState().cart.items.length).toBe(1);

    // Add from different restaurant -> triggers conflictModal
    await store.addItem({
      menuItem: { _id: 'm2', name: 'Pizza', price: 400, foodType: 'VEG' },
      restaurant: { _id: 'rest2', restaurantName: 'Kitchen B', slug: 'kitchen-b' },
      quantity: 1,
    });
    expect(useCartStore.getState().conflictModal.open).toBe(true);

    render(<CartConflictModal />);
    expect(screen.getByText(/Replace items in cart\?/i)).toBeInTheDocument();
    fireEvent.click(screen.getByText(/Yes, Start Fresh/i));
    // Wait a tick for async confirmReplaceCart
    await new Promise((r) => setTimeout(r, 20));
    expect(useCartStore.getState().cart.restaurant._id).toBe('rest2');
    expect(useCartStore.getState().cart.items[0].name).toBe('Pizza');
  });
});
