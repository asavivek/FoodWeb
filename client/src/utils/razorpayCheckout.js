import { api, getApiErrorMessage } from '../services/api';

export function loadRazorpayScript() {
  return new Promise((resolve) => {
    if (window.Razorpay) return resolve(true);
    const existing = document.querySelector('script[src="https://checkout.razorpay.com/v1/checkout.js"]');
    if (existing) {
      existing.addEventListener('load', () => resolve(Boolean(window.Razorpay)), { once: true });
      existing.addEventListener('error', () => resolve(false), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

/**
 * Initiates or resumes Razorpay checkout for an existing server-side order.
 */
export async function launchRazorpayCheckoutForOrder({
  order,
  user,
  onSuccess,
  onVerifyingChange,
  onError,
  onDismiss,
}) {
  const loaded = await loadRazorpayScript();
  if (!loaded || !window.Razorpay) {
    onError?.('Failed to load Razorpay Checkout SDK.');
    return false;
  }

  const payOrderRes = await api.post('/payments/create-order', { orderId: order._id });
  const { razorpayOrderId, amount, currency, keyId } = payOrderRes.data.data;

  const options = {
    key: keyId || import.meta.env.VITE_RAZORPAY_KEY_ID,
    amount,
    currency: currency || 'INR',
    name: 'FoodWeb',
    description: `Order ${order.orderNumber}`,
    order_id: razorpayOrderId,
    prefill: {
      name: user?.name || '',
      email: user?.email || '',
      contact: user?.phone || '',
    },
    theme: { color: '#F15A24' },
    handler: async (response) => {
      onVerifyingChange?.(true);
      try {
        await api.post('/payments/verify', {
          orderId: order._id,
          razorpayOrderId: response.razorpay_order_id,
          razorpayPaymentId: response.razorpay_payment_id,
          razorpaySignature: response.razorpay_signature,
        });
        await onSuccess?.(order);
      } catch (verifyErr) {
        onError?.(getApiErrorMessage(verifyErr, 'Payment verification failed.'));
      } finally {
        onVerifyingChange?.(false);
      }
    },
    modal: {
      ondismiss: () => {
        onDismiss?.(order);
      },
    },
  };

  const rzp = new window.Razorpay(options);
  if (typeof rzp.on === 'function') {
    rzp.on('payment.failed', (failureEvent) => {
      const desc =
        failureEvent?.error?.description ||
        failureEvent?.error?.reason ||
        'Payment failed. Please retry.';
      onError?.(desc);
    });
  }
  rzp.open();
  return true;
}
