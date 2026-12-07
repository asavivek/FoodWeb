import mongoose from 'mongoose';
import { env } from './env.js';

export async function connectDB(uriOverride) {
  const uri = uriOverride || env.MONGODB_URI;
  if (!uri) {
    throw new Error(
      'MONGODB_URI is not configured. Please set MONGODB_URI in server/.env (or .env).'
    );
  }

  mongoose.set('strictQuery', true);
  const conn = await mongoose.connect(uri, {
    autoIndex: true,
  });

  return conn;
}

export async function disconnectDB() {
  await mongoose.disconnect();
}
