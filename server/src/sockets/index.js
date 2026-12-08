import crypto from 'crypto';
import mongoose from 'mongoose';
import { Server } from 'socket.io';
import { env } from '../config/env.js';
import { verifyAccessToken } from '../utils/jwt.js';
import { User } from '../models/User.js';
import { Restaurant } from '../models/Restaurant.js';
import { Order } from '../models/Order.js';
import { ACCOUNT_STATUS, APPROVAL_STATUS, ROLES } from '../utils/constants.js';

let ioInstance = null;

function parseCookies(cookieHeader) {
  if (!cookieHeader) return {};
  return cookieHeader.split(';').reduce((acc, part) => {
    const idx = part.indexOf('=');
    if (idx > -1) {
      const k = part.slice(0, idx).trim();
      const v = decodeURIComponent(part.slice(idx + 1).trim());
      acc[k] = v;
    }
    return acc;
  }, {});
}

export function initSocketServer(httpServer) {
  const allowedOrigins = (env.CLIENT_URL || 'http://localhost:5173')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  ioInstance = new Server(httpServer, {
    cors: {
      origin: allowedOrigins,
      credentials: true,
    },
  });

  ioInstance.use(async (socket, next) => {
    try {
      const cookies = parseCookies(socket.handshake.headers?.cookie);
      const token =
        socket.handshake.auth?.token ||
        cookies.accessToken ||
        (socket.handshake.headers?.authorization?.startsWith('Bearer ')
          ? socket.handshake.headers.authorization.slice(7).trim()
          : null);

      if (!token) {
        return next(new Error('Socket authentication required'));
      }

      const decoded = verifyAccessToken(token);
      const user = await User.findById(decoded.sub);
      if (!user) {
        return next(new Error('Invalid socket user'));
      }
      if (user.accountStatus === ACCOUNT_STATUS.SUSPENDED) {
        return next(new Error('Suspended account cannot connect to socket'));
      }
      if (decoded.role && decoded.role !== user.role) {
        return next(new Error('Socket session role mismatch'));
      }

      socket.user = user;
      next();
    } catch {
      next(new Error('Invalid or expired socket token'));
    }
  });

  ioInstance.on('connection', async (socket) => {
    const user = socket.user;
    const uid = user._id.toString();

    socket.join(`user:${uid}`);
    socket.join(`role:${user.role}`);

    if (
      user.role === ROLES.DELIVERY &&
      user.deliveryProfile?.approvalStatus === APPROVAL_STATUS.APPROVED
    ) {
      socket.join('delivery:approved');
    }

    if (user.role === ROLES.RESTAURANT) {
      const restaurant = await Restaurant.findOne({ ownerId: user._id }).select(
        '_id approvalStatus'
      );
      if (
        restaurant &&
        ![APPROVAL_STATUS.SUSPENDED, APPROVAL_STATUS.REJECTED].includes(restaurant.approvalStatus)
      ) {
        socket.join(`restaurant:${restaurant._id.toString()}`);
      }
    }

    // Authorized order room subscription
    socket.on('order:join', async (orderId, ack) => {
      try {
        if (typeof orderId !== 'string' || !mongoose.Types.ObjectId.isValid(orderId)) {
          if (typeof ack === 'function') ack({ ok: false, error: 'Invalid order ID' });
          return;
        }

        const order = await Order.findById(orderId).select(
          '_id customerId restaurantId deliveryPartnerId orderStatus'
        );
        if (!order) {
          if (typeof ack === 'function') ack({ ok: false, error: 'Order not found' });
          return;
        }

        // Re-fetch current user role/approval state so room authorization reflects latest DB state
        const freshUser = await User.findById(user._id).select(
          'role accountStatus deliveryProfile.approvalStatus'
        );
        if (!freshUser || freshUser.accountStatus === ACCOUNT_STATUS.SUSPENDED) {
          if (typeof ack === 'function') ack({ ok: false, error: 'Unauthorized' });
          return;
        }

        let authorized = freshUser.role === ROLES.ADMIN;

        if (freshUser.role === ROLES.CUSTOMER && order.customerId?.toString() === uid) {
          authorized = true;
        } else if (
          freshUser.role === ROLES.DELIVERY &&
          freshUser.deliveryProfile?.approvalStatus === APPROVAL_STATUS.APPROVED &&
          order.deliveryPartnerId?.toString() === uid
        ) {
          authorized = true;
        } else if (freshUser.role === ROLES.RESTAURANT) {
          const rest = await Restaurant.findOne({
            _id: order.restaurantId,
            ownerId: user._id,
          }).select('_id');
          if (rest) authorized = true;
        }

        if (!authorized) {
          socket.emit('order:error', {
            orderId,
            message: 'You are not authorized to subscribe to this order.',
          });
          if (typeof ack === 'function') ack({ ok: false, error: 'Forbidden' });
          return;
        }

        await socket.join(`order:${order._id.toString()}`);
        if (typeof ack === 'function') {
          ack({ ok: true, orderId: order._id.toString(), orderStatus: order.orderStatus });
        }
      } catch {
        if (typeof ack === 'function') ack({ ok: false, error: 'Failed to join order room' });
      }
    });

    socket.on('order:leave', (orderId) => {
      if (typeof orderId === 'string' && orderId.trim()) {
        socket.leave(`order:${orderId.trim()}`);
      }
    });
  });

  return ioInstance;
}

