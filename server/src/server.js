import http from 'http';
import { connectDB } from './config/db.js';
import { env, validateSecurityEnv } from './config/env.js';
import { createApp } from './app.js';
import { initSocketServer } from './sockets/index.js';

async function bootstrap() {
  validateSecurityEnv();
  await connectDB();

  const app = createApp();
  const httpServer = http.createServer(app);
  initSocketServer(httpServer);

  httpServer.listen(env.PORT, '0.0.0.0', () => {
    console.log(`FoodWeb server running in ${env.NODE_ENV} mode on port ${env.PORT}`);
  });
}

bootstrap().catch((err) => {
  console.error('Failed to start FoodWeb server:', err.message);
  process.exit(1);
});
