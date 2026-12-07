import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { Minus, Plus, Trash2, ShoppingBag, Tag, ArrowRight, X } from 'lucide-react';
import { useCartStore } from '../../store/cartStore';
import { useAuthStore } from '../../store/authStore';
import { getApiErrorMessage } from '../../services/api';

export function CartPage() {
  const { cart, updateQuantity, removeItem, clearCart, applyCoupon, removeCoupon } = useCartStore();
  const { isAuthenticated } = useAuthStore();
  const [couponInput, setCouponInput] = useState('');
  const [applying, setApplying] = useState(false);
  const navigate = useNavigate();

  const handleApplyCoupon = async (e) => {
    e.preventDefault();
    if (!isAuthenticated) {
      toast.error('Please sign in to apply promo coupons.');
      navigate('/login');
      return;
    }
    if (!couponInput.trim()) return;
    setApplying(true);
    try {
      await applyCoupon(couponInput.trim());
      setCouponInput('');
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Invalid coupon'));
    } finally {
      setApplying(false);
    }
  };

  if (!cart?.items || cart.items.length === 0) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16 text-center">
        <div className="card-surface p-10">
          <ShoppingBag className="mx-auto h-14 w-14 text-stone-300" />
          <h1 className="mt-4 font-display text-2xl font-bold text-charcoal">Your cart is empty</h1>
          <p className="mt-2 text-sm text-stone-500">
            Looks like you haven't added any dishes yet. Explore curated kitchens nearby!
          </p>
          <Link to="/restaurants" className="btn-primary mt-6 inline-flex">
            Browse Restaurants
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:px-8">
      <div className="flex items-center justify-between border-b border-stone-200 pb-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-charcoal">Your Order Cart</h1>
          {cart.restaurant && (
            <Link
              to={`/restaurants/${cart.restaurant.slug}`}
              className="text-sm font-semibold text-primary hover:underline"
            >
              Ordering from {cart.restaurant.restaurantName}
            </Link>
          )}
        </div>
        <button
          type="button"
          onClick={clearCart}
          className="text-xs font-semibold text-danger hover:underline"
        >
          Clear Cart
        </button>
      </div>

      <div className="mt-8 grid gap-8 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-7">
          {cart.items.map((item) => (
            <div key={item._id} className="card-surface flex items-start justify-between gap-4 p-4">
              <div className="flex gap-3.5">
                <img
                  src={item.image || 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?w=200&q=80'}
                  alt={item.name}
                  className="h-16 w-16 rounded-xl object-cover"
                />
                <div>
                  <h3 className="font-display text-base font-bold text-charcoal">{item.name}</h3>
                  <p className="text-xs font-semibold text-stone-500">₹{item.unitPrice} each</p>
                  {item.selectedCustomizations?.length > 0 && (
                    <p className="mt-1 text-xs text-stone-500">
                      {item.selectedCustomizations.map((c) => `${c.groupName}: ${c.optionName}`).join(' • ')}
                    </p>
                  )}
                  {item.selectedAddOns?.length > 0 && (
                    <p className="text-xs text-stone-500">
                      Add-ons: {item.selectedAddOns.map((a) => a.name).join(', ')}
                    </p>
                  )}
                  {item.specialInstructions && (
                    <p className="mt-1 text-xs italic text-stone-400">
                      Note: {item.specialInstructions}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex flex-col items-end gap-2">
                <div className="flex items-center gap-2 rounded-xl border border-stone-200 bg-canvas px-1.5 py-1">
                  <button
                    type="button"
                    onClick={() => updateQuantity(item._id, item.quantity - 1)}
                    className="rounded-lg p-1 hover:bg-white"
                    aria-label="Decrease quantity"
                  >
                    <Minus className="h-3.5 w-3.5" />
                  </button>
                  <span className="w-5 text-center text-xs font-bold">{item.quantity}</span>
                  <button
                    type="button"
                    onClick={() => updateQuantity(item._id, item.quantity + 1)}
                    className="rounded-lg p-1 hover:bg-white"
                    aria-label="Increase quantity"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-sm font-bold text-charcoal">
                    ₹{(item.lineTotal ?? item.unitPrice * item.quantity).toFixed(2)}
                  </span>
                  <button
                    type="button"
                    onClick={() => removeItem(item._id)}
                    className="text-stone-400 hover:text-danger"
                    aria-label="Remove item"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>

        <div className="space-y-4 lg:col-span-5">
          {/* Coupon Box */}
          <div className="card-surface p-5">
            <h3 className="flex items-center gap-2 font-display text-base font-bold text-charcoal">
              <Tag className="h-4 w-4 text-primary" />
              Promo Code
            </h3>
            {cart.appliedCoupon ? (
              <div className="mt-3 flex items-center justify-between rounded-xl border border-success/30 bg-green-50 px-3.5 py-2.5 text-sm">
                <span className="font-bold text-success">
                  {cart.appliedCoupon} applied (-₹{cart.discount})
                </span>
                <button
                  type="button"
                  onClick={removeCoupon}
                  className="text-stone-500 hover:text-danger"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <form onSubmit={handleApplyCoupon} className="mt-3 flex gap-2">
                <input
                  type="text"
                  value={couponInput}
                  onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                  placeholder="Enter code (e.g. WELCOME50)"
                  className="input-field uppercase"
                />
                <button type="submit" disabled={applying} className="btn-secondary shrink-0">
                  {applying ? '...' : 'Apply'}
                </button>
              </form>
            )}
          </div>

          {/* Bill Summary */}
          <div className="card-surface p-6">
            <h3 className="font-display text-lg font-bold text-charcoal">Bill Details</h3>
            <div className="mt-4 space-y-2.5 text-sm">
              <div className="flex justify-between text-stone-600">
                <span>Item Subtotal</span>
                <span>₹{cart.subtotal?.toFixed(2)}</span>
              </div>
              {cart.discount > 0 && (
                <div className="flex justify-between font-semibold text-success">
                  <span>Coupon Discount</span>
                  <span>-₹{cart.discount?.toFixed(2)}</span>
                </div>
              )}
              <div className="flex justify-between text-stone-600">
                <span>Delivery Fee</span>
                <span>{cart.deliveryFee === 0 ? 'FREE' : `₹${cart.deliveryFee?.toFixed(2)}`}</span>
              </div>
              <div className="flex justify-between text-stone-600">
                <span>Platform Fee</span>
                <span>₹{cart.platformFee?.toFixed(2)}</span>
              </div>
              <div className="flex justify-between text-stone-600">
                <span>Taxes & GST (5%)</span>
                <span>₹{cart.tax?.toFixed(2)}</span>
              </div>
              <div className="flex justify-between border-t border-stone-200 pt-3 text-base font-extrabold text-charcoal">
                <span>To Pay</span>
                <span>₹{cart.total?.toFixed(2)}</span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => navigate(isAuthenticated ? '/checkout' : '/login')}
              className="btn-primary mt-6 w-full py-3"
            >
              {isAuthenticated ? 'Proceed to Checkout' : 'Sign In to Checkout'}
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
