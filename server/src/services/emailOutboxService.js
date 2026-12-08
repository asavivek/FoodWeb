import crypto from 'crypto';
import { env } from '../config/env.js';
import { EMAIL_OUTBOX_STATUS, EmailOutbox } from '../models/EmailOutbox.js';
import {
  decryptOutboxPayload,
  encryptOutboxPayload,
  isOutboxEncryptionConfigured,
  validateEmailEncryptionKey,
} from '../utils/cryptoBox.js';
import { stripHeaderControlChars } from '../utils/html.js';
import {
  isEmailConfigured,
  renderPasswordResetEmail,
  renderVerificationEmail,
  sanitizeSmtpError,
  sendEmail,
  validateEmailAddressHeader,
} from './emailService.js';
import { renderEmailTemplate } from './emailTemplates.js';

export const DEFAULT_MAX_ATTEMPTS = 3;
export const DEFAULT_RETRY_BACKOFF_MS = [60 * 1000, 5 * 60 * 1000];
export const STALE_PROCESSING_MS = 120 * 1000;
export const TERMINAL_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
export const DEFAULT_POLL_INTERVAL_MS = 15 * 1000;

const SENSITIVE_TEMPLATE_KEYS = new Set(['VERIFY_EMAIL', 'PASSWORD_RESET']);

const TEMPLATE_DATA_RULES = Object.freeze({
  title: { type: 'string', maxLen: 200 },
  message: { type: 'string', maxLen: 1000 },
  category: { type: 'string', maxLen: 80 },
  orderId: { type: 'string', maxLen: 100 },
  orderNumber: { type: 'string', maxLen: 100 },
  restaurantName: { type: 'string', maxLen: 200 },
  total: { type: 'number', min: 0 },
  paymentMethod: { type: 'string', maxLen: 60 },
  paymentStatus: { type: 'string', maxLen: 60 },
  orderStatus: { type: 'string', maxLen: 60 },
  refundAmount: { type: 'number', min: 0 },
  ticketNumber: { type: 'string', maxLen: 100 },
  ticketStatus: { type: 'string', maxLen: 60 },
  approvalStatus: { type: 'string', maxLen: 60 },
  accountStatus: { type: 'string', maxLen: 60 },
  eventType: { type: 'string', maxLen: 80 },
  reason: { type: 'string', maxLen: 1000 },
  ctaPath: { type: 'string', maxLen: 240 },
  ctaLabel: { type: 'string', maxLen: 60 },
});

export const ALLOWED_TEMPLATE_DATA_KEYS = new Set(Object.keys(TEMPLATE_DATA_RULES));

let pollTimer = null;
let activeProcessPromise = null;
let isStopping = false;

export function sanitizeTemplateData(templateData) {
  if (!templateData || typeof templateData !== 'object' || Array.isArray(templateData)) {
    return {};
  }
  const clean = {};
  for (const [key, rule] of Object.entries(TEMPLATE_DATA_RULES)) {
    const val = templateData[key];
    if (val === undefined || val === null) continue;

    if (rule.type === 'string') {
      if (typeof val !== 'string') continue;
      const sanitizedStr = val.replace(/\0/g, '').trim().slice(0, rule.maxLen);
      if (sanitizedStr !== '') {
        clean[key] = sanitizedStr;
      }
    } else if (rule.type === 'number') {
      if (typeof val !== 'number' || !Number.isFinite(val) || val < (rule.min ?? 0)) continue;
      clean[key] = val;
    }
  }
  return clean;
}

function getTerminalExpiryDate(fromDate = new Date()) {
  return new Date(fromDate.getTime() + TERMINAL_RETENTION_MS);
}

function getRetryDelayMs(attemptsJustUsed, backoffSchedule = DEFAULT_RETRY_BACKOFF_MS) {
  const index = Math.max(0, attemptsJustUsed - 1);
  return backoffSchedule[Math.min(index, backoffSchedule.length - 1)] ?? 300000;
}

