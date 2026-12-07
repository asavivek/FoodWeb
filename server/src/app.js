import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import morgan from 'morgan';
import { env } from './config/env.js';
import { getDatabaseHealth } from './config/db.js';
import { apiRateLimiter } from './middleware/rateLimiter.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import authRoutes from './routes/authRoutes.js';
import userRoutes from './routes/userRoutes.js';
import restaurantRoutes from './routes/restaurantRoutes.js';
import menuRoutes from './routes/menuRoutes.js';
import cartRoutes from './routes/cartRoutes.js';
import couponRoutes from './routes/couponRoutes.js';
import uploadRoutes from './routes/uploadRoutes.js';
import orderRoutes from './routes/orderRoutes.js';
import restaurantOrderRoutes from './routes/restaurantOrderRoutes.js';
import deliveryRoutes from './routes/deliveryRoutes.js';
import paymentRoutes from './routes/paymentRoutes.js';
import notificationRoutes from './routes/notificationRoutes.js';
import reviewRoutes from './routes/reviewRoutes.js';
import supportRoutes from './routes/supportRoutes.js';
import adminRoutes from './routes/adminRoutes.js';

export function createApp() {
  const app = express();

  app.set('trust proxy', 1);

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );

  const allowedOrigins = (env.CLIENT_URL || 'http://localhost:5173')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  app.use(
    cors({
      origin(origin, callback) {
        const normalized = origin ? origin.replace(/\/+$/, '') : '';
        if (!origin || allowedOrigins.includes(normalized)) {
          return callback(null, true);
        }
        return callback(new Error(`CORS policy blocked origin: ${origin}`));
      },
      credentials: true,
    })
  );

  // Preserve rawBody for Razorpay webhook HMAC verification
  app.use(
    express.json({
      limit: '2mb',
      verify: (req, res, buf) => {
        if (req.originalUrl.includes('/payments/webhook')) {
          req.rawBody = buf.toString('utf8');
        }
      },
    })
  );
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));
  app.use(cookieParser(env.COOKIE_SECRET || 'foodweb_dev_cookie_secret'));

  if (env.NODE_ENV === 'development') {
    app.use(morgan('dev'));
  }

  app.use('/api', apiRateLimiter);

  app.get('/api/v1/health', (req, res) => {
    const db = getDatabaseHealth();
    const statusCode = db.connected ? 200 : 503;
    res.status(statusCode).json({
      success: db.connected,
      message: db.connected ? 'FoodWeb API is healthy' : 'Database connection unavailable',
      data: {
        status: db.connected ? 'OK' : 'DEGRADED',
        database: db.status,
        dbState: {
          readyState: db.readyState,
          reconnectCount: db.reconnectCount,
          lastConnectedAt: db.lastConnectedAt,
          lastDisconnectedAt: db.lastDisconnectedAt,
        },
        environment: env.NODE_ENV,
        timestamp: new Date().toISOString(),
      },
    });
  });

  // API v1 Routes
  app.use('/api/v1/auth', authRoutes);
  app.use('/api/v1/users', userRoutes);
  app.use('/api/v1/restaurants', restaurantRoutes);
  app.use('/api/v1/menu', menuRoutes);
  app.use('/api/v1/cart', cartRoutes);
  app.use('/api/v1/coupons', couponRoutes);
  app.use('/api/v1/uploads', uploadRoutes);
  app.use('/api/v1/orders', orderRoutes);
  app.use('/api/v1/restaurant/orders', restaurantOrderRoutes);
  app.use('/api/v1/delivery', deliveryRoutes);
  app.use('/api/v1/payments', paymentRoutes);
  app.use('/api/v1/notifications', notificationRoutes);
  app.use('/api/v1/reviews', reviewRoutes);
  app.use('/api/v1/support', supportRoutes);
  app.use('/api/v1/admin', adminRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
