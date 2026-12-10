import mongoose from 'mongoose';
import { env } from './env.js';

const dbState = {
  lastError: null,
  lastConnectedAt: null,
  lastDisconnectedAt: null,
  reconnectCount: 0,
  listenersAttached: false,
};

const READY_STATE_LABELS = {
  0: 'DISCONNECTED',
  1: 'CONNECTED',
  2: 'CONNECTING',
  3: 'DISCONNECTING',
};

function sanitizeDbErrorMessage(message = '') {
  return String(message).replace(/mongodb(\+srv)?:\/\/[^@\s]+@/gi, 'mongodb$1://<redacted>@');
}

export function attachConnectionListeners() {
  if (dbState.listenersAttached) return;
  dbState.listenersAttached = true;

  mongoose.connection.on('connected', () => {
    dbState.lastConnectedAt = new Date().toISOString();
    dbState.lastError = null;
  });

  mongoose.connection.on('reconnected', () => {
    dbState.reconnectCount += 1;
    dbState.lastConnectedAt = new Date().toISOString();
    dbState.lastError = null;
    if (env.NODE_ENV !== 'test') {
      console.info(`[MongoDB] Reconnected (count=${dbState.reconnectCount})`);
    }
  });

  mongoose.connection.on('disconnected', () => {
    dbState.lastDisconnectedAt = new Date().toISOString();
    if (env.NODE_ENV !== 'test') {
      console.warn('[MongoDB] Disconnected from database');
    }
  });

  mongoose.connection.on('error', (err) => {
    dbState.lastError = sanitizeDbErrorMessage(err?.message || 'Database connection error');
    if (env.NODE_ENV !== 'test') {
      console.error('[MongoDB] Connection error:', dbState.lastError);
    }
  });
}

export async function connectDB(uriOverride, options = {}) {
  const uri = uriOverride || env.MONGODB_URI;
  if (!uri) {
    throw new Error(
      'MONGODB_URI is not configured. Please set MONGODB_URI in server/.env (or .env).'
    );
  }

  attachConnectionListeners();
  mongoose.set('strictQuery', true);

  const maxRetries = options.maxRetries ?? (env.NODE_ENV === 'test' ? 1 : 3);
  const baseDelayMs = options.baseDelayMs ?? 1500;

  let lastErr;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const conn = await mongoose.connect(uri, {
        autoIndex: true,
        maxPoolSize: options.maxPoolSize ?? 20,
        minPoolSize: options.minPoolSize ?? 2,
        serverSelectionTimeoutMS: options.serverSelectionTimeoutMS ?? 10000,
        socketTimeoutMS: options.socketTimeoutMS ?? 45000,
        heartbeatFrequencyMS: 10000,
      });
      dbState.lastConnectedAt = new Date().toISOString();
      dbState.lastError = null;
      return conn;
    } catch (err) {
      lastErr = err;
      dbState.lastError = sanitizeDbErrorMessage(err?.message);
      if (attempt < maxRetries) {
        const waitMs = baseDelayMs * attempt;
        if (env.NODE_ENV !== 'test') {
          console.warn(
            `[MongoDB] Connection attempt ${attempt}/${maxRetries} failed (${dbState.lastError}). Retrying in ${waitMs}ms...`
          );
        }
        await new Promise((r) => setTimeout(r, waitMs));
      }
    }
  }

  throw new Error(sanitizeDbErrorMessage(lastErr?.message || 'Failed to connect to MongoDB'));
}

export async function disconnectDB() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}

export function getDatabaseHealth() {
  const readyState = mongoose.connection.readyState;
  return {
    connected: readyState === 1,
    readyState,
    status: READY_STATE_LABELS[readyState] || 'UNKNOWN',
    host: mongoose.connection.host || null,
    name: mongoose.connection.name || null,
    reconnectCount: dbState.reconnectCount,
    lastConnectedAt: dbState.lastConnectedAt,
    lastDisconnectedAt: dbState.lastDisconnectedAt,
    lastError: dbState.lastError,
  };
}

/**
 * Reconciles schema unique indexes against existing collections so legacy
 * non-unique indexes with matching keys (e.g. `orderId_1`, `ownerId_1`)
 * do not trigger MongoDB IndexOptionsConflict and silently skip uniqueness.
 */
export async function ensureSafeIndexes(models = []) {
  for (const Model of models) {
    let existingIndexes = [];
    try {
      existingIndexes = await Model.collection.indexes();
    } catch (err) {
      // Collection does not exist yet — createIndexes() will create it cleanly
      if (err?.code === 26 || err?.codeName === 'NamespaceNotFound') {
        await Model.createIndexes();
        continue;
      }
      throw err;
    }

    const uniqueKeysMap = new Map();
    Model.schema.eachPath((pathname, schemaType) => {
      if (schemaType?.options?.unique) {
        const key = { [pathname]: 1 };
        uniqueKeysMap.set(JSON.stringify(key), key);
      }
    });
    for (const [fields, options] of Model.schema.indexes()) {
      if (options?.unique) {
        uniqueKeysMap.set(JSON.stringify(fields), fields);
      }
    }

    for (const [expectedKeyJson] of uniqueKeysMap.entries()) {
      const stale = existingIndexes.find(
        (idx) =>
          idx.name !== '_id_' &&
          JSON.stringify(idx.key) === expectedKeyJson &&
          !idx.unique
      );
      if (stale) {
        try {
          await Model.collection.dropIndex(stale.name);
          if (env.NODE_ENV !== 'test') {
            console.info(
              `[MongoDB] Replaced non-unique index ${Model.collection.name}.${stale.name} with unique constraint`
            );
          }
        } catch (dropErr) {
          if (dropErr?.code !== 27 && dropErr?.codeName !== 'IndexNotFound') {
            throw dropErr;
          }
        }
      }
    }

    await Model.createIndexes();
  }
}

/**
 * Executes a callback inside a MongoDB ACID transaction when supported (Atlas replica sets).
 * Standalone fallback is strictly restricted to non-production test/dev environments.
 */
export async function runWithOptionalTransaction(work) {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    return result;
  } catch (err) {
    const msg = err?.message || '';
    const unsupportedReplicaTx =
      msg.includes('Transaction numbers are only allowed on a replica set member') ||
      msg.includes('does not support retryable writes') ||
      err?.code === 20;

    if (unsupportedReplicaTx && env.NODE_ENV !== 'production') {
      return work(null);
    }

    if (unsupportedReplicaTx) {
      const txErr = new Error(
        'Database replica-set transactions are required in production but unavailable.'
      );
      txErr.statusCode = 503;
      txErr.isOperational = true;
      throw txErr;
    }

    throw err;
  } finally {
    await session.endSession();
  }
}
