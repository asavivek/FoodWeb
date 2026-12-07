export function AboutPage() {
  return (
    <div className="mx-auto max-w-4xl px-4 py-14 sm:px-6">
      <h1 className="font-display text-3xl font-bold text-charcoal">About FoodWeb</h1>
      <p className="mt-4 leading-relaxed text-stone-600">
        FoodWeb is a full-stack commerce and logistics platform connecting food lovers with approved local restaurants and verified delivery partners.
      </p>
    </div>
  );
}

export function PrivacyPolicyPage() {
  return (
    <div className="mx-auto max-w-4xl px-4 py-14 sm:px-6">
      <h1 className="font-display text-3xl font-bold text-charcoal">Privacy Policy</h1>
      <p className="mt-4 leading-relaxed text-stone-600">
        FoodWeb collects only the account, address, and order details necessary to fulfill your food orders securely. Payment credentials are processed exclusively via Razorpay.
      </p>
    </div>
  );
}

export function TermsPage() {
  return (
    <div className="mx-auto max-w-4xl px-4 py-14 sm:px-6">
      <h1 className="font-display text-3xl font-bold text-charcoal">Terms of Service</h1>
      <p className="mt-4 leading-relaxed text-stone-600">
        By placing an order through FoodWeb, you agree to accurate delivery address submission and timely payment settlement for online or Cash on Delivery orders.
      </p>
    </div>
  );
}
