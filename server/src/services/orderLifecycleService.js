import crypto from 'crypto';
import { ApiError } from '../utils/ApiError.js';
import {
  ALLOWED_ORDER_TRANSITIONS,
  ORDER_STATUS,
  SOCKET_EVENTS,
} from '../utils/constants.js';
import { emitToOrder } from '../sockets/index.js';

export const TERMINAL_ORDER_STATUSES = [
  ORDER_STATUS.DELIVERED,
  ORDER_STATUS.DELIVERY_FAILED,
  ORDER_STATUS.RESTAURANT_REJECTED,
  ORDER_STATUS.CANCELLED,
  ORDER_STATUS.REFUNDED,
];

/**
 * Validates that an order status transition is permitted by the state machine.
 * Rejects duplicate same-state transitions and illegal backward or cross-branch transitions.
 */
export function assertValidOrderTransition(currentStatus, nextStatus, contextLabel = '') {
  if (!currentStatus || !nextStatus) {
    throw new ApiError(400, 'Order status values are required.');
  }

  if (currentStatus === nextStatus) {
    throw new ApiError(
      400,
      `Order is already in ${currentStatus.replace(/_/g, ' ')} status.`
    );
  }

  const allowed = ALLOWED_ORDER_TRANSITIONS[currentStatus] || [];
  if (!allowed.includes(nextStatus)) {
    const scope = contextLabel ? ` for ${contextLabel}` : '';
    throw new ApiError(
      400,
      `Invalid status transition from ${currentStatus} to ${nextStatus}${scope}.`
    );
  }
}

/**
 * Builds a deterministic, deduplicatable real-time event payload derived from committed DB state.
 */
export function buildOrderEventPayload(order, extra = {}) {
  return {
    eventId: crypto.randomUUID(),
    orderId: order._id.toString(),
    orderNumber: order.orderNumber,
    orderStatus: order.orderStatus,
    paymentStatus: order.paymentStatus,
    deliveryPartnerId: order.deliveryPartnerId ? order.deliveryPartnerId.toString() : null,
    statusVersion: Array.isArray(order.statusHistory) ? order.statusHistory.length : 1,
    updatedAt: order.updatedAt ? new Date(order.updatedAt).toISOString() : new Date().toISOString(),
    ...extra,
  };
}

/**
 * Emits both the specific legacy/domain socket event and canonical `order:status` after commit.
 */
export function emitCommittedOrderLifecycle(order, specificEvent, extra = {}, options = {}) {
  if (!order) return;
  const payload = buildOrderEventPayload(order, extra);

  if (specificEvent && specificEvent !== SOCKET_EVENTS.ORDER_STATUS) {
    emitToOrder(order, specificEvent, payload, options);
  }

  if (specificEvent !== SOCKET_EVENTS.ORDER_CREATED && specificEvent !== SOCKET_EVENTS.ORDER_PLACED) {
    emitToOrder(order, SOCKET_EVENTS.ORDER_STATUS, payload, options);
  }
}