/**
 * Renders the final HTML/text/subject payload immediately before dispatch.
 * Decrypted authentication tokens are kept strictly in memory and never logged or re-persisted.
 */
function buildRenderableEmail(job) {
  if (SENSITIVE_TEMPLATE_KEYS.has(job.templateKey)) {
    const secretData = decryptOutboxPayload(job.encryptedPayload);
    const rawToken = secretData?.rawToken;
    if (!rawToken || typeof rawToken !== 'string') {
      throw new Error('Decrypted authentication email payload missing token.');
    }

    const userShape = {
      name: job.recipientName || 'there',
      email: job.recipientEmail,
    };

    if (job.templateKey === 'VERIFY_EMAIL') {
      return renderVerificationEmail(userShape, rawToken);
    }
    return renderPasswordResetEmail(userShape, rawToken);
  }

  return renderEmailTemplate(job.templateKey, {
    recipientName: job.recipientName || '',
    recipientEmail: job.recipientEmail || '',
    subject: job.subject || '',
    templateData: sanitizeTemplateData(job.templateData),
  });
}

/**
 * Persists a transactional email job into MongoDB EmailOutbox with idempotent dedupeKey.
 * Sensitive authentication tokens require AES-256-GCM encryption via EMAIL_OUTBOX_ENCRYPTION_KEY.
 */
export async function enqueueEmail({
  dedupeKey,
  templateKey = 'GENERIC_NOTIFICATION',
  recipientUserId = null,
  recipientEmail,
  recipientName = '',
  subject,
  templateData = {},
  sensitivePayload = null,
  wakeWorker = true,
}) {
  const cleanDedupeKey = String(dedupeKey || '').trim();
  if (!cleanDedupeKey) {
    return {
      queued: false,
      persisted: false,
      duplicate: false,
      reason: 'Missing email dedupeKey.',
    };
  }

  const recipientCheck = validateEmailAddressHeader(recipientEmail, { allowDisplayName: false });
  if (!recipientCheck.valid) {
    return {
      queued: false,
      persisted: false,
      duplicate: false,
      reason: 'Invalid recipient email address.',
    };
  }

  const requiresEncryption = SENSITIVE_TEMPLATE_KEYS.has(templateKey) || Boolean(sensitivePayload);
  let encryptedPayload = null;
  if (requiresEncryption) {
    if (!isOutboxEncryptionConfigured()) {
      return {
        queued: false,
        persisted: false,
        duplicate: false,
        encrypted: false,
        reason: 'Email payload encryption key is missing or invalid.',
      };
    }
    if (!sensitivePayload || typeof sensitivePayload !== 'object') {
      return {
        queued: false,
        persisted: false,
        duplicate: false,
        encrypted: false,
        reason: 'Missing sensitive payload for authentication email.',
      };
    }
    encryptedPayload = encryptOutboxPayload(sensitivePayload);
  }

  const safeSubject = stripHeaderControlChars(subject || 'FoodWeb Notification').slice(0, 200);
  const safeData = sanitizeTemplateData(templateData);

  try {
    const job = await EmailOutbox.create({
      dedupeKey: cleanDedupeKey,
      templateKey,
      recipientUserId,
      recipientEmail: recipientCheck.address,
      recipientName: String(recipientName || '').trim().slice(0, 120),
      subject: safeSubject,
      templateData: safeData,
      encryptedPayload,
      status: EMAIL_OUTBOX_STATUS.PENDING,
      attempts: 0,
      maxAttempts: DEFAULT_MAX_ATTEMPTS,
      nextAttemptAt: new Date(),
      expiresAt: null,
    });

    if (wakeWorker && !isStopping && isEmailConfigured()) {
      wakeEmailWorker();
    }

    return {
      queued: true,
      persisted: true,
      duplicate: false,
      encrypted: Boolean(encryptedPayload),
      jobId: job._id.toString(),
    };
  } catch (err) {
    if (err?.code === 11000) {
      return {
        queued: false,
        persisted: true,
        duplicate: true,
        encrypted: Boolean(encryptedPayload),
      };
    }

    const sanitizedErr = sanitizeSmtpError(err);
    if (env.NODE_ENV !== 'test') {
      console.error('[EmailOutboxError] Failed persisting outbox job', {
        templateKey,
        code: err?.code || 'DB_ERROR',
      });
    }
    return {
      queued: false,
      persisted: false,
      duplicate: false,
      reason: sanitizedErr,
    };
  }
}

