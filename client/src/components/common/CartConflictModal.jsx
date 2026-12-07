import { AlertTriangle } from 'lucide-react';
import { useCartStore } from '../../store/cartStore';

export function CartConflictModal() {
  const { conflictModal, closeConflictModal, confirmReplaceCart } = useCartStore();

  if (!conflictModal.open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-charcoal/60 p-4 backdrop-blur-sm">
      <div className="card-surface w-full max-w-md p-6">
        <div className="flex items-start gap-3">
          <div className="rounded-xl bg-amber-100 p-2.5 text-amber-700">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <div>
            <h3 className="font-display text-lg font-bold text-charcoal">
              Replace items in cart?
            </h3>
            <p className="mt-1.5 text-sm text-stone-600">
              Your cart currently has items from another restaurant. Adding this item from{' '}
              <span className="font-semibold text-charcoal">
                {conflictModal.pendingRestaurant?.restaurantName}
              </span>{' '}
              will clear your previous cart.
            </p>
          </div>
        </div>
        <div className="mt-6 flex justify-end gap-3">
          <button type="button" onClick={closeConflictModal} className="btn-secondary">
            Keep Existing Cart
          </button>
          <button type="button" onClick={confirmReplaceCart} className="btn-primary">
            Yes, Start Fresh
          </button>
        </div>
      </div>
    </div>
  );
}
