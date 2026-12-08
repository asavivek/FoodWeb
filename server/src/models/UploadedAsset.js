import mongoose from 'mongoose';
import { ROLES } from '../utils/constants.js';

const uploadedAssetSchema = new mongoose.Schema(
  {
    publicId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    folder: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    format: {
      type: String,
      default: 'jpg',
      trim: true,
    },
    resourceType: {
      type: String,
      default: 'image',
    },
    deliveryType: {
      type: String,
      enum: ['upload', 'authenticated'],
      default: 'upload',
    },
    isPrivate: {
      type: Boolean,
      default: false,
      index: true,
    },
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    ownerRole: {
      type: String,
      enum: Object.values(ROLES),
      required: true,
    },
    restaurantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Restaurant',
      default: null,
      index: true,
    },
    entityType: {
      type: String,
      default: '',
    },
    entityId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },
    cleanupFailed: {
      type: Boolean,
      default: false,
      index: true,
    },
    cleanupAttempts: {
      type: Number,
      default: 0,
    },
    lastCleanupError: {
      type: String,
      default: '',
    },
    lastCleanupAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

uploadedAssetSchema.index({ ownerId: 1, folder: 1, createdAt: -1 });
uploadedAssetSchema.index({ cleanupFailed: 1, updatedAt: -1 });

export const UploadedAsset = mongoose.model('UploadedAsset', uploadedAssetSchema);
