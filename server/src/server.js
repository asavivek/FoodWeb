import http from 'http';
import { connectDB, disconnectDB, ensureSafeIndexes } from './config/db.js';
import { env, validateSecurityEnv } from './config/env.js';
import { createApp } from './app.js';
import { getIO, initSocketServer } from './sockets/index.js';
import { Order } from './models/Order.js';
import { Restaurant } from './models/Restaurant.js';
import { DeliveryAssignment } from './models/DeliveryAssignment.js';
import { Refund } from './models/Refund.js';
import { Transaction } from './models/Transaction.js';
import { EmailCooldown } from './models/EmailCooldown.js';
import { PasswordResetToken } from './models/PasswordResetToken.js';
import { EmailOutbox } from './models/EmailOutbox.js';
import { startEmailWorker, stopEmailWorker } from './services/emailOutboxService.js';

export function setupGracefulShutdown(httpServer, { onExit } = {}) {
  let shuttingDown = false;

  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;

    if (env.NODE_ENV !== 'test') {
      console.info(`[Server] Received ${signal}. Closing HTTP, Socket.IO, and MongoDB connections...`);
    }

    const forceTimer = setTimeout(() => {
      if (env.NODE_ENV !== 'test') {
        console.error('[Server] Forced exit after shutdown timeout');
      }
      if (onExit) onExit(1);
      else process.exit(1);
    }, 10000);
    forceTimer.unref?.();

    try {
      const io = getIO();
      if (io) {
        await new Promise((resolve) => io.close(() => resolve()));
      }
      if (httpServer && httpServer.listening) {
        await new Promise((resolve) => httpServer.close(() => resolve()));
      }
      await stopEmailWorker();
      await disconnectDB();
      clearTimeout(forceTimer);
      if (onExit) onExit(0);
      else process.exit(0);
    } catch (err) {
      clearTimeout(forceTimer);
      console.error('[Server] Error during graceful shutdown:', err?.message);
      if (onExit) onExit(1);
      else process.exit(1);
    }
  };

  return shutdown;
}

async function bootstrap() {
  validateSecurityEnv();
  await connectDB();
  await ensureSafeIndexes([
    Order,
    Restaurant,
    DeliveryAssignment,
    Refund,
    Transaction,
    EmailCooldown,
    PasswordResetToken,
    EmailOutbox,
  ]);

  const app = createApp();
  const httpServer = http.createServer(app);
  initSocketServer(httpServer);

  const shutdown = setupGracefulShutdown(httpServer);

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('unhandledRejection', (reason) => {
    console.error('[UnhandledRejection]', reason instanceof Error ? reason.message : reason);
  });
  process.on('uncaughtException', (err) => {
    console.error('[UncaughtException]', err?.message);
    shutdown('uncaughtException');
  });

  httpServer.listen(env.PORT, '0.0.0.0', () => {
    console.log(`FoodWeb server running in ${env.NODE_ENV} mode on port ${env.PORT}`);
  });
  await startEmailWorker();
}

if (process.argv[1] && process.argv[1].endsWith('server.js')) {
  bootstrap().catch((err) => {
    console.error('Failed to start FoodWeb server:', err.message);
    process.exit(1);
  });
}
