import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load server/.env if present, then root .env as fallback
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

export const env = {
  NODE_ENV: process.env.NODE_ENV || 'development',
  PORT: Number(process.env.PORT) || 5000,
  CLIENT_URL: process.env.CLIENT_URL || 'http://localhost:5173',
  SERVER_URL: process.env.SERVER_URL || 'http://localhost:5000',
  MONGODB_URI: process.env.MONGODB_URI || '',
  JWT_ACCESS_SECRET: process.env.JWT_ACCESS_SECRET || '',
  JWT_REFRESH_SECRET: process.env.JWT_REFRESH_SECRET || '',
  JWT_ACCESS_EXPIRES: process.env.JWT_ACCESS_EXPIRES || '15m',
  JWT_REFRESH_EXPIRES: process.env.JWT_REFRESH_EXPIRES || '7d',
  COOKIE_SECRET: process.env.COOKIE_SECRET || '',
  CLOUDINARY_CLOUD_NAME: process.env.CLOUDINARY_CLOUD_NAME || '',
  CLOUDINARY_API_KEY: process.env.CLOUDINARY_API_KEY || '',
  CLOUDINARY_API_SECRET: process.env.CLOUDINARY_API_SECRET || '',
  RAZORPAY_KEY_ID: process.env.RAZORPAY_KEY_ID || '',
  RAZORPAY_KEY_SECRET: process.env.RAZORPAY_KEY_SECRET || '',
  RAZORPAY_WEBHOOK_SECRET: process.env.RAZORPAY_WEBHOOK_SECRET || '',
  ALLOW_PAYMENT_SANDBOX:
    process.env.ALLOW_PAYMENT_SANDBOX !== undefined
      ? process.env.ALLOW_PAYMENT_SANDBOX === 'true'
      : true,
  EMAIL_HOST: process.env.EMAIL_HOST || '',
  EMAIL_PORT: Number(process.env.EMAIL_PORT) || 587,
  EMAIL_USER: process.env.EMAIL_USER || '',
  EMAIL_PASSWORD: process.env.EMAIL_PASSWORD || '',
  EMAIL_FROM: process.env.EMAIL_FROM || 'FoodWeb <noreply@foodweb.app>',
  EMAIL_COOLDOWN_SECONDS:
    process.env.EMAIL_COOLDOWN_SECONDS !== undefined && process.env.EMAIL_COOLDOWN_SECONDS !== ''
      ? Number(process.env.EMAIL_COOLDOWN_SECONDS)
      : 60,
  EMAIL_OUTBOX_ENCRYPTION_KEY: process.env.EMAIL_OUTBOX_ENCRYPTION_KEY || '',
  GOOGLE_MAPS_API_KEY: process.env.GOOGLE_MAPS_API_KEY || '',
};

const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

/**
 * Parses, validates, and normalizes CLIENT_URL (supports comma-separated origin lists).
 * Production requires HTTPS URLs and rejects localhost/loopback or unsafe schemes.
 */
export function normalizeAndValidateClientUrl(
  rawValue,
  { isProduction = env.NODE_ENV === 'production' } = {}
) {
  const entries = String(rawValue || '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);

  if (entries.length === 0) {
    if (isProduction) {
      throw new Error('CLIENT_URL must be configured with a valid HTTPS URL in production.');
    }
    return {
      primaryUrl: 'http://localhost:5173',
      allowedOrigins: ['http://localhost:5173'],
    };
  }

  const normalized = entries.map((entry) => {
    if (/[\s\r\n\0]/.test(entry)) {
      throw new Error('CLIENT_URL contains invalid whitespace or control characters.');
    }

    let parsed;
    try {
      parsed = new URL(entry);
    } catch {
      throw new Error('CLIENT_URL must contain valid HTTP(S) URLs.');
    }

    if (isProduction) {
      if (parsed.protocol !== 'https:') {
        throw new Error('CLIENT_URL must use HTTPS in production.');
      }
      if (LOCAL_HOSTNAMES.has(parsed.hostname.toLowerCase())) {
        throw new Error('CLIENT_URL cannot point to localhost in production.');
      }
    } else if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new Error('CLIENT_URL must use http:// or https://.');
    }

    const cleanPath = parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/, '');
    return `${parsed.origin}${cleanPath}`;
  });

  return {
    primaryUrl: normalized[0],
    allowedOrigins: normalized,
  };
}

export function getPrimaryClientUrl() {
  return normalizeAndValidateClientUrl(env.CLIENT_URL, {
    isProduction: env.NODE_ENV === 'production',
  }).primaryUrl;
}

export function validateSecurityEnv() {
  const rawOutboxKey = String(env.EMAIL_OUTBOX_ENCRYPTION_KEY || '').trim();
  const isProd = env.NODE_ENV === 'production';

  if (isProd) {
    const required = [
      'MONGODB_URI',
      'JWT_ACCESS_SECRET',
      'JWT_REFRESH_SECRET',
      'COOKIE_SECRET',
      'CLIENT_URL',
      'EMAIL_OUTBOX_ENCRYPTION_KEY',
    ];
    const missing = required.filter((k) => !env[k]);
    if (missing.length > 0) {
      throw new Error(`Missing required production environment variables: ${missing.join(', ')}`);
    }
    normalizeAndValidateClientUrl(env.CLIENT_URL, { isProduction: true });
  }

  // Validate EMAIL_OUTBOX_ENCRYPTION_KEY format and strength independently of SMTP configuration
  if (rawOutboxKey) {
    let validKey = false;
    let decoded = null;
    if (/^[0-9a-f]{64}$/i.test(rawOutboxKey)) {
      decoded = Buffer.from(rawOutboxKey, 'hex');
      validKey = decoded.length === 32;
    } else {
      const normalized = rawOutboxKey.replace(/\s+/g, '');
      const b64 = Buffer.from(normalized, 'base64');
      if (
        b64.length === 32 &&
        b64.toString('base64').replace(/=+$/, '') === normalized.replace(/=+$/, '')
      ) {
        decoded = b64;
        validKey = true;
      }
    }
    if (!validKey || !decoded || new Set(decoded).size < 8) {
      throw new Error(
        'EMAIL_OUTBOX_ENCRYPTION_KEY must be a strong 32-byte key (64-char hex or base64) with sufficient entropy.'
      );
    }
  }
}