/**
 * Recovers jobs stranded in PROCESSING after a worker crash or Render spin-down.
 */
export async function recoverStaleProcessingJobs({ staleAfterMs = STALE_PROCESSING_MS } = {}) {
  const now = new Date();
  const cutoff = new Date(now.getTime() - staleAfterMs);

  const [requeuedRes, exhaustedRes] = await Promise.all([
    EmailOutbox.updateMany(
      {
        status: EMAIL_OUTBOX_STATUS.PROCESSING,
        lockedAt: { $lte: cutoff },
        attempts: { $lt: DEFAULT_MAX_ATTEMPTS },
      },
      {
        $set: {
          status: EMAIL_OUTBOX_STATUS.PENDING,
          lockedAt: null,
          workerId: '',
          nextAttemptAt: now,
          expiresAt: null,
          lastError: 'Recovered stale worker lease after interruption.',
        },
      }
    ),
    EmailOutbox.updateMany(
      {
        status: EMAIL_OUTBOX_STATUS.PROCESSING,
        lockedAt: { $lte: cutoff },
        attempts: { $gte: DEFAULT_MAX_ATTEMPTS },
      },
      {
        $set: {
          status: EMAIL_OUTBOX_STATUS.FAILED,
          lockedAt: null,
          workerId: '',
          encryptedPayload: null,
          expiresAt: getTerminalExpiryDate(now),
          lastError: 'Worker lease expired after maximum delivery attempts.',
        },
      }
    ),
  ]);

  return {
    requeued: requeuedRes.modifiedCount || 0,
    failed: exhaustedRes.modifiedCount || 0,
  };
}

/**
 * Atomically claims the next eligible PENDING job so concurrent instances never double-claim.
 */
export async function claimNextPendingEmailJob(workerId, now = new Date()) {
  return EmailOutbox.findOneAndUpdate(
    {
      status: EMAIL_OUTBOX_STATUS.PENDING,
      nextAttemptAt: { $lte: now },
      attempts: { $lt: DEFAULT_MAX_ATTEMPTS },
    },
    {
      $set: {
        status: EMAIL_OUTBOX_STATUS.PROCESSING,
        lockedAt: now,
        workerId,
        lastAttemptAt: now,
      },
      $inc: { attempts: 1 },
    },
    {
      sort: { nextAttemptAt: 1, createdAt: 1 },
      new: true,
    }
  );
}

/**
 * Updates a claimed outbox job only if the current worker still owns its PROCESSING lease.
 */
async function applyFencedJobUpdate(job, updateDoc, { swallowDbError = false } = {}) {
  try {
    const updateRes = await EmailOutbox.updateOne(
      {
        _id: job._id,
        status: EMAIL_OUTBOX_STATUS.PROCESSING,
        workerId: job.workerId,
      },
      updateDoc
    );
    if ((updateRes?.matchedCount ?? 0) === 0) {
      if (env.NODE_ENV !== 'test') {
        console.warn('[EmailOutboxWarning] Skipped stale worker outcome write', {
          jobId: job._id.toString(),
        });
      }
      return false;
    }
    return true;
  } catch (err) {
    if (swallowDbError) {
      return false;
    }
    throw err;
  }
}

