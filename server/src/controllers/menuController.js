import { z } from 'zod';
import { Category } from '../models/Category.js';
import { MenuItem } from '../models/MenuItem.js';
import { Restaurant } from '../models/Restaurant.js';
import { ApiError } from '../utils/ApiError.js';
import { sendSuccess } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { APPROVAL_STATUS, FOOD_TYPE } from '../utils/constants.js';
import {
  bindAssetToEntity,
  safeDeleteAssetIfUnreferenced,
  verifyOwnedAssetForEntity,
} from '../services/assetService.js';

async function getOwnedRestaurant(userId) {
  const restaurant = await Restaurant.findOne({ ownerId: userId });
  if (!restaurant) {
    throw new ApiError(404, 'You must register a restaurant profile first.');
  }
  return restaurant;
}

function assertMenuWritable(restaurant) {
  if ([APPROVAL_STATUS.SUSPENDED, APPROVAL_STATUS.REJECTED].includes(restaurant.approvalStatus)) {
    throw new ApiError(
      403,
      `Restaurant status is ${restaurant.approvalStatus}. Menu modifications are disabled.`
    );
  }
}

const HTTP_IMAGE_URL_SCHEMA = z
  .string()
  .trim()
  .refine((val) => val === '' || /^https?:\/\/.+/i.test(val), {
    message: 'Image URL must start with http:// or https://',
  });

const customizationGroupSchema = z
  .object({
    groupName: z.string().trim().min(1, 'Customization group name is required').max(80),
    required: z.boolean().optional().default(false),
    maxSelections: z.number().int().min(1).max(20).optional().default(1),
    options: z
      .array(
        z.object({
          name: z.string().trim().min(1, 'Option name is required').max(80),
          priceDelta: z.number().min(0).max(50000).optional().default(0),
        })
      )
      .min(1, 'Customization group must have at least one option'),
  })
  .superRefine((group, ctx) => {
    const names = new Set();
    for (const opt of group.options) {
      const lower = opt.name.toLowerCase();
      if (names.has(lower)) {
        ctx.addIssue({
          code: 'custom',
          message: `Duplicate option "${opt.name}" in customization group "${group.groupName}".`,
        });
      }
      names.add(lower);
    }
    if (group.maxSelections > group.options.length) {
      ctx.addIssue({
        code: 'custom',
        message: `maxSelections (${group.maxSelections}) cannot exceed option count (${group.options.length}) in "${group.groupName}".`,
      });
    }
  });

export const categorySchema = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(300).optional().default(''),
  displayOrder: z.number().int().min(0).max(1000).optional().default(0),
  isActive: z.boolean().optional().default(true),
});

export const menuItemSchema = z.object({
  categoryId: z.string().min(1, 'Category is required'),
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(600).optional().default(''),
  image: z
    .object({
      url: HTTP_IMAGE_URL_SCHEMA,
      publicId: z.string().optional().default(''),
    })
    .optional(),
  price: z.number().positive('Price must be greater than 0').max(100000),
  foodType: z.enum(Object.values(FOOD_TYPE)).optional().default(FOOD_TYPE.VEG),
  availability: z.boolean().optional().default(true),
  preparationTime: z.number().int().min(1).max(180).optional().default(15),
  isBestseller: z.boolean().optional().default(false),
  customizations: z
    .array(customizationGroupSchema)
    .optional()
    .default([])
    .refine(
      (groups) => {
        const names = groups.map((g) => g.groupName.trim().toLowerCase());
        return new Set(names).size === names.length;
      },
      { message: 'Duplicate customization group names are not allowed on the same dish.' }
    ),
  addOns: z
    .array(
      z.object({
        name: z.string().trim().min(1, 'Add-on name is required').max(80),
        price: z.number().min(0).max(50000),
        isVeg: z.boolean().optional().default(true),
      })
    )
    .optional()
    .default([])
    .refine(
      (addOns) => {
        const names = addOns.map((a) => a.name.trim().toLowerCase());
        return new Set(names).size === names.length;
      },
      { message: 'Duplicate add-on names are not allowed on the same dish.' }
    ),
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
  assertMenuWritable(restaurant);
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
  assertMenuWritable(restaurant);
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
  assertMenuWritable(restaurant);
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
  assertMenuWritable(restaurant);
  const category = await Category.findOne({
    _id: req.body.categoryId,
    restaurantId: restaurant._id,
  });
  if (!category) {
    throw new ApiError(404, 'Selected menu category does not belong to your restaurant.');
  }

  if (req.body.image?.publicId) {
    await verifyOwnedAssetForEntity({
      publicId: req.body.image.publicId,
      user: req.user,
      restaurantId: restaurant._id,
      allowedFolders: ['foodweb/menu'],
    });
  }

  const item = await MenuItem.create({
    ...req.body,
    restaurantId: restaurant._id,
  });

  if (item.image?.publicId) {
    await bindAssetToEntity(item.image.publicId, 'MenuItem', item._id);
  }

  return sendSuccess(res, {
    statusCode: 201,
    message: 'Menu item added.',
    data: { item },
  });
});

export const updateMenuItem = asyncHandler(async (req, res) => {
  const restaurant = await getOwnedRestaurant(req.user._id);
  assertMenuWritable(restaurant);
  const item = await MenuItem.findOne({ _id: req.params.id, restaurantId: restaurant._id });
  if (!item) throw new ApiError(404, 'Menu item not found.');

  if (req.body.categoryId) {
    const category = await Category.findOne({
      _id: req.body.categoryId,
      restaurantId: restaurant._id,
    });
    if (!category) throw new ApiError(404, 'Invalid category.');
  }

  const oldPublicId = item.image?.publicId || '';
  if (req.body.image?.publicId) {
    await verifyOwnedAssetForEntity({
      publicId: req.body.image.publicId,
      currentPublicId: oldPublicId,
      user: req.user,
      restaurantId: restaurant._id,
      allowedFolders: ['foodweb/menu'],
    });
  }

  Object.assign(item, req.body);
  await item.save();

  if (req.body.image !== undefined && oldPublicId && req.body.image.publicId !== oldPublicId) {
    await safeDeleteAssetIfUnreferenced(oldPublicId, {
      excludeModel: 'MenuItem',
      excludeId: item._id,
      actorUser: req.user,
    });
  }
  if (item.image?.publicId) {
    await bindAssetToEntity(item.image.publicId, 'MenuItem', item._id);
  }

  return sendSuccess(res, { message: 'Menu item updated.', data: { item } });
});

export const toggleMenuItemAvailability = asyncHandler(async (req, res) => {
  const restaurant = await getOwnedRestaurant(req.user._id);
  assertMenuWritable(restaurant);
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
  assertMenuWritable(restaurant);
  const item = await MenuItem.findOneAndDelete({
    _id: req.params.id,
    restaurantId: restaurant._id,
  });
  if (!item) throw new ApiError(404, 'Menu item not found.');

  if (item.image?.publicId) {
    await safeDeleteAssetIfUnreferenced(item.image.publicId, {
      excludeModel: 'MenuItem',
      excludeId: item._id,
      actorUser: req.user,
    });
  }

  return sendSuccess(res, { message: 'Menu item deleted.' });
});
