import { useState } from 'react';
import { X, Plus, Minus } from 'lucide-react';

export function DishCustomizationModal({ item, restaurant, onClose, onAdd }) {
  const [selectedCustomizations, setSelectedCustomizations] = useState(() => {
    const initial = {};
    (item.customizations || []).forEach((group) => {
      if (group.required && group.options?.length > 0) {
        initial[group.groupName] = [group.options[0]];
      } else {
        initial[group.groupName] = [];
      }
    });
    return initial;
  });

  const [selectedAddOns, setSelectedAddOns] = useState([]);
  const [specialInstructions, setSpecialInstructions] = useState('');
  const [quantity, setQuantity] = useState(1);

  const toggleOption = (group, option) => {
    setSelectedCustomizations((prev) => {
      const current = prev[group.groupName] || [];
      const exists = current.some((o) => o.name === option.name);
      if (group.maxSelections === 1) {
        return { ...prev, [group.groupName]: exists && !group.required ? [] : [option] };
      }
      if (exists) {
        return { ...prev, [group.groupName]: current.filter((o) => o.name !== option.name) };
      }
      if (current.length >= (group.maxSelections || 1)) return prev;
      return { ...prev, [group.groupName]: [...current, option] };
    });
  };

  const toggleAddOn = (addOn) => {
    setSelectedAddOns((prev) =>
      prev.some((a) => a.name === addOn.name)
        ? prev.filter((a) => a.name !== addOn.name)
        : [...prev, addOn]
    );
  };

  const flattenedCustomizations = Object.entries(selectedCustomizations).flatMap(
    ([groupName, opts]) =>
      opts.map((o) => ({
        groupName,
        optionName: o.name,
        priceDelta: o.priceDelta || 0,
      }))
  );

  const unitPrice =
    item.price +
    flattenedCustomizations.reduce((s, c) => s + (c.priceDelta || 0), 0) +
    selectedAddOns.reduce((s, a) => s + (a.price || 0), 0);

  const handleConfirm = async () => {
    await onAdd({
      menuItem: item,
      restaurant,
      quantity,
      selectedCustomizations: flattenedCustomizations,
      selectedAddOns,
      specialInstructions,
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-charcoal/60 p-0 sm:items-center sm:p-4 backdrop-blur-sm">
      <div className="card-surface max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-b-none p-6 sm:rounded-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-stone-100 pb-4">
          <div>
            <span className="text-[11px] font-bold uppercase tracking-wider text-primary">
              {item.foodType}
            </span>
            <h3 className="font-display text-xl font-bold text-charcoal">{item.name}</h3>
            <p className="mt-1 text-xs text-stone-500">{item.description}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-1.5 text-stone-400 hover:bg-stone-100 hover:text-charcoal"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-4 space-y-5">
          {(item.customizations || []).map((group) => (
            <div key={group.groupName} className="space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-bold text-charcoal">{group.groupName}</h4>
                <span className="text-xs font-medium text-stone-500">
                  {group.required ? 'Required' : 'Optional'} • Max {group.maxSelections || 1}
                </span>
              </div>
              <div className="space-y-2">
                {group.options.map((opt) => {
                  const active = (selectedCustomizations[group.groupName] || []).some(
                    (o) => o.name === opt.name
                  );
                  return (
                    <button
                      key={opt.name}
                      type="button"
                      onClick={() => toggleOption(group, opt)}
                      className={`flex w-full items-center justify-between rounded-xl border px-3.5 py-2.5 text-sm transition-colors ${
                        active
                          ? 'border-primary bg-cream font-semibold text-primary'
                          : 'border-stone-200 bg-white text-charcoal hover:bg-stone-50'
                      }`}
                    >
                      <span>{opt.name}</span>
                      <span>{opt.priceDelta > 0 ? `+₹${opt.priceDelta}` : 'Included'}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}

          {(item.addOns || []).length > 0 && (
            <div className="space-y-2">
              <h4 className="text-sm font-bold text-charcoal">Add-ons & Extras</h4>
              <div className="space-y-2">
                {item.addOns.map((addOn) => {
                  const active = selectedAddOns.some((a) => a.name === addOn.name);
                  return (
                    <button
                      key={addOn.name}
                      type="button"
                      onClick={() => toggleAddOn(addOn)}
                      className={`flex w-full items-center justify-between rounded-xl border px-3.5 py-2.5 text-sm transition-colors ${
                        active
                          ? 'border-primary bg-cream font-semibold text-primary'
                          : 'border-stone-200 bg-white text-charcoal hover:bg-stone-50'
                      }`}
                    >
                      <span>{addOn.name}</span>
                      <span>+₹{addOn.price}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div>
            <label className="mb-1.5 block text-xs font-semibold uppercase text-stone-500">
              Special Cooking Instructions
            </label>
            <input
              type="text"
              value={specialInstructions}
              onChange={(e) => setSpecialInstructions(e.target.value)}
              placeholder="e.g. Less spicy, no onions..."
              className="input-field"
              maxLength={200}
            />
          </div>
        </div>

        <div className="mt-6 flex items-center justify-between gap-4 border-t border-stone-100 pt-4">
          <div className="flex items-center gap-2 rounded-xl border border-stone-200 bg-canvas px-2 py-1">
            <button
              type="button"
              onClick={() => setQuantity((q) => Math.max(1, q - 1))}
              className="rounded-lg p-1.5 hover:bg-white"
            >
              <Minus className="h-4 w-4" />
            </button>
            <span className="w-6 text-center text-sm font-bold">{quantity}</span>
            <button
              type="button"
              onClick={() => setQuantity((q) => Math.min(20, q + 1))}
              className="rounded-lg p-1.5 hover:bg-white"
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>

          <button type="button" onClick={handleConfirm} className="btn-primary flex-1 py-3">
            Add to Cart • ₹{(unitPrice * quantity).toFixed(0)}
          </button>
        </div>
      </div>
    </div>
  );
}
