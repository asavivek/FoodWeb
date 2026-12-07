import mongoose from 'mongoose';
import { FOOD_TYPE } from '../utils/constants.js';

const customizationOptionSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    priceDelta: { type: Number, default: 0, min: 0 },
  },
  { _id: true }
);

const customizationGroupSchema = new mongoose.Schema(
  {
    groupName: { type: String, required: true, trim: true },
    required: { type: Boolean, default: false },
    maxSelections: { type: Number, default: 1, min: 1 },
    options: { type: [customizationOptionSchema], default: [] },
  },
  { _id: true }
);

const addOnSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    price: { type: Number, required: true, min: 0 },
    isVeg: { type: Boolean, default: true },
  },
  { _id: true }
);

const menuItemSchema = new mongoose.Schema(
  {
    restaurantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Restaurant',
      required: true,
      index: true,
    },
    categoryId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Category',
      required: true,
      index: true,
    },
    name: {
      type: String,
      required: [true, 'Menu item name is required'],
      trim: true,
      maxlength: 120,
    },
    description: {
      type: String,
      trim: true,
      maxlength: 600,
      default: '',
    },
    image: {
      url: { type: String, default: '' },
      publicId: { type: String, default: '' },
    },
    price: {
      type: Number,
      required: [true, 'Price is required'],
      min: 1,
    },
    foodType: {
      type: String,
      enum: Object.values(FOOD_TYPE),
      default: FOOD_TYPE.VEG,
      index: true,
    },
    availability: {
      type: Boolean,
      default: true,
      index: true,
    },
    customizations: {
      type: [customizationGroupSchema],
      default: [],
    },
    addOns: {
      type: [addOnSchema],
      default: [],
    },
    preparationTime: {
      type: Number,
      default: 15,
      min: 1,
    },
    isBestseller: {
      type: Boolean,
      default: false,
    },
    orderCount: {
      type: Number,
      default: 0,
    },
  },
  {
    timestamps: true,
  }
);

menuItemSchema.index({ name: 'text', description: 'text' });
menuItemSchema.index({ restaurantId: 1, categoryId: 1, availability: 1 });
menuItemSchema.index({ availability: 1, isBestseller: -1, orderCount: -1 });

export const MenuItem = mongoose.model('MenuItem', menuItemSchema);
