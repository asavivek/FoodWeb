import { Server } from 'socket.io';
import { env } from '../config/env.js';
import { verifyAccessToken } from '../utils/jwt.js';
import { User } from '../models/User.js';
import { Restaurant } from '../models/Restaurant.js';
import { Order } from '../models/Order.js';
import { ROLES } from '../utils/constants.js';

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

      socket.user = user;
      next();
    } catch {
      next(new Error('Invalid or expired socket token'));
    }
  });

  ioInstance.on('connection', async (socket) => {
    const user = socket.user;
    // Join personal user room and role room
    socket.join(`user:${user._id.toString()}`);
    socket.join(`role:${user.role}`);

    if (user.role === ROLES.RESTAURANT) {
      const restaurant = await Restaurant.findOne({ ownerId: user._id }).select('_id');
      if (restaurant) {
        socket.join(`restaurant:${restaurant._id.toString()}`);
      }
    }

    // Authorized order room subscription
    socket.on('order:join', async (orderId) => {
      try {
        if (!orderId) return;
        const order = await Order.findById(orderId);
        if (!order) return;

        const uid = user._id.toString();
        let authorized = user.role === ROLES.ADMIN;

        if (order.customerId.toString() === uid) authorized = true;
        if (order.deliveryPartnerId && order.deliveryPartnerId.toString() === uid) {
          authorized = true;
        }
        if (user.role === ROLES.RESTAURANT) {
          const rest = await Restaurant.findOne({ _id: order.restaurantId, ownerId: user._id });
          if (rest) authorized = true;
        }

        if (authorized) {
          socket.join(`order:${order._id.toString()}`);
        }
      } catch {
        // Ignore invalid room join
      }
    });

    socket.on('order:leave', (orderId) => {
      if (orderId) socket.leave(`order:${orderId}`);
    });
  });

  return ioInstance;
}

export function getIO() {
  return ioInstance;
}

export function emitToOrder(order, event, payload) {
  if (!ioInstance || !order) return;
  ioInstance.to(`order:${order._id.toString()}`).emit(event, payload);
  ioInstance.to(`user:${order.customerId.toString()}`).emit(event, payload);
  ioInstance.to(`restaurant:${order.restaurantId.toString()}`).emit(event, payload);
  if (order.deliveryPartnerId) {
    ioInstance.to(`user:${order.deliveryPartnerId.toString()}`).emit(event, payload);
  }
  ioInstance.to(`role:${ROLES.ADMIN}`).emit(event, payload);
}

export function emitToUser(userId, event, payload) {
  if (!ioInstance || !userId) return;
  ioInstance.to(`user:${userId.toString()}`).emit(event, payload);
}

export function emitToRole(role, event, payload) {
  if (!ioInstance || !role) return;
  ioInstance.to(`role:${role}`).emit(event, payload);
}
