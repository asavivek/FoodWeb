import mongoose from 'mongoose';

export const EMAIL_OUTBOX_STATUS = {
  PENDING: 'PENDING',
  PROCESSING: 'PROCESSING',
  SENT: 'SENT',
  FAILED: 'FAILED',
};

export const EMAIL_TEMPLATE_KEYS = [
  'VERIFY_EMAIL',
  'PASSWORD_RESET',
  'ORDER_CONFIRMATION',
  'RESTAURANT_NEW_ORDER',
  'ORDER_STATUS_UPDATE',
  'PAYMENT_UPDATE',
  'REFUND_UPDATE',
  'SUPPORT_UPDATE',
  'PARTNER_APPROVAL',
  'ACCOUNT_SECURITY',
  'GENERIC_NOTIFICATION',
];

const encryptedEnvelopeSchema = new mongoose.Schema(
  {
    algorithm: { type: String, default: 'aes-256-gcm' },
    iv: { type: String, default: '' },
    authTag: { type: String, default: '' },
    ciphertext: { type: String, default: '' },
  },
  { _id: false }
);

const emailOutboxSchema = new mongoose.Schema(
  {
    dedupeKey: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      maxlength: 200,
    },
    templateKey: {
      type: String,
      enum: EMAIL_TEMPLATE_KEYS,
      required: true,
      index: true,
    },
    recipientUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    recipientEmail: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
    },
    recipientName: {
      type: String,
      default: '',
      trim: true,
      maxlength: 120,
    },
    subject: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200,
    },
    templateData: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    encryptedPayload: {
      type: encryptedEnvelopeSchema,
      default: null,
    },
    status: {
      type: String,
      enum: Object.values(EMAIL_OUTBOX_STATUS),
      default: EMAIL_OUTBOX_STATUS.PENDING,
    },
    attempts: {
      type: Number,
      default: 0,
      min: 0,
    },
    maxAttempts: {
      type: Number,
      default: 3,
      min: 1,
      max: 5,
    },
    nextAttemptAt: {
      type: Date,
      default: Date.now,
    },
    lastAttemptAt: {
      type: Date,
      default: null,
    },
    lockedAt: {
      type: Date,
      default: null,
    },
    workerId: {
      type: String,
      default: '',
    },
    sentAt: {
      type: Date,
      default: null,
    },
    lastError: {
      type: String,
      default: '',
    },
    providerMessageId: {
      type: String,
      default: '',
    },
    expiresAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

emailOutboxSchema.index({ status: 1, nextAttemptAt: 1, createdAt: 1 });
emailOutboxSchema.index({ status: 1, lockedAt: 1 });
emailOutboxSchema.index({ recipientUserId: 1, createdAt: -1 });
// Only terminal jobs (SENT/FAILED) set expiresAt; PENDING/PROCESSING remain null and never expire via TTL
emailOutboxSchema.index(
  { expiresAt: 1 },
  { expireAfterSeconds: 0, partialFilterExpression: { expiresAt: { $type: 'date' } } }
);

export const EmailOutbox = mongoose.model('EmailOutbox', emailOutboxSchema);
