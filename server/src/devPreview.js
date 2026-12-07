/**
 * FoodWeb Local Development Preview Launcher
 *
 * Explicitly starts a temporary local MongoDB engine (mongodb-memory-server)
 * seeded with demo data via runSeed() when MONGODB_URI is not configured yet.
 * Production entrypoint remains server/src/server.js.
 */
import http from 'http';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { connectDB } from './config/db.js';
import { env } from './config/env.js';
import { createApp } from './app.js';
import { initSocketServer } from './sockets/index.js';
import { runSeed } from './utils/seed.js';

async function startPreview() {
  let uri = env.MONGODB_URI;
  let mongod = null;

  if (!uri) {
    console.log('[FoodWeb Dev Preview] No MONGODB_URI found. Starting temporary local MongoDB...');
    mongod = await MongoMemoryServer.create();
    uri = mongod.getUri();
  }

  await connectDB(uri);
  await runSeed();

  const app = createApp();
  const httpServer = http.createServer(app);
  initSocketServer(httpServer);

  httpServer.listen(env.PORT, '0.0.0.0', () => {
    console.log(`FoodWeb Dev Preview API running at http://localhost:${env.PORT}`);
  });

  const shutdown = async () => {
    httpServer.close();
    if (mongod) await mongod.stop();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

startPreview().catch((err) => {
  console.error('Failed to start FoodWeb Dev Preview:', err);
  process.exit(1);
});
