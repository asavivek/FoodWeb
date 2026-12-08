import mongoose from 'mongoose';

const deliveryAssignmentSchema = new mongoose.Schema(
  {
    orderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Order',
      required: true,
      unique: true,
    },
    deliveryPartnerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    assignedAt: {
      type: Date,
      default: Date.now,
    },
    acceptedAt: {
      type: Date,
      default: null,
    },
    pickedUpAt: {
      type: Date,
      default: null,
    },
    deliveredAt: {
      type: Date,
      default: null,
    },
    declinedBy: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
      },
    ],
    assignmentStatus: {
      type: String,
      enum: [
        'OPEN',
        'ACCEPTED',
        'PICKED_UP',
        'OUT_FOR_DELIVERY',
        'DELIVERED',
        'FAILED',
        'CANCELLED',
      ],
      default: 'OPEN',
      index: true,
    },
    deliveryEarning: {
      type: Number,
      default: 40,
      min: 0,
    },
  },
  {
    timestamps: true,
  }
);

deliveryAssignmentSchema.index({ assignmentStatus: 1, createdAt: -1 });
deliveryAssignmentSchema.index({ deliveryPartnerId: 1, assignmentStatus: 1, createdAt: -1 });

export const DeliveryAssignment = mongoose.model('DeliveryAssignment', deliveryAssignmentSchema);
