import mongoose from 'mongoose';

const refundSchema = new mongoose.Schema(
  {
    orderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Order',
      required: true,
      unique: true,
    },
    paymentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Payment',
      default: null,
    },
    customerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    amount: {
      type: Number,
      required: true,
      min: 0,
    },
    refundedAmount: {
      type: Number,
      default: 0,
      min: 0,
    },
    refundType: {
      type: String,
      enum: ['FULL', 'PARTIAL'],
      default: 'FULL',
    },
    reason: {
      type: String,
      required: true,
      trim: true,
    },
    status: {
      type: String,
      enum: ['PENDING', 'APPROVED', 'PARTIALLY_PROCESSED', 'PROCESSED', 'FAILED', 'REJECTED'],
      default: 'PENDING',
      index: true,
    },
    providerRefundId: {
      type: String,
      default: '',
    },
    partialRefunds: [
      {
        amount: { type: Number, required: true, min: 0 },
        reason: { type: String, default: '' },
        providerRefundId: { type: String, default: '' },
        processedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
        processedAt: { type: Date, default: Date.now },
      },
    ],
    processedWebhookIds: {
      type: [String],
      default: [],
    },
    processedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    processedAt: {
      type: Date,
      default: null,
    },
    adminNote: {
      type: String,
      default: '',
    },
  },
  {
    timestamps: true,
  }
);

refundSchema.index({ status: 1, createdAt: -1 });
refundSchema.index({ customerId: 1, createdAt: -1 });

export const Refund = mongoose.model('Refund', refundSchema);
