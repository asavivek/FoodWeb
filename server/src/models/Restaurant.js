import mongoose from 'mongoose';
import { APPROVAL_STATUS } from '../utils/constants.js';

const imageSchema = new mongoose.Schema(
  {
    url: { type: String, default: '' },
    publicId: { type: String, default: '' },
  },
  { _id: false }
);

const restaurantSchema = new mongoose.Schema(
  {
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      unique: true,
    },
    restaurantName: {
      type: String,
      required: [true, 'Restaurant name is required'],
      trim: true,
      maxlength: 120,
    },
    slug: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    description: {
      type: String,
      trim: true,
      maxlength: 1000,
      default: '',
    },
    logo: {
      type: imageSchema,
      default: () => ({ url: '', publicId: '' }),
    },
    banner: {
      type: imageSchema,
      default: () => ({ url: '', publicId: '' }),
    },
    phone: {
      type: String,
      trim: true,
      default: '',
    },
    email: {
      type: String,
      trim: true,
      lowercase: true,
      default: '',
    },
    address: {
      addressLine: { type: String, required: true, trim: true },
      landmark: { type: String, trim: true, default: '' },
      city: { type: String, required: true, trim: true, index: true },
      state: { type: String, required: true, trim: true },
      postalCode: { type: String, required: true, trim: true },
    },
    location: {
      type: {
        type: String,
        enum: ['Point'],
        default: 'Point',
      },
      coordinates: {
        type: [Number], // [lng, lat]
        default: [77.5946, 12.9716],
      },
    },
    cuisineTypes: {
      type: [String],
      default: [],
      index: true,
    },
    operatingHours: {
      openTime: { type: String, default: '09:00' },
      closeTime: { type: String, default: '23:00' },
      daysOpen: {
        type: [String],
        default: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
      },
    },
    averageRating: {
      type: Number,
      default: 0,
      min: 0,
      max: 5,
      index: true,
    },
    totalReviews: {
      type: Number,
      default: 0,
    },
    approvalStatus: {
      type: String,
      enum: Object.values(APPROVAL_STATUS),
      default: APPROVAL_STATUS.PENDING_APPROVAL,
      index: true,
    },
    rejectionReason: {
      type: String,
      default: '',
    },
    isOpen: {
      type: Boolean,
      default: true,
      index: true,
    },
    isDeliveryAvailable: {
      type: Boolean,
      default: true,
    },
    minimumOrder: {
      type: Number,
      default: 99,
      min: 0,
    },
    estimatedDeliveryTime: {
      type: Number, // in minutes
      default: 30,
      min: 5,
    },
    priceForTwo: {
      type: Number,
      default: 400,
      min: 0,
    },
    isPureVeg: {
      type: Boolean,
      default: false,
      index: true,
    },
    promoTag: {
      type: String,
      trim: true,
      default: '',
    },
    deliverySettings: {
      baseFee: { type: Number, default: 30, min: 0 },
      freeDeliveryAbove: { type: Number, default: 499, min: 0 },
      deliveryRadiusKm: { type: Number, default: 10, min: 1 },
    },
    commissionRate: {
      type: Number,
      default: 15, // percentage
      min: 0,
      max: 50,
    },
  },
  {
    timestamps: true,
  }
);

restaurantSchema.index({ location: '2dsphere' });
restaurantSchema.index({ restaurantName: 'text', description: 'text', cuisineTypes: 'text' });
restaurantSchema.index({ approvalStatus: 1, averageRating: -1, totalReviews: -1 });

export const Restaurant = mongoose.model('Restaurant', restaurantSchema);
