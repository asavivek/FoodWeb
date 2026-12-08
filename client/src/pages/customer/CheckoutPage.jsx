import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { MapPin, CreditCard, Banknote, ShieldCheck, ArrowRight, AlertTriangle } from 'lucide-react';
import { api, getApiErrorMessage } from '../../services/api';
import { useCartStore } from '../../store/cartStore';
import { useAuthStore } from '../../store/authStore';

function generateIdempotencyKey() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `fw-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function loadRazorpayScript() {
  return new Promise((resolve) => {
    if (window.Razorpay) return resolve(true);
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

export function CheckoutPage() {
  const { cart, fetchCart } = useCartStore();
  const { user } = useAuthStore();
  const navigate = useNavigate();

  const [selectedAddressId, setSelectedAddressId] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('COD');
  const [specialInstructions, setSpecialInstructions] = useState('');
  const [placing, setPlacing] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState(() => generateIdempotencyKey());

  const {
    data: addresses = [],
    isLoading: loadingAddr,
    isError: addrError,
    refetch: refetchAddr,
  } = useQuery({
    queryKey: ['addresses'],
    queryFn: async () => {
      const res = await api.get('/users/addresses');
      return res.data.data.addresses;
    },
  });

  const { data: payConfig } = useQuery({
    queryKey: ['payment-config'],
    queryFn: async () => {
      const res = await api.get('/payments/config-status');
      return res.data.data;
    },
  });

  useEffect(() => {
    if (addresses.length > 0 && !selectedAddressId) {
      const def = addresses.find((a) => a.isDefault) || addresses[0];
      setSelectedAddressId(def._id);
    }
  }, [addresses, selectedAddressId]);

  useEffect(() => {
    setIdempotencyKey(generateIdempotencyKey());
  }, [cart?.subtotal, cart?.items?.length, selectedAddressId, paymentMethod]);

  const hasUnavailableItems = (cart?.items || []).some((item) => item.availability === false);
  const minOrder = cart?.restaurant?.minimumOrder || 0;
  const belowMinOrder = minOrder > 0 && (cart?.subtotal || 0) < minOrder;

  const handlePlaceOrder = async () => {
    if (placing) return;
    if (!selectedAddressId) {
      toast.error('Please select or add a delivery address.');
      return;
    }
    if (hasUnavailableItems) {
      toast.error('Remove out-of-stock items from your cart before placing the order.');
      return;
    }
    if (belowMinOrder) {
      toast.error(`Minimum order amount is ₹${minOrder}.`);
      return;
    }

    setPlacing(true);
    try {
      const orderRes = await api.post('/orders', {
        addressId: selectedAddressId,
        paymentMethod,
        specialInstructions,
        idempotencyKey,
      });
      const order = orderRes.data.data.order;

      if (paymentMethod === 'COD') {
        await fetchCart();
        toast.success('Order placed successfully!');
        navigate(`/checkout/success?orderId=${order._id}&orderNumber=${order.orderNumber}`);
        return;
      }

      // Razorpay Flow
      const loaded = await loadRazorpayScript();
      if (!loaded) {
        toast.error('Failed to load Razorpay Checkout SDK.');
        navigate(`/account/orders/${order._id}`);
        return;
      }

      const payOrderRes = await api.post('/payments/create-order', { orderId: order._id });
      const { razorpayOrderId, amount, currency, keyId } = payOrderRes.data.data;

      const options = {
        key: keyId || import.meta.env.VITE_RAZORPAY_KEY_ID,
        amount,
        currency,
        name: 'FoodWeb',
        description: `Order ${order.orderNumber}`,
        order_id: razorpayOrderId,
        prefill: {
          name: user?.name,
          email: user?.email,
          contact: user?.phone,
        },
        theme: { color: '#F15A24' },
        handler: async (response) => {
          try {
            await api.post('/payments/verify', {
              orderId: order._id,
              razorpayOrderId: response.razorpay_order_id,
              razorpayPaymentId: response.razorpay_payment_id,
              razorpaySignature: response.razorpay_signature,
            });
            await fetchCart();
            toast.success('Payment verified and order confirmed!');
            navigate(`/checkout/success?orderId=${order._id}&orderNumber=${order.orderNumber}`);
          } catch (verifyErr) {
            toast.error(getApiErrorMessage(verifyErr, 'Payment verification failed'));
            navigate(`/account/orders/${order._id}`);
          }
        },
        modal: {
          ondismiss: () => {
            toast.error('Payment cancelled. You can retry from My Orders.');
            navigate(`/account/orders/${order._id}`);
          },
        },
      };

      const rzp = new window.Razorpay(options);
      rzp.open();
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Unable to place order'));
    } finally {
      setPlacing(false);
    }
  };

  if (!cart?.items || cart.items.length === 0) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center">
        <div className="card-surface p-8">
          <h1 className="font-display text-xl font-bold">Your cart is empty</h1>
          <Link to="/restaurants" className="btn-primary mt-5 inline-flex">
            Browse Restaurants
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:px-8">
      <h1 className="font-display text-3xl font-bold text-charcoal">Secure Checkout</h1>
      <div className="mt-8 grid gap-8 lg:grid-cols-12">
        <div className="space-y-6 lg:col-span-7">
          {/* Delivery Address */}
          <div className="card-surface p-6">
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-2 font-display text-lg font-bold text-charcoal">
                <MapPin className="h-5 w-5 text-primary" />
                Delivery Address
              </h2>
              <Link to="/account/addresses" className="text-xs font-bold text-primary hover:underline">
                + Manage Addresses
              </Link>
            </div>

            {loadingAddr ? (
              <div className="mt-4 h-24 animate-pulse rounded-xl bg-stone-200" />
            ) : addrError ? (
              <div className="mt-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-danger">
                Could not load your saved addresses.{' '}
                <button type="button" onClick={() => refetchAddr()} className="font-bold underline">
                  Retry
                </button>
              </div>
            ) : addresses.length === 0 ? (
              <div className="mt-4 rounded-xl border border-dashed border-stone-300 p-4 text-sm text-stone-500">
                No saved addresses.{' '}
                <Link to="/account/addresses" className="font-bold text-primary underline">
                  Add a delivery address
                </Link>{' '}
                to proceed.
              </div>
            ) : (
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                {addresses.map((addr) => (
                  <button
                    key={addr._id}
                    type="button"
                    onClick={() => setSelectedAddressId(addr._id)}
                    className={`rounded-xl border p-4 text-left transition-all ${
                      selectedAddressId === addr._id
                        ? 'border-primary bg-cream/60 ring-1 ring-primary'
                        : 'border-stone-200 hover:border-stone-300'
                    }`}
                  >
                    <p className="text-xs font-bold uppercase text-primary">{addr.label}</p>
                    <p className="mt-1 text-sm font-bold text-charcoal">{addr.recipientName}</p>
                    <p className="mt-0.5 text-xs text-stone-600">{addr.addressLine}</p>
                    <p className="text-xs text-stone-500">
                      {addr.city}, {addr.postalCode}
                    </p>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Payment Method */}
          <div className="card-surface p-6">
            <h2 className="font-display text-lg font-bold text-charcoal">Payment Method</h2>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => setPaymentMethod('COD')}
                className={`flex items-center gap-3 rounded-xl border p-4 text-left ${
                  paymentMethod === 'COD'
                    ? 'border-primary bg-cream/60 ring-1 ring-primary'
                    : 'border-stone-200'
                }`}
              >
                <Banknote className="h-6 w-6 text-primary" />
                <div>
                  <p className="text-sm font-bold text-charcoal">Cash on Delivery</p>
                  <p className="text-xs text-stone-500">Pay when your order arrives</p>
                </div>
              </button>

              <button
                type="button"
                disabled={!payConfig?.razorpayConfigured}
                onClick={() => setPaymentMethod('RAZORPAY')}
                className={`flex items-center gap-3 rounded-xl border p-4 text-left disabled:cursor-not-allowed disabled:opacity-55 ${
                  paymentMethod === 'RAZORPAY'
                    ? 'border-primary bg-cream/60 ring-1 ring-primary'
                    : 'border-stone-200'
                }`}
              >
                <CreditCard className="h-6 w-6 text-primary" />
                <div>
                  <p className="text-sm font-bold text-charcoal">Razorpay Online</p>
                  <p className="text-xs text-stone-500">
                    {payConfig?.razorpayConfigured
                      ? 'UPI, Cards, Net Banking'
                      : 'Requires Razorpay API keys'}
                  </p>
                </div>
              </button>
            </div>
          </div>

          {/* Delivery Notes */}
          <div className="card-surface p-6">
            <label className="mb-1.5 block text-xs font-bold uppercase text-stone-600">
              Delivery Instructions (Optional)
            </label>
            <input
              value={specialInstructions}
              onChange={(e) => setSpecialInstructions(e.target.value)}
              placeholder="e.g. Ring the doorbell, leave with security..."
              className="input-field"
            />
          </div>
        </div>

        {/* Summary */}
        <div className="lg:col-span-5">
          <div className="card-surface p-6">
            <h2 className="font-display text-lg font-bold text-charcoal">Order Summary</h2>
            <p className="text-xs font-semibold text-primary">{cart.restaurant?.restaurantName}</p>
            <div className="mt-4 max-h-56 space-y-2 overflow-y-auto border-b border-stone-100 pb-4">
              {cart.items.map((item) => (
                <div key={item._id} className="flex justify-between text-sm">
                  <span className="text-stone-700">
                    {item.quantity}x {item.name}
                  </span>
                  <span className="font-semibold">₹{item.lineTotal?.toFixed(2)}</span>
                </div>
              ))}
            </div>

            <div className="mt-4 space-y-2 text-sm">
              <div className="flex justify-between text-stone-600">
                <span>Subtotal</span>
                <span>₹{cart.subtotal?.toFixed(2)}</span>
              </div>
              {cart.discount > 0 && (
                <div className="flex justify-between text-success font-semibold">
                  <span>Discount ({cart.appliedCoupon})</span>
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
                <span>GST (5%)</span>
                <span>₹{cart.tax?.toFixed(2)}</span>
              </div>
              <div className="flex justify-between border-t border-stone-200 pt-3 text-base font-extrabold text-charcoal">
                <span>Total Payable</span>
                <span>₹{cart.total?.toFixed(2)}</span>
              </div>
            </div>

            {(hasUnavailableItems || belowMinOrder) && (
              <div className="mt-4 flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-medium text-amber-800">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>
                  {hasUnavailableItems
                    ? 'Cart contains out-of-stock items. Return to cart to remove them.'
                    : `Minimum order for this restaurant is ₹${minOrder}.`}
                </span>
              </div>
            )}

            <button
              type="button"
              disabled={placing || !selectedAddressId || hasUnavailableItems || belowMinOrder}
              onClick={handlePlaceOrder}
              className="btn-primary mt-6 w-full py-3.5"
            >
              {placing ? 'Processing...' : `Place Order • ₹${cart.total?.toFixed(2)}`}
              <ArrowRight className="h-4 w-4" />
            </button>

            <p className="mt-3 flex items-center justify-center gap-1.5 text-[11px] text-stone-400">
              <ShieldCheck className="h-3.5 w-3.5 text-success" />
              Server-verified pricing & encrypted checkout
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