export function getIO() {
  return ioInstance;
}

export function evictUserFromOrderRoom(userId, orderId) {
  if (!ioInstance || !userId || !orderId) return;
  ioInstance.in(`user:${userId.toString()}`).socketsLeave(`order:${orderId.toString()}`);
}

export async function syncDeliveryPartnerRoom(userId, approvalStatus) {
  if (!ioInstance || !userId) return;
  const userRoom = `user:${userId.toString()}`;
  if (approvalStatus === APPROVAL_STATUS.APPROVED) {
    ioInstance.in(userRoom).socketsJoin('delivery:approved');
  } else {
    ioInstance.in(userRoom).socketsLeave('delivery:approved');
  }
}

export function disconnectUserSockets(userId) {
  if (!ioInstance || !userId) return;
  ioInstance.in(`user:${userId.toString()}`).disconnectSockets(true);
}

/**
 * Emits an order event cleanly across authorized rooms using chained targeting
 * so sockets present in multiple rooms (e.g. user + order) receive it exactly once.
 */
export function emitToOrder(order, event, payload, options = {}) {
  if (!ioInstance || !order) return;
  const includeAdmin = options.includeAdmin !== false;
  const orderId = order._id.toString();

  let target = ioInstance.to(`order:${orderId}`);
  if (order.customerId) {
    target = target.to(`user:${order.customerId.toString()}`);
  }
  if (order.restaurantId) {
    target = target.to(`restaurant:${order.restaurantId.toString()}`);
  }
  if (order.deliveryPartnerId) {
    target = target.to(`user:${order.deliveryPartnerId.toString()}`);
  }
  if (includeAdmin) {
    target = target.to(`role:${ROLES.ADMIN}`);
  }

  target.emit(event, payload);
}

/**
 * Broadcasts an open delivery assignment only to approved delivery partners
 * who have not declined or released the assignment.
 */
export function emitDeliveryAssignmentOffer(assignment, event, payload = {}) {
  if (!ioInstance) return;
  const enrichedPayload = {
    eventId: payload.eventId || crypto.randomUUID(),
    ...payload,
  };
  const declinedSet = new Set((assignment?.declinedBy || []).map((id) => id.toString()));
  let target = ioInstance.to('delivery:approved');
  if (declinedSet.size > 0) {
    target = target.except(Array.from(declinedSet).map((id) => `user:${id}`));
  }
  target.emit(event, enrichedPayload);
}

export function emitToUser(userId, event, payload) {
  if (!ioInstance || !userId) return;
  ioInstance.to(`user:${userId.toString()}`).emit(event, payload);
}

export function emitToRole(role, event, payload) {
  if (!ioInstance || !role) return;
  ioInstance.to(`role:${role}`).emit(event, payload);
}
