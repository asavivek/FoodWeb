import { Link, useSearchParams } from 'react-router-dom';
import { CheckCircle2, ArrowRight } from 'lucide-react';

export function CheckoutSuccessPage() {
  const [searchParams] = useSearchParams();
  const orderId = searchParams.get('orderId');
  const orderNumber = searchParams.get('orderNumber');

  return (
    <div className="mx-auto max-w-lg px-4 py-16 text-center">
      <div className="card-surface p-8">
        <CheckCircle2 className="mx-auto h-16 w-16 text-success" />
        <h1 className="mt-4 font-display text-2xl font-extrabold text-charcoal">
          Order Confirmed!
        </h1>
        {orderNumber && (
          <p className="mt-2 inline-block rounded-xl bg-cream px-3 py-1 font-mono text-sm font-bold text-primary">
            {orderNumber}
          </p>
        )}
        <p className="mt-3 text-sm text-stone-600">
          Your order has been sent to the kitchen. Watch real-time updates as your meal is prepared and delivered.
        </p>
        <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:justify-center">
          {orderId && (
            <Link to={`/account/orders/${orderId}`} className="btn-primary">
              Track Live Order
              <ArrowRight className="h-4 w-4" />
            </Link>
          )}
          <Link to="/restaurants" className="btn-secondary">
            Browse More Food
          </Link>
        </div>
      </div>
    </div>
  );
}
