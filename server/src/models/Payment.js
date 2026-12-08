import mongoose from 'mongoose';

const paymentSchema = new mongoose.Schema(
  {
    orderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Order',
      required: true,
      index: true,
    },
    customerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    provider: {
      type: String,
      enum: ['RAZORPAY', 'COD'],
      required: true,
    },
    providerOrderId: {
      type: String,
      trim: true,
      index: true,
    },
    providerPaymentId: {
      type: String,
      trim: true,
      unique: true,
      sparse: true,
    },
    amount: {
      type: Number,
      required: true,
      min: 0,
    },
    currency: {
      type: String,
      default: 'INR',
    },
    paymentMethod: {
      type: String,
      default: 'RAZORPAY',
    },
    paymentStatus: {
      type: String,
      enum: ['CREATED', 'CAPTURED', 'FAILED', 'REFUND_PENDING', 'PARTIALLY_REFUNDED', 'REFUNDED'],
      default: 'CREATED',
      index: true,
    },
    refundedAmount: {
      type: Number,
      default: 0,
      min: 0,
    },
    signatureVerified: {
      type: Boolean,
      default: false,
    },
    transactionReference: {
      type: String,
      default: '',
    },
    failureReason: {
      type: String,
      default: '',
    },
    processedWebhookIds: {
      type: [String],
      default: [],
    },
    rawEvent: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

export const Payment = mongoose.model('Payment', paymentSchema);
