import { z } from 'zod';
import { Category } from '../models/Category.js';
import { MenuItem } from '../models/MenuItem.js';
import { Restaurant } from '../models/Restaurant.js';
import { ApiError } from '../utils/ApiError.js';
import { sendSuccess } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { FOOD_TYPE } from '../utils/constants.js';
import { deleteImage } from '../services/cloudinaryService.js';

async function getOwnedRestaurant(userId) {
  const restaurant = await Restaurant.findOne({ ownerId: userId });
  if (!restaurant) {
    throw new ApiError(404, 'You must register a restaurant profile first.');
  }
  return restaurant;
}

export const categorySchema = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(300).optional().default(''),
  displayOrder: z.number().int().min(0).optional().default(0),
  isActive: z.boolean().optional().default(true),
});

export const menuItemSchema = z.object({
  categoryId: z.string().min(1, 'Category is required'),
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(600).optional().default(''),
  image: z
    .object({
      url: z.string().url().or(z.literal('')),
      publicId: z.string().optional().default(''),
    })
    .optional(),
  price: z.number().positive('Price must be greater than 0'),
  foodType: z.enum(Object.values(FOOD_TYPE)).optional().default(FOOD_TYPE.VEG),
  availability: z.boolean().optional().default(true),
  preparationTime: z.number().int().min(1).max(180).optional().default(15),
  isBestseller: z.boolean().optional().default(false),
  customizations: z
    .array(
      z.object({
        groupName: z.string().trim().min(1),
        required: z.boolean().optional().default(false),
        maxSelections: z.number().int().min(1).optional().default(1),
        options: z.array(
          z.object({
            name: z.string().trim().min(1),
            priceDelta: z.number().min(0).optional().default(0),
          })
        ),
      })
    )
    .optional()
    .default([]),
  addOns: z
    .array(
      z.object({
        name: z.string().trim().min(1),
        price: z.number().min(0),
        isVeg: z.boolean().optional().default(true),
      })
    )
    .optional()
    .default([]),
});

export const listMyCategories = asyncHandler(async (req, res) => {
  const restaurant = await getOwnedRestaurant(req.user._id);
  const categories = await Category.find({ restaurantId: restaurant._id }).sort({
    displayOrder: 1,
    createdAt: 1,
  });
  return sendSuccess(res, { message: 'Categories fetched.', data: { categories } });
});

export const createCategory = asyncHandler(async (req, res) => {
  const restaurant = await getOwnedRestaurant(req.user._id);
  const category = await Category.create({
    ...req.body,
    restaurantId: restaurant._id,
  });
  return sendSuccess(res, {
    statusCode: 201,
    message: 'Category created.',
    data: { category },
  });
});

export const updateCategory = asyncHandler(async (req, res) => {
  const restaurant = await getOwnedRestaurant(req.user._id);
  const category = await Category.findOneAndUpdate(
    { _id: req.params.id, restaurantId: restaurant._id },
    { $set: req.body },
    { new: true, runValidators: true }
  );
  if (!category) throw new ApiError(404, 'Category not found.');
  return sendSuccess(res, { message: 'Category updated.', data: { category } });
});

export const deleteCategory = asyncHandler(async (req, res) => {
  const restaurant = await getOwnedRestaurant(req.user._id);
  const itemCount = await MenuItem.countDocuments({
    restaurantId: restaurant._id,
    categoryId: req.params.id,
  });
  if (itemCount > 0) {
    throw new ApiError(400, 'Remove or reassign menu items in this category before deleting.');
  }

  const deleted = await Category.findOneAndDelete({
    _id: req.params.id,
    restaurantId: restaurant._id,
  });
  if (!deleted) throw new ApiError(404, 'Category not found.');
  return sendSuccess(res, { message: 'Category deleted.' });
});

export const listMyMenuItems = asyncHandler(async (req, res) => {
  const restaurant = await getOwnedRestaurant(req.user._id);
  const items = await MenuItem.find({ restaurantId: restaurant._id })
    .populate('categoryId', 'name')
    .sort({ createdAt: -1 });
  return sendSuccess(res, { message: 'Menu items fetched.', data: { items } });
});

export const createMenuItem = asyncHandler(async (req, res) => {
  const restaurant = await getOwnedRestaurant(req.user._id);
  const category = await Category.findOne({
    _id: req.body.categoryId,
    restaurantId: restaurant._id,
  });
  if (!category) {
    throw new ApiError(404, 'Selected menu category does not belong to your restaurant.');
  }

  const item = await MenuItem.create({
    ...req.body,
    restaurantId: restaurant._id,
  });

  return sendSuccess(res, {
    statusCode: 201,
    message: 'Menu item added.',
    data: { item },
  });
});

export const updateMenuItem = asyncHandler(async (req, res) => {
  const restaurant = await getOwnedRestaurant(req.user._id);
  const item = await MenuItem.findOne({ _id: req.params.id, restaurantId: restaurant._id });
  if (!item) throw new ApiError(404, 'Menu item not found.');

  if (req.body.categoryId) {
    const category = await Category.findOne({
      _id: req.body.categoryId,
      restaurantId: restaurant._id,
    });
    if (!category) throw new ApiError(404, 'Invalid category.');
  }

  if (
    req.body.image?.publicId &&
    item.image?.publicId &&
    req.body.image.publicId !== item.image.publicId
  ) {
    await deleteImage(item.image.publicId);
  }

  Object.assign(item, req.body);
  await item.save();

  return sendSuccess(res, { message: 'Menu item updated.', data: { item } });
});

export const toggleMenuItemAvailability = asyncHandler(async (req, res) => {
  const restaurant = await getOwnedRestaurant(req.user._id);
  const item = await MenuItem.findOne({ _id: req.params.id, restaurantId: restaurant._id });
  if (!item) throw new ApiError(404, 'Menu item not found.');

  item.availability =
    typeof req.body?.availability === 'boolean' ? req.body.availability : !item.availability;
  await item.save();

  return sendSuccess(res, {
    message: `Item marked as ${item.availability ? 'available' : 'unavailable'}.`,
    data: { item },
  });
});

export const deleteMenuItem = asyncHandler(async (req, res) => {
  const restaurant = await getOwnedRestaurant(req.user._id);
  const item = await MenuItem.findOneAndDelete({
    _id: req.params.id,
    restaurantId: restaurant._id,
  });
  if (!item) throw new ApiError(404, 'Menu item not found.');

  if (item.image?.publicId) {
    await deleteImage(item.image.publicId);
  }

  return sendSuccess(res, { message: 'Menu item deleted.' });
});
