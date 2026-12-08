import crypto from 'crypto';
import { env } from '../config/env.js';

const AAD = Buffer.from('foodweb-email-outbox-v1', 'utf8');
const MIN_DISTINCT_KEY_BYTES = 8;

function isStrongKeyBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length !== 32) return false;
  return new Set(buf).size >= MIN_DISTINCT_KEY_BYTES;
}

/**
 * Parses and strength-checks a 32-byte encryption key encoded as 64-char hex or base64.
 * Returns null when missing, malformed, or weak without generating automatic keys.
 */
export function parseEncryptionKey(rawKey) {
  const raw = String(rawKey || '').trim();
  if (!raw) return null;

  if (/^[0-9a-f]{64}$/i.test(raw)) {
    const hexBuf = Buffer.from(raw, 'hex');
    return isStrongKeyBuffer(hexBuf) ? hexBuf : null;
  }

  try {
    const normalizedInput = raw.replace(/\s+/g, '');
    const b64 = Buffer.from(normalizedInput, 'base64');
    if (b64.length === 32 && b64.toString('base64').replace(/=+$/, '') === normalizedInput.replace(/=+$/, '')) {
      return isStrongKeyBuffer(b64) ? b64 : null;
    }
  } catch {
    return null;
  }

  return null;
}

export function isOutboxEncryptionConfigured() {
  return Boolean(parseEncryptionKey(env.EMAIL_OUTBOX_ENCRYPTION_KEY));
}

/**
 * Validates EMAIL_OUTBOX_ENCRYPTION_KEY format and strength independently of SMTP configuration.
 * Whenever a key is set (in any environment), invalid/weak values throw immediately.
 * In production (or when requireKey is true), missing keys are rejected regardless of SMTP status.
 */
export function validateEmailEncryptionKey({
  requireKey = env.NODE_ENV === 'production',
} = {}) {
  const raw = String(env.EMAIL_OUTBOX_ENCRYPTION_KEY || '').trim();
  if (!raw) {
    if (requireKey) {
      throw new Error(
        'EMAIL_OUTBOX_ENCRYPTION_KEY must be configured when email outbox is enabled in production.'
      );
    }
    return { configured: false, valid: false };
  }

  const parsed = parseEncryptionKey(raw);
  if (!parsed) {
    throw new Error(
      'EMAIL_OUTBOX_ENCRYPTION_KEY must be a strong 32-byte key (64-char hex or base64) with sufficient entropy.'
    );
  }

  return { configured: true, valid: true };
}

export function encryptOutboxPayload(payload) {
  const key = parseEncryptionKey(env.EMAIL_OUTBOX_ENCRYPTION_KEY);
  if (!key) {
    throw new Error('EMAIL_OUTBOX_ENCRYPTION_KEY is missing or invalid.');
  }

  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(AAD);

  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return {
    algorithm: 'aes-256-gcm',
    iv: iv.toString('hex'),
    authTag: authTag.toString('hex'),
    ciphertext: encrypted.toString('hex'),
  };
}

export function decryptOutboxPayload(envelope) {
  const key = parseEncryptionKey(env.EMAIL_OUTBOX_ENCRYPTION_KEY);
  if (!key) {
    throw new Error('EMAIL_OUTBOX_ENCRYPTION_KEY is missing or invalid.');
  }

  if (
    !envelope ||
    typeof envelope !== 'object' ||
    Array.isArray(envelope) ||
    envelope.algorithm !== 'aes-256-gcm' ||
    typeof envelope.iv !== 'string' ||
    typeof envelope.authTag !== 'string' ||
    typeof envelope.ciphertext !== 'string' ||
    !/^[0-9a-f]{24}$/i.test(envelope.iv) ||
    !/^[0-9a-f]{32}$/i.test(envelope.authTag) ||
    !/^[0-9a-f]+$/i.test(envelope.ciphertext) ||
    envelope.ciphertext.length % 2 !== 0
  ) {
    throw new Error('Invalid encrypted outbox payload envelope.');
  }

  const iv = Buffer.from(envelope.iv, 'hex');
  const authTag = Buffer.from(envelope.authTag, 'hex');
  const ciphertext = Buffer.from(envelope.ciphertext, 'hex');

  if (iv.length !== 12 || authTag.length !== 16 || ciphertext.length === 0) {
    throw new Error('Invalid encrypted outbox payload envelope.');
  }

  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv, {
      authTagLength: 16,
    });
    decipher.setAAD(AAD);
    decipher.setAuthTag(authTag);

    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    const parsed = JSON.parse(decrypted.toString('utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Invalid decrypted outbox payload.');
    }
    return parsed;
  } catch {
    throw new Error('Failed to decrypt encrypted outbox payload.');
  }
}
