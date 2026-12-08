import { z } from 'zod';
import { Cart } from '../models/Cart.js';
import { MenuItem } from '../models/MenuItem.js';
import { Restaurant } from '../models/Restaurant.js';
import { ApiError } from '../utils/ApiError.js';
import { sendSuccess } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { APPROVAL_STATUS } from '../utils/constants.js';
import { calculateCartTotals, resolveMenuItemSelections, validateCouponForSubtotal } from '../services/pricingService.js';

export const addToCartSchema = z.object({
  menuItemId: z.string().min(1),
  quantity: z.number().int().min(1).max(50).optional().default(1),
  selectedCustomizations: z
    .array(z.object({ groupName: z.string(), optionName: z.string() }))
    .optional()
    .default([]),
  selectedAddOns: z.array(z.object({ name: z.string() })).optional().default([]),
  specialInstructions: z.string().trim().max(250).optional().default(''),
  replaceCart: z.boolean().optional().default(false),
});

export const updateCartItemSchema = z.object({
  quantity: z.number().int().min(0).max(50),
});

function buildSelectionSignature(customizations = [], addOns = [], instructions = '') {
  const cKey = [...customizations]
    .sort((a, b) => a.groupName.localeCompare(b.groupName))
    .map((c) => `${c.groupName}:${c.optionName}`)
    .join('|');
  const aKey = [...addOns]
    .map((a) => a.name)
    .sort()
    .join('|');
  return `${cKey}__${aKey}__${instructions.trim()}`;
}

async function formatCartResponse(cart, userId) {
  if (!cart || cart.items.length === 0) {
    return {
      restaurant: null,
      items: [],
      subtotal: 0,
      discount: 0,
      appliedCoupon: null,
      couponError: null,
      tax: 0,
      deliveryFee: 0,
      platformFee: 0,
      total: 0,
    };
  }

  const restaurant = await Restaurant.findById(cart.restaurantId).select(
    'restaurantName slug logo minimumOrder estimatedDeliveryTime deliverySettings isOpen'
  );

  const totals = await calculateCartTotals({
    items: cart.items,
    restaurant,
    couponCode: cart.couponCode,
    userId,
    strictAvailability: false,
  });

  return {
    restaurant,
    ...totals,
  };
}

export const getCart = asyncHandler(async (req, res) => {
  const cart = await Cart.findOne({ userId: req.user._id });
  const formatted = await formatCartResponse(cart, req.user._id);
  return sendSuccess(res, { message: 'Cart fetched.', data: { cart: formatted } });
});

export const addCartItem = asyncHandler(async (req, res) => {
  const {
    menuItemId,
    quantity,
    selectedCustomizations,
    selectedAddOns,
    specialInstructions,
    replaceCart,
  } = req.body;

  const menuItem = await MenuItem.findById(menuItemId);
  if (!menuItem || !menuItem.availability) {
    throw new ApiError(404, 'This dish is currently unavailable.');
  }

  const restaurant = await Restaurant.findById(menuItem.restaurantId);
  if (!restaurant || restaurant.approvalStatus !== APPROVAL_STATUS.APPROVED) {
    throw new ApiError(400, 'This restaurant is currently unavailable for ordering.');
  }
  if (!restaurant.isOpen || !restaurant.isDeliveryAvailable) {
    throw new ApiError(400, `${restaurant.restaurantName} is currently closed or not delivering.`);
  }

  const { unitPrice, resolvedCustomizations, resolvedAddOns } = resolveMenuItemSelections(
    menuItem,
    selectedCustomizations,
    selectedAddOns
  );

  let cart = await Cart.findOne({ userId: req.user._id });
  if (!cart) {
    cart = new Cart({ userId: req.user._id, restaurantId: restaurant._id, items: [] });
  }

  // Enforce single-restaurant rule
  if (
    cart.items.length > 0 &&
    cart.restaurantId &&
    cart.restaurantId.toString() !== restaurant._id.toString()
  ) {
    if (!replaceCart) {
      return res.status(409).json({
        success: false,
        code: 'DIFFERENT_RESTAURANT',
        message:
          'Your cart contains items from another restaurant. Clear your existing cart to add this item?',
        data: {
          currentRestaurantId: cart.restaurantId,
          newRestaurantId: restaurant._id,
          newRestaurantName: restaurant.restaurantName,
        },
      });
    }
    cart.items = [];
    cart.couponCode = '';
  }

  cart.restaurantId = restaurant._id;
  const sig = buildSelectionSignature(
    resolvedCustomizations,
    resolvedAddOns,
    specialInstructions
  );

  const existingIndex = cart.items.findIndex(
    (item) =>
      item.menuItemId.toString() === menuItem._id.toString() &&
      buildSelectionSignature(
        item.selectedCustomizations,
        item.selectedAddOns,
        item.specialInstructions
      ) === sig
  );

  if (existingIndex > -1) {
    cart.items[existingIndex].quantity = Math.min(50, cart.items[existingIndex].quantity + quantity);
    cart.items[existingIndex].unitPrice = unitPrice;
    cart.items[existingIndex].lineTotal = unitPrice * cart.items[existingIndex].quantity;
  } else {
    cart.items.push({
      menuItemId: menuItem._id,
      name: menuItem.name,
      image: menuItem.image?.url || '',
      basePrice: menuItem.price,
      quantity,
      selectedCustomizations: resolvedCustomizations,
      selectedAddOns: resolvedAddOns,
      specialInstructions,
      unitPrice,
      lineTotal: unitPrice * quantity,
    });
  }

  await cart.save();
  const formatted = await formatCartResponse(cart, req.user._id);

  return sendSuccess(res, {
    statusCode: 200,
    message: 'Item added to cart.',
    data: { cart: formatted },
  });
});

