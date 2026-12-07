import { z } from 'zod';
import { User } from '../models/User.js';
import { Address } from '../models/Address.js';
import { Restaurant } from '../models/Restaurant.js';
import { ApiError } from '../utils/ApiError.js';
import { sendSuccess } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { deleteImage } from '../services/cloudinaryService.js';
import { runWithOptionalTransaction } from '../config/db.js';

export const updateProfileSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  phone: z.string().trim().min(10).max(16).optional(),
  profileImage: z
    .object({
      url: z.string().url().or(z.literal('')),
      publicId: z.string().optional().default(''),
    })
    .optional(),
});

export const addressSchema = z.object({
  label: z.enum(['Home', 'Work', 'Other']).optional().default('Home'),
  recipientName: z.string().trim().min(2).max(80),
  phone: z.string().trim().min(10).max(16),
  addressLine: z.string().trim().min(4).max(250),
  landmark: z.string().trim().max(150).optional().default(''),
  city: z.string().trim().min(2).max(80),
  state: z.string().trim().min(2).max(80),
  postalCode: z.string().trim().min(4).max(12),
  coordinates: z
    .object({
      lat: z.number().nullable().optional(),
      lng: z.number().nullable().optional(),
    })
    .optional(),
  isDefault: z.boolean().optional().default(false),
});

export const getProfile = asyncHandler(async (req, res) => {
  return sendSuccess(res, {
    message: 'Profile fetched.',
    data: { user: req.user.toSafeJSON() },
  });
});

export const updateProfile = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id);
  if (!user) throw new ApiError(404, 'User not found.');

  if (req.body.name) user.name = req.body.name;
  if (req.body.phone) user.phone = req.body.phone;

  if (req.body.profileImage) {
    const oldPublicId = user.profileImage?.publicId;
    const newPublicId = req.body.profileImage.publicId;
    if (oldPublicId && oldPublicId !== newPublicId) {
      await deleteImage(oldPublicId);
    }
    user.profileImage = req.body.profileImage;
  }

  await user.save();

  return sendSuccess(res, {
    message: 'Profile updated successfully.',
    data: { user: user.toSafeJSON() },
  });
});

export const listAddresses = asyncHandler(async (req, res) => {
  const addresses = await Address.find({ userId: req.user._id }).sort({
    isDefault: -1,
    createdAt: -1,
  });
  return sendSuccess(res, {
    message: 'Addresses fetched.',
    data: { addresses },
  });
});

export const createAddress = asyncHandler(async (req, res) => {
  const existingCount = await Address.countDocuments({ userId: req.user._id });
  const shouldBeDefault = req.body.isDefault || existingCount === 0;

  const address = await runWithOptionalTransaction(async (session) => {
    const sessionOpts = session ? { session } : {};
    if (shouldBeDefault) {
      await Address.updateMany(
        { userId: req.user._id },
        { $set: { isDefault: false } },
        sessionOpts
      );
    }

    const [created] = await Address.create(
      [
        {
          ...req.body,
          userId: req.user._id,
          isDefault: shouldBeDefault,
        },
      ],
      sessionOpts
    );
    return created;
  });

  return sendSuccess(res, {
    statusCode: 201,
    message: 'Address added successfully.',
    data: { address },
  });
});

export const updateAddress = asyncHandler(async (req, res) => {
  const address = await runWithOptionalTransaction(async (session) => {
    const sessionOpts = session ? { session } : {};
    const existing = await Address.findOne(
      { _id: req.params.id, userId: req.user._id },
      null,
      sessionOpts
    );
    if (!existing) throw new ApiError(404, 'Address not found.');

    if (req.body.isDefault) {
      await Address.updateMany(
        { userId: req.user._id, _id: { $ne: existing._id } },
        { $set: { isDefault: false } },
        sessionOpts
      );
    }

    Object.assign(existing, req.body);
    await existing.save(sessionOpts);
    return existing;
  });

  return sendSuccess(res, {
    message: 'Address updated successfully.',
    data: { address },
  });
});

export const deleteAddress = asyncHandler(async (req, res) => {
  const address = await Address.findOneAndDelete({
    _id: req.params.id,
    userId: req.user._id,
  });
  if (!address) throw new ApiError(404, 'Address not found.');

  if (address.isDefault) {
    const nextAddress = await Address.findOne({ userId: req.user._id }).sort({ createdAt: -1 });
    if (nextAddress) {
      nextAddress.isDefault = true;
      await nextAddress.save();
    }
  }

  return sendSuccess(res, {
    message: 'Address deleted successfully.',
  });
});

export const getFavourites = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id).populate({
    path: 'favourites',
    match: { approvalStatus: 'APPROVED' },
  });
  return sendSuccess(res, {
    message: 'Favourites fetched.',
    data: { favourites: user?.favourites || [] },
  });
});

export const toggleFavourite = asyncHandler(async (req, res) => {
  const { restaurantId } = req.params;
  const restaurant = await Restaurant.findById(restaurantId);
  if (!restaurant) throw new ApiError(404, 'Restaurant not found.');

  const user = await User.findById(req.user._id);
  const exists = (user.favourites || []).some((id) => id.toString() === restaurantId);

  if (exists) {
    user.favourites = user.favourites.filter((id) => id.toString() !== restaurantId);
  } else {
    user.favourites.push(restaurantId);
  }
  await user.save();

  return sendSuccess(res, {
    message: exists ? 'Removed from favourites.' : 'Added to favourites.',
    data: { isFavourite: !exists, favourites: user.favourites },
  });
});
