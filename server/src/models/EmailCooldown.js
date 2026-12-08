import mongoose from 'mongoose';

const emailCooldownSchema = new mongoose.Schema(
  {
    action: {
      type: String,
      enum: ['PASSWORD_RESET', 'EMAIL_VERIFICATION'],
      required: true,
    },
    emailHash: {
      type: String,
      required: true,
    },
    availableAt: {
      type: Date,
      required: true,
    },
    expiresAt: {
      type: Date,
      required: true,
      index: { expireAfterSeconds: 0 },
    },
  },
  {
    timestamps: true,
  }
);

emailCooldownSchema.index({ action: 1, emailHash: 1 }, { unique: true });

export const EmailCooldown = mongoose.model('EmailCooldown', emailCooldownSchema);