/**
 * Executes delivery for a single already-claimed PROCESSING job.
 *
 * NOTE (At-Least-Once Semantics): Delivery is at-least-once rather than exactly-once.
 * If the server crashes after SMTP accepts the message but before the SENT update commits,
 * stale lease recovery resets the job to PENDING and SMTP delivery may be retried once recovered.
 */
export async function deliverClaimedEmailJob(
  job,
  { backoffSchedule = DEFAULT_RETRY_BACKOFF_MS, sender = sendEmail } = {}
) {
  if (!isEmailConfigured()) {
    // SMTP became unconfigured between claim and send: revert claim without consuming an attempt
    const reverted = await applyFencedJobUpdate(
      job,
      {
        $set: { status: EMAIL_OUTBOX_STATUS.PENDING, lockedAt: null, workerId: '', expiresAt: null },
        $inc: { attempts: -1 },
      },
      { swallowDbError: true }
    );
    return { outcome: reverted ? 'PAUSED_UNCONFIGURED' : 'LEASE_LOST' };
  }

  let rendered;
  try {
    rendered = buildRenderableEmail(job);
  } catch (renderErr) {
    const now = new Date();
    const reason = sanitizeSmtpError(renderErr);
    const applied = await applyFencedJobUpdate(job, {
      $set: {
        status: EMAIL_OUTBOX_STATUS.FAILED,
        lockedAt: null,
        workerId: '',
        encryptedPayload: null,
        lastError: reason,
        expiresAt: getTerminalExpiryDate(now),
      },
    });
    return applied ? { outcome: 'FAILED', reason } : { outcome: 'LEASE_LOST' };
  }

  const sendResult = await sender({
    to: job.recipientEmail,
    subject: rendered.subject,
    html: rendered.html,
    text: rendered.text,
  });

  if (sendResult?.sent) {
    const sentAt = new Date();
    const applied = await applyFencedJobUpdate(job, {
      $set: {
        status: EMAIL_OUTBOX_STATUS.SENT,
        sentAt,
        lockedAt: null,
        workerId: '',
        lastError: '',
        providerMessageId: String(sendResult.messageId || ''),
        encryptedPayload: null,
        expiresAt: getTerminalExpiryDate(sentAt),
      },
    });
    return applied
      ? { outcome: 'SENT', messageId: sendResult.messageId || '' }
      : { outcome: 'LEASE_LOST' };
  }

  // SMTP became unconfigured inside transport check -> restore cleanly without burning attempt
  if (sendResult?.configured === false) {
    const reverted = await applyFencedJobUpdate(
      job,
      {
        $set: { status: EMAIL_OUTBOX_STATUS.PENDING, lockedAt: null, workerId: '', expiresAt: null },
        $inc: { attempts: -1 },
      },
      { swallowDbError: true }
    );
    return { outcome: reverted ? 'PAUSED_UNCONFIGURED' : 'LEASE_LOST' };
  }

  const now = new Date();
  const maxAttempts = job.maxAttempts || DEFAULT_MAX_ATTEMPTS;
  const sanitizedErr = sanitizeSmtpError({ message: sendResult?.reason || 'SMTP delivery failed.' });

  if (job.attempts >= maxAttempts) {
    const applied = await applyFencedJobUpdate(job, {
      $set: {
        status: EMAIL_OUTBOX_STATUS.FAILED,
        lockedAt: null,
        workerId: '',
        encryptedPayload: null,
        lastError: sanitizedErr,
        expiresAt: getTerminalExpiryDate(now),
      },
    });
    if (!applied) {
      return { outcome: 'LEASE_LOST' };
    }
    if (env.NODE_ENV !== 'test') {
      console.warn('[EmailOutboxWarning] Max delivery attempts exhausted', {
        jobId: job._id.toString(),
        templateKey: job.templateKey,
        attempts: job.attempts,
      });
    }
    return { outcome: 'FAILED', reason: sanitizedErr };
  }

  const retryDelay = getRetryDelayMs(job.attempts, backoffSchedule);
  const nextAttemptAt = new Date(now.getTime() + retryDelay);

  const applied = await applyFencedJobUpdate(job, {
    $set: {
      status: EMAIL_OUTBOX_STATUS.PENDING,
      lockedAt: null,
      workerId: '',
      nextAttemptAt,
      lastError: sanitizedErr,
      expiresAt: null,
    },
  });

  return applied
    ? { outcome: 'RETRY_SCHEDULED', nextAttemptAt, reason: sanitizedErr }
    : { outcome: 'LEASE_LOST' };
}

