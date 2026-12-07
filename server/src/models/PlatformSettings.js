import mongoose from 'mongoose';

const platformSettingsSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      default: 'GLOBAL',
      unique: true,
    },
    taxRatePercent: { type: Number, default: 5, min: 0, max: 30 },
    platformFee: { type: Number, default: 5, min: 0 },
    defaultDeliveryFee: { type: Number, default: 35, min: 0 },
    freeDeliveryThreshold: { type: Number, default: 499, min: 0 },
    defaultCommissionRate: { type: Number, default: 15, min: 0, max: 50 },
    deliveryPartnerBasePayout: { type: Number, default: 40, min: 0 },
    supportEmail: { type: String, default: 'support@foodweb.app' },
    supportPhone: { type: String, default: '+91 1800-000-FOOD' },
    maintenanceMode: { type: Boolean, default: false },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  {
    timestamps: true,
  }
);

export const PlatformSettings = mongoose.model('PlatformSettings', platformSettingsSchema);
