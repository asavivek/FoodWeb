import { MenuItem } from '../models/MenuItem.js';
import { Coupon } from '../models/Coupon.js';
import { PlatformSettings } from '../models/PlatformSettings.js';
import { ApiError } from '../utils/ApiError.js';

function roundMoney(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

export async function getPlatformSettings() {
  let settings = await PlatformSettings.findOne({ key: 'GLOBAL' });
  if (!settings) {
    settings = await PlatformSettings.create({ key: 'GLOBAL' });
  }
  return settings;
}

/**
 * Computes authoritative unit price and matched customization/addon snapshots
 * directly from database MenuItem documents. Never trusts client-supplied prices.
 */
export function resolveMenuItemSelections(menuItem, selectedCustomizations = [], selectedAddOns = []) {
  let unitPrice = Number(menuItem.price);
  const resolvedCustomizations = [];
  const resolvedAddOns = [];

  for (const group of menuItem.customizations || []) {
    const matchingSelections = (selectedCustomizations || []).filter(
      (c) => c.groupName === group.groupName
    );
    if (group.required && matchingSelections.length === 0 && group.options.length > 0) {
      // Auto-select first option if required and none provided, or throw
      throw new ApiError(400, `Selection required for customization: ${group.groupName}`);
    }
    if (matchingSelections.length > (group.maxSelections || 1)) {
      throw new ApiError(
        400,
        `Too many selections for ${group.groupName} (max ${group.maxSelections || 1})`
      );
    }

    for (const sel of matchingSelections) {
      const option = group.options.find((o) => o.name === sel.optionName);
      if (!option) {
        throw new ApiError(400, `Invalid option "${sel.optionName}" for ${group.groupName}`);
      }
      unitPrice += Number(option.priceDelta || 0);
      resolvedCustomizations.push({
        groupName: group.groupName,
        optionName: option.name,
        priceDelta: Number(option.priceDelta || 0),
      });
    }
  }

  for (const addOnReq of selectedAddOns || []) {
    const addOn = (menuItem.addOns || []).find((a) => a.name === addOnReq.name);
    if (!addOn) {
      throw new ApiError(400, `Invalid add-on "${addOnReq.name}" for ${menuItem.name}`);
    }
    unitPrice += Number(addOn.price || 0);
    resolvedAddOns.push({
      name: addOn.name,
      price: Number(addOn.price || 0),
    });
  }

  return {
    unitPrice: roundMoney(unitPrice),
    resolvedCustomizations,
    resolvedAddOns,
  };
}

export async function validateCouponForSubtotal({ code, subtotal, userId }) {
  if (!code || !code.trim()) {
    return { valid: false, coupon: null, discount: 0, reason: null };
  }

  const normalized = code.trim().toUpperCase();
  const coupon = await Coupon.findOne({ code: normalized });

  if (!coupon || !coupon.isActive) {
    throw new ApiError(400, 'Invalid or inactive coupon code.');
  }

  const now = new Date();
  if (coupon.validFrom > now || coupon.validUntil < now) {
    throw new ApiError(400, 'This coupon has expired or is not active yet.');
  }

  if (coupon.usedCount >= coupon.usageLimit) {
    throw new ApiError(400, 'This coupon has reached its maximum usage limit.');
  }

  if (userId) {
    const userUsage = (coupon.usedBy || []).find(
      (u) => u.userId.toString() === userId.toString()
    );
    if (userUsage && userUsage.count >= coupon.perUserLimit) {
      throw new ApiError(400, 'You have already used this coupon the maximum number of times.');
    }
  }

  if (subtotal < coupon.minimumOrderAmount) {
    throw new ApiError(
      400,
      `Minimum order amount of ₹${coupon.minimumOrderAmount} required for coupon ${coupon.code}.`
    );
  }

  let discount = 0;
  if (coupon.discountType === 'FLAT') {
    discount = coupon.discountValue;
  } else if (coupon.discountType === 'PERCENTAGE') {
    discount = (subtotal * coupon.discountValue) / 100;
    if (coupon.maximumDiscount !== null && coupon.maximumDiscount > 0) {
      discount = Math.min(discount, coupon.maximumDiscount);
    }
  }

  discount = roundMoney(Math.min(discount, subtotal));

  return {
    valid: true,
    coupon,
    discount,
    reason: null,
  };
}

export async function calculateCartTotals({ items, restaurant, couponCode = '', userId = null, strictAvailability = false }) {
  const settings = await getPlatformSettings();
  const menuIds = items.map((i) => i.menuItemId);
  const dbMenuItems = await MenuItem.find({ _id: { $in: menuIds } });
  const menuMap = new Map(dbMenuItems.map((m) => [m._id.toString(), m]));

  let subtotal = 0;
  const computedItems = [];

  for (const item of items) {
    const dbItem = menuMap.get(item.menuItemId.toString());
    if (!dbItem) {
      if (strictAvailability) {
        throw new ApiError(400, `Menu item "${item.name}" is no longer available.`);
      }
      continue;
    }
    if (strictAvailability && !dbItem.availability) {
      throw new ApiError(400, `"${dbItem.name}" is currently out of stock.`);
    }

    const { unitPrice, resolvedCustomizations, resolvedAddOns } = resolveMenuItemSelections(
      dbItem,
      item.selectedCustomizations || [],
      item.selectedAddOns || []
    );

    const lineTotal = roundMoney(unitPrice * item.quantity);
    subtotal += lineTotal;

    computedItems.push({
      _id: item._id,
      menuItemId: dbItem._id,
      name: dbItem.name,
      image: dbItem.image?.url || '',
      foodType: dbItem.foodType,
      basePrice: dbItem.price,
      quantity: item.quantity,
      selectedCustomizations: resolvedCustomizations,
      selectedAddOns: resolvedAddOns,
      specialInstructions: item.specialInstructions || '',
      unitPrice,
      lineTotal,
      availability: dbItem.availability,
    });
  }

  subtotal = roundMoney(subtotal);

  let discount = 0;
  let appliedCoupon = null;
  let couponError = null;

  if (couponCode && subtotal > 0) {
    try {
      const couponResult = await validateCouponForSubtotal({
        code: couponCode,
        subtotal,
        userId,
      });
      discount = couponResult.discount;
      appliedCoupon = couponResult.coupon?.code || null;
    } catch (err) {
      couponError = err.message;
      if (strictAvailability) {
        throw err;
      }
    }
  }

  const baseDeliveryFee =
    restaurant?.deliverySettings?.baseFee ?? settings.defaultDeliveryFee ?? 35;
  const freeThreshold =
    restaurant?.deliverySettings?.freeDeliveryAbove ?? settings.freeDeliveryThreshold ?? 499;

  const deliveryFee =
    subtotal === 0 ? 0 : subtotal >= freeThreshold ? 0 : roundMoney(baseDeliveryFee);

  const platformFee = subtotal === 0 ? 0 : roundMoney(settings.platformFee ?? 5);
  const taxableAmount = Math.max(0, subtotal - discount);
  const tax = roundMoney((taxableAmount * (settings.taxRatePercent ?? 5)) / 100);
  const total = roundMoney(Math.max(0, subtotal - discount + tax + deliveryFee + platformFee));

  return {
    items: computedItems,
    subtotal,
    discount,
    appliedCoupon,
    couponError,
    tax,
    deliveryFee,
    platformFee,
    total,
  };
}