export const updateCartItemQuantity = asyncHandler(async (req, res) => {
  const { quantity } = req.body;
  const cart = await Cart.findOne({ userId: req.user._id });
  if (!cart) throw new ApiError(404, 'Cart not found.');

  const item = cart.items.id(req.params.id);
  if (!item) throw new ApiError(404, 'Cart item not found.');

  if (quantity <= 0) {
    item.deleteOne();
  } else {
    const dbItem = await MenuItem.findById(item.menuItemId);
    if (!dbItem || !dbItem.availability) {
      throw new ApiError(400, `"${item.name}" is currently unavailable.`);
    }
    item.quantity = quantity;
    item.lineTotal = item.unitPrice * quantity;
  }

  if (cart.items.length === 0) {
    cart.restaurantId = null;
    cart.couponCode = '';
  }

  await cart.save();
  const formatted = await formatCartResponse(cart, req.user._id);
  return sendSuccess(res, { message: 'Cart updated.', data: { cart: formatted } });
});

export const removeCartItem = asyncHandler(async (req, res) => {
  const cart = await Cart.findOne({ userId: req.user._id });
  if (!cart) throw new ApiError(404, 'Cart not found.');

  const item = cart.items.id(req.params.id);
  if (!item) throw new ApiError(404, 'Cart item not found.');

  item.deleteOne();
  if (cart.items.length === 0) {
    cart.restaurantId = null;
    cart.couponCode = '';
  }

  await cart.save();
  const formatted = await formatCartResponse(cart, req.user._id);
  return sendSuccess(res, { message: 'Item removed from cart.', data: { cart: formatted } });
});

export const clearCart = asyncHandler(async (req, res) => {
  await Cart.findOneAndUpdate(
    { userId: req.user._id },
    { $set: { restaurantId: null, items: [], couponCode: '' } },
    { upsert: true }
  );
  return sendSuccess(res, {
    message: 'Cart cleared.',
    data: { cart: await formatCartResponse(null, req.user._id) },
  });
});

export const applyCartCoupon = asyncHandler(async (req, res) => {
  const code = String(req.body?.code || '').trim().toUpperCase();
  const cart = await Cart.findOne({ userId: req.user._id });
  if (!cart || cart.items.length === 0) {
    throw new ApiError(400, 'Add items to your cart before applying a coupon.');
  }

  const restaurant = await Restaurant.findById(cart.restaurantId);
  const preTotals = await calculateCartTotals({
    items: cart.items,
    restaurant,
    couponCode: '',
    userId: req.user._id,
  });

  await validateCouponForSubtotal({
    code,
    subtotal: preTotals.subtotal,
    userId: req.user._id,
  });

  cart.couponCode = code;
  await cart.save();
  const formatted = await formatCartResponse(cart, req.user._id);

  return sendSuccess(res, {
    message: `Coupon ${code} applied!`,
    data: { cart: formatted },
  });
});

export const removeCartCoupon = asyncHandler(async (req, res) => {
  const cart = await Cart.findOne({ userId: req.user._id });
  if (cart) {
    cart.couponCode = '';
    await cart.save();
  }
  const formatted = await formatCartResponse(cart, req.user._id);
  return sendSuccess(res, { message: 'Coupon removed.', data: { cart: formatted } });
});
