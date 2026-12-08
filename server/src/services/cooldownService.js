import crypto from 'crypto';
import { env } from '../config/env.js';
import { EmailCooldown } from '../models/EmailCooldown.js';

function getCooldownHmacKey() {
  if (env.NODE_ENV === 'production' && !env.COOKIE_SECRET) {
    throw new Error('COOKIE_SECRET must be configured in production for email cooldown hashing.');
  }
  return env.COOKIE_SECRET || 'foodweb_dev_cookie_cooldown_hmac_key_do_not_use_in_prod';
}

export function hashCooldownEmail(email) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  return crypto
    .createHmac('sha256', getCooldownHmacKey())
    .update(`email-cooldown:${normalizedEmail}`)
    .digest('hex');
}

function getEffectiveCooldownSeconds(overrideSeconds) {
  const raw =
    overrideSeconds !== undefined ? Number(overrideSeconds) : Number(env.EMAIL_COOLDOWN_SECONDS);
  if (!Number.isFinite(raw) || raw < 0) return 60;
  return raw;
}

/**
 * Atomically enforces a per-email cooldown keyed by SHA-256 emailHash (no plaintext email stored).
 * Ensures concurrent requests cannot race past the cooldown window.
 */
export async function claimEmailCooldown(action, email, { cooldownSeconds } = {}) {
  const effectiveSeconds = getEffectiveCooldownSeconds(cooldownSeconds);
  if (effectiveSeconds <= 0) {
    return { allowed: true, retryAfterSeconds: 0 };
  }

  const emailHash = hashCooldownEmail(email);
  const now = new Date();
  const cooldownMs = effectiveSeconds * 1000;
  const nextAllowedAt = new Date(now.getTime() + cooldownMs);
  const expiresAt = new Date(now.getTime() + Math.max(cooldownMs, 60000));

  const claimedExisting = await EmailCooldown.findOneAndUpdate(
    { action, emailHash, availableAt: { $lte: now } },
    { $set: { availableAt: nextAllowedAt, expiresAt } },
    { new: true }
  );
  if (claimedExisting) {
    return { allowed: true, retryAfterSeconds: 0 };
  }

  try {
    await EmailCooldown.create({
      action,
      emailHash,
      availableAt: nextAllowedAt,
      expiresAt,
    });
    return { allowed: true, retryAfterSeconds: 0 };
  } catch (err) {
    if (err?.code !== 11000) throw err;
  }

  // Concurrent racer won initial create; check if window is active or expired right now
  const retryClaim = await EmailCooldown.findOneAndUpdate(
    { action, emailHash, availableAt: { $lte: new Date() } },
    { $set: { availableAt: nextAllowedAt, expiresAt } },
    { new: true }
  );
  if (retryClaim) {
    return { allowed: true, retryAfterSeconds: 0 };
  }

  const currentDoc = await EmailCooldown.findOne({ action, emailHash }).select('availableAt');
  const remainingMs = currentDoc?.availableAt
    ? Math.max(1000, currentDoc.availableAt.getTime() - Date.now())
    : cooldownMs;

  return {
    allowed: false,
    retryAfterSeconds: Math.ceil(remainingMs / 1000),
  };
}

/**
 * Records the cooldown window after initial registration verification dispatch.
 */
export async function seedEmailCooldown(action, email, { cooldownSeconds } = {}) {
  const effectiveSeconds = getEffectiveCooldownSeconds(cooldownSeconds);
  if (effectiveSeconds <= 0) return;

  const emailHash = hashCooldownEmail(email);
  const now = new Date();
  const cooldownMs = effectiveSeconds * 1000;
  const nextAllowedAt = new Date(now.getTime() + cooldownMs);
  const expiresAt = new Date(now.getTime() + Math.max(cooldownMs, 60000));

  try {
    await EmailCooldown.findOneAndUpdate(
      { action, emailHash },
      { $set: { availableAt: nextAllowedAt, expiresAt } },
      { upsert: true, new: true }
    );
  } catch (err) {
    if (err?.code !== 11000) throw err;
  }
}
