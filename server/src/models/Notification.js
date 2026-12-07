import mongoose from 'mongoose';

const notificationSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
    },
    message: {
      type: String,
      required: true,
      trim: true,
    },
    category: {
      type: String,
      enum: [
        'ORDER_CONFIRMATION',
        'ORDER_ACCEPTED',
        'ORDER_REJECTED',
        'ORDER_PREPARATION',
        'DELIVERY_ASSIGNMENT',
        'PICKUP_CONFIRMATION',
        'OUT_FOR_DELIVERY',
        'DELIVERY_COMPLETION',
        'PAYMENT_CONFIRMATION',
        'REFUND_UPDATE',
        'PROMOTION',
        'SYSTEM',
      ],
      default: 'SYSTEM',
    },
    relatedOrderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Order',
      default: null,
    },
    relatedUrl: {
      type: String,
      default: '',
    },
    isRead: {
      type: Boolean,
      default: false,
      index: true,
    },
    readAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

notificationSchema.index({ userId: 1, createdAt: -1 });

export const Notification = mongoose.model('Notification', notificationSchema);
