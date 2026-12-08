const STATUS_STYLES = {
  APPROVED: 'bg-green-50 text-green-700 border-green-200',
  ACTIVE: 'bg-green-50 text-green-700 border-green-200',
  DELIVERED: 'bg-green-50 text-green-700 border-green-200',
  PAID: 'bg-green-50 text-green-700 border-green-200',
  CAPTURED: 'bg-green-50 text-green-700 border-green-200',
  RESOLVED: 'bg-green-50 text-green-700 border-green-200',
  PROCESSED: 'bg-green-50 text-green-700 border-green-200',

  PENDING_APPROVAL: 'bg-amber-50 text-amber-700 border-amber-200',
  PENDING: 'bg-amber-50 text-amber-700 border-amber-200',
  ORDER_PLACED: 'bg-orange-50 text-orange-700 border-orange-200',
  RESTAURANT_ACCEPTED: 'bg-blue-50 text-blue-700 border-blue-200',
  PREPARING: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  READY_FOR_PICKUP: 'bg-purple-50 text-purple-700 border-purple-200',
  PICKED_UP: 'bg-cyan-50 text-cyan-700 border-cyan-200',
  OUT_FOR_DELIVERY: 'bg-sky-50 text-sky-700 border-sky-200',
  IN_PROGRESS: 'bg-blue-50 text-blue-700 border-blue-200',
  REFUND_PENDING: 'bg-amber-50 text-amber-700 border-amber-200',
  PARTIALLY_REFUNDED: 'bg-amber-50 text-amber-700 border-amber-200',
  PARTIALLY_PROCESSED: 'bg-amber-50 text-amber-700 border-amber-200',

  REJECTED: 'bg-red-50 text-red-700 border-red-200',
  SUSPENDED: 'bg-red-50 text-red-700 border-red-200',
  CANCELLED: 'bg-red-50 text-red-700 border-red-200',
  DELIVERY_FAILED: 'bg-red-50 text-red-700 border-red-200',
  RESTAURANT_REJECTED: 'bg-red-50 text-red-700 border-red-200',
  FAILED: 'bg-red-50 text-red-700 border-red-200',
  REFUNDED: 'bg-stone-100 text-stone-700 border-stone-200',
  CLOSED: 'bg-stone-100 text-stone-700 border-stone-200',
  OPEN: 'bg-orange-50 text-orange-700 border-orange-200',
};

export function StatusBadge({ status }) {
  const key = String(status || '').toUpperCase();
  const cls = STATUS_STYLES[key] || 'bg-stone-100 text-stone-700 border-stone-200';
  const label = key.replace(/_/g, ' ');
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold tracking-wide ${cls}`}
    >
      {label}
    </span>
  );
}
