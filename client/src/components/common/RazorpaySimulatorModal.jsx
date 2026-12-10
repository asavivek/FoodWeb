import { useEffect, useState } from 'react';
import { Building2, CreditCard, ShieldCheck, Smartphone, X } from 'lucide-react';

const PAYMENT_TABS = [
  { id: 'UPI', label: 'UPI', icon: Smartphone },
  { id: 'CARD', label: 'Card', icon: CreditCard },
  { id: 'NETBANKING', label: 'NetBanking', icon: Building2 },
];

const NETBANKING_BANKS = [
  { code: 'SBI', name: 'State Bank of India' },
  { code: 'HDFC', name: 'HDFC Bank' },
  { code: 'ICICI', name: 'ICICI Bank' },
];

export function RazorpaySimulatorModal({
  isOpen,
  order,
  user,
  isVerifying = false,
  onSimulateSuccess,
  onSimulateFailure,
  onDismiss,
}) {
  const [activeTab, setActiveTab] = useState('UPI');
  const [upiId, setUpiId] = useState('success@razorpay');
  const [selectedBank, setSelectedBank] = useState('SBI');

  useEffect(() => {
    if (!isOpen) return undefined;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && !isVerifying) {
        onDismiss?.();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isVerifying, onDismiss]);

  if (!isOpen || !order) return null;

  const formattedTotal = Number(order.total || 0).toFixed(2);
  const paymentMethodLabel =
    activeTab === 'UPI' ? 'UPI_SANDBOX' : activeTab === 'CARD' ? 'CARD_SANDBOX' : `NB_${selectedBank}`;

  const handleSuccessClick = () => {
    if (isVerifying) return;
    const stamp = Date.now();
    onSimulateSuccess?.({
      razorpayOrderId: `order_test_${stamp}`,
      razorpayPaymentId: `pay_test_${stamp}`,
      razorpaySignature: 'sandbox_test_signature',
      paymentMethod: paymentMethodLabel,
    });
  };

  const handleFailureClick = () => {
    if (isVerifying) return;
    onSimulateFailure?.('Simulated Razorpay payment declined in Test Sandbox mode.');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="razorpay-sandbox-title"
    >
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-2xl">
        {/* FoodWeb + Razorpay Sandbox Header */}
        <div
          className="flex items-start justify-between px-5 py-4 text-white"
          style={{ backgroundColor: '#F15A24' }}
        >
          <div>
            <div className="flex items-center gap-2">
              <span id="razorpay-sandbox-title" className="font-display text-lg font-extrabold tracking-tight">
                FoodWeb Checkout
              </span>
              <span className="rounded-full bg-amber-300 px-2 py-0.5 text-[10px] font-extrabold tracking-wide text-charcoal uppercase">
                TEST MODE
              </span>
            </div>
            <p className="mt-0.5 text-xs text-white/90">
              Order {order.orderNumber} {user?.email ? `• ${user.email}` : ''}
            </p>
          </div>
          <button
            type="button"
            disabled={isVerifying}
            onClick={() => onDismiss?.()}
            aria-label="Close payment simulator"
            className="rounded-lg p-1 text-white/90 transition hover:bg-white/15 hover:text-white disabled:opacity-50"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Amount Banner */}
        <div className="flex items-center justify-between border-b border-stone-100 bg-cream/60 px-5 py-3">
          <span className="text-xs font-semibold uppercase tracking-wide text-stone-600">
            Payable Amount
          </span>
          <span className="font-display text-xl font-extrabold text-charcoal">₹{formattedTotal}</span>
        </div>

        {/* Method Tabs */}
        <div className="p-5">
          <div className="grid grid-cols-3 gap-2 rounded-xl bg-stone-100 p-1">
            {PAYMENT_TABS.map(({ id, label, icon: Icon }) => {
              const selected = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  disabled={isVerifying}
                  onClick={() => setActiveTab(id)}
                  className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-bold transition ${
                    selected
                      ? 'bg-white text-primary shadow-sm ring-1 ring-primary/20'
                      : 'text-stone-600 hover:text-charcoal'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {label}
                </button>
              );
            })}
          </div>

          {/* Interactive Method Panels */}
          <div className="mt-4 rounded-xl border border-stone-200 bg-canvas p-4">
            {activeTab === 'UPI' && (
              <div>
                <label
                  htmlFor="sandbox-upi-input"
                  className="block text-[11px] font-bold uppercase tracking-wide text-stone-500"
                >
                  UPI ID / VPA
                </label>
                <input
                  id="sandbox-upi-input"
                  type="text"
                  value={upiId}
                  onChange={(e) => setUpiId(e.target.value)}
                  disabled={isVerifying}
                  className="input-field mt-1.5 bg-white text-sm font-medium"
                />
                <p className="mt-1.5 text-[11px] text-stone-500">
                  Pre-filled Razorpay test VPA: <span className="font-mono font-semibold">success@razorpay</span>
                </p>
              </div>
            )}

            {activeTab === 'CARD' && (
              <div className="space-y-3">
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wide text-stone-500">
                    Test Card Number
                  </label>
                  <input
                    type="text"
                    readOnly
                    value="4111 •••• •••• 1111"
                    className="input-field mt-1 bg-white font-mono text-sm font-semibold text-charcoal"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold uppercase tracking-wide text-stone-500">
                      Expiry
                    </label>
                    <input
                      type="text"
                      readOnly
                      value="12/28"
                      className="input-field mt-1 bg-white font-mono text-sm text-charcoal"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold uppercase tracking-wide text-stone-500">
                      CVV
                    </label>
                    <input
                      type="text"
                      readOnly
                      value="123"
                      className="input-field mt-1 bg-white font-mono text-sm text-charcoal"
                    />
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'NETBANKING' && (
              <div>
                <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-stone-500">
                  Select Test Bank
                </p>
                <div className="grid grid-cols-3 gap-2">
                  {NETBANKING_BANKS.map((bank) => (
                    <button
                      key={bank.code}
                      type="button"
                      disabled={isVerifying}
                      onClick={() => setSelectedBank(bank.code)}
                      className={`rounded-xl border px-3 py-2.5 text-xs font-bold transition ${
                        selectedBank === bank.code
                          ? 'border-primary bg-cream text-primary ring-1 ring-primary'
                          : 'border-stone-200 bg-white text-charcoal hover:border-stone-300'
                      }`}
                    >
                      {bank.code}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Actions */}
          <div className="mt-5 space-y-2.5">
            <button
              type="button"
              disabled={isVerifying}
              onClick={handleSuccessClick}
              className="btn-primary w-full py-3 text-sm disabled:opacity-60"
            >
              {isVerifying
                ? 'Verifying Sandbox Payment...'
                : `Pay ₹${formattedTotal} (Simulate Success)`}
            </button>
            <button
              type="button"
              disabled={isVerifying}
              onClick={handleFailureClick}
              className="w-full rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-bold text-danger transition hover:bg-red-100 disabled:opacity-50"
            >
              Simulate Failure
            </button>
          </div>

          <p className="mt-3 flex items-center justify-center gap-1.5 text-[11px] text-stone-400">
            <ShieldCheck className="h-3.5 w-3.5 text-success" />
            Test Sandbox mode — no real charges are made
          </p>
        </div>
      </div>
    </div>
  );
}