/**
 * Runs one bounded worker batch safely with re-entrancy protection and stale recovery.
 */
export async function processOutboxQueue({
  batchSize = 10,
  workerId = `worker-${process.pid}-${crypto.randomBytes(3).toString('hex')}`,
  staleAfterMs = STALE_PROCESSING_MS,
  backoffSchedule = DEFAULT_RETRY_BACKOFF_MS,
  sender = sendEmail,
} = {}) {
  if (isStopping) {
    return { processed: 0, sent: 0, retried: 0, failed: 0, skipped: true };
  }

  if (!isEmailConfigured()) {
    return { processed: 0, sent: 0, retried: 0, failed: 0, pausedUnconfigured: true };
  }

  if (activeProcessPromise) {
    return activeProcessPromise;
  }

  activeProcessPromise = (async () => {
    const recovered = await recoverStaleProcessingJobs({ staleAfterMs });
    let processed = 0;
    let sent = 0;
    let retried = 0;
    let failed = 0;

    while (!isStopping && processed < batchSize) {
      if (!isEmailConfigured()) break;
      const job = await claimNextPendingEmailJob(workerId, new Date());
      if (!job) break;

      processed += 1;
      const result = await deliverClaimedEmailJob(job, { backoffSchedule, sender });
      if (result.outcome === 'SENT') sent += 1;
      else if (result.outcome === 'RETRY_SCHEDULED') retried += 1;
      else if (result.outcome === 'FAILED') failed += 1;
      else if (result.outcome === 'PAUSED_UNCONFIGURED') break;
    }

    return { processed, sent, retried, failed, recovered };
  })();

  try {
    return await activeProcessPromise;
  } finally {
    activeProcessPromise = null;
  }
}

export function wakeEmailWorker() {
  if (isStopping || !isEmailConfigured()) return;
  setImmediate(() => {
    processOutboxQueue().catch((err) => {
      if (env.NODE_ENV !== 'test') {
        console.warn('[EmailOutboxWarning] Background wake tick failed', {
          code: err?.code || 'WORKER_ERROR',
        });
      }
    });
  });
}

export async function startEmailWorker({ pollIntervalMs = DEFAULT_POLL_INTERVAL_MS } = {}) {
  validateEmailEncryptionKey({ requireKey: env.NODE_ENV === 'production' });
  isStopping = false;
  await recoverStaleProcessingJobs().catch((err) => {
    if (env.NODE_ENV !== 'test') {
      console.warn('[EmailOutboxWarning] Startup recovery check failed', {
        code: err?.code || 'RECOVERY_ERROR',
      });
    }
  });

  if (isEmailConfigured()) {
    wakeEmailWorker();
  }

  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(() => {
    if (!isStopping && isEmailConfigured()) {
      processOutboxQueue().catch((err) => {
        if (env.NODE_ENV !== 'test') {
          console.warn('[EmailOutboxWarning] Worker poll failed', {
            code: err?.code || 'POLL_ERROR',
          });
        }
      });
    }
  }, pollIntervalMs);
  pollTimer.unref?.();
}

export async function stopEmailWorker() {
  isStopping = true;
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  if (activeProcessPromise) {
    await activeProcessPromise.catch(() => {});
  }
}

export function resetEmailWorkerState() {
  isStopping = false;
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  activeProcessPromise = null;
}
