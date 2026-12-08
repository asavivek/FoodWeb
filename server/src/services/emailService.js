import nodemailer from 'nodemailer';
import { env } from '../config/env.js';
import { stripHeaderControlChars } from '../utils/html.js';
import { renderEmailTemplate } from './emailTemplates.js';

let transporter = null;
let cachedTransportKey = '';

const EMAIL_ADDRESS_REGEX =
  /^[^\s@<>()[\]\\,;:"\r\n]+@[^\s@<>()[\]\\,;:"\r\n]+\.[^\s@<>()[\]\\,;:"\r\n]{2,}$/;

const LOCAL_SMTP_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

export const SMTP_TIMEOUTS_MS = {
  connectionTimeout: 10000,
  greetingTimeout: 10000,
  socketTimeout: 15000,
};

export function isEmailConfigured() {
  return Boolean(env.EMAIL_HOST && env.EMAIL_USER && env.EMAIL_PASSWORD);
}

/**
 * Validates either a plain email address or "Display Name <email@domain>" header string.
 */
export function validateEmailAddressHeader(value, { allowDisplayName = false } = {}) {
  const raw = String(value || '').trim();
  if (!raw || /[\r\n\0]/.test(raw) || raw.length > 254) {
    return { valid: false, address: '', normalized: '' };
  }

  let displayName = '';
  let address = raw;

  if (allowDisplayName && raw.includes('<')) {
    const match = raw.match(/^([^<>]+)<\s*([^<>\s]+)\s*>$/);
    if (!match) {
      return { valid: false, address: '', normalized: '' };
    }
    displayName = stripHeaderControlChars(match[1]).replace(/^["']|["']$/g, '').trim();
    address = match[2].trim();
  }

  if (!EMAIL_ADDRESS_REGEX.test(address)) {
    return { valid: false, address: '', normalized: '' };
  }

  const normalizedAddress = address.toLowerCase();
  const normalized = displayName ? `${displayName} <${normalizedAddress}>` : normalizedAddress;
  return { valid: true, address: normalizedAddress, normalized };
}

/**
 * Validates SMTP host/port/TLS/sender settings without opening any network socket.
 */
export function validateSmtpConfig({ fromAddress = env.EMAIL_FROM } = {}) {
  if (!isEmailConfigured()) {
    return {
      configured: false,
      valid: false,
      reason: 'SMTP credentials not configured (EMAIL_HOST, EMAIL_USER, EMAIL_PASSWORD).',
    };
  }

  const port = Number(env.EMAIL_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return {
      configured: true,
      valid: false,
      reason: 'Invalid SMTP port configuration.',
    };
  }

  const cleanHost = String(env.EMAIL_HOST || '').trim().toLowerCase();
  if (!cleanHost || /[\s\r\n\0]/.test(cleanHost)) {
    return {
      configured: true,
      valid: false,
      reason: 'Invalid SMTP host configuration.',
    };
  }

  const isProduction = env.NODE_ENV === 'production';
  if (isProduction) {
    if (LOCAL_SMTP_HOSTS.has(cleanHost)) {
      return {
        configured: true,
        valid: false,
        reason: 'Insecure localhost SMTP host is not permitted in production.',
      };
    }
    // Reject unencrypted standard port 25 in production; require implicit TLS (465) or STARTTLS (587 / 2525)
    if (port === 25) {
      return {
        configured: true,
        valid: false,
        reason: 'Plaintext SMTP port 25 is rejected in production; use port 465 or 587 with TLS.',
      };
    }
  }

  const senderCheck = validateEmailAddressHeader(fromAddress, { allowDisplayName: true });
  if (!senderCheck.valid) {
    return {
      configured: true,
      valid: false,
      reason: 'Invalid sender email address configuration.',
    };
  }

  return {
    configured: true,
    valid: true,
    port,
    host: String(env.EMAIL_HOST).trim(),
    sender: senderCheck.normalized,
  };
}

export function buildSmtpTransportOptions() {
  const port = Number(env.EMAIL_PORT) || 587;
  const isImplicitTls = port === 465;

  return {
    host: String(env.EMAIL_HOST || '').trim(),
    port,
    secure: isImplicitTls,
    ...(isImplicitTls ? {} : { requireTLS: true }),
    tls: {
      minVersion: 'TLSv1.2',
      rejectUnauthorized: true,
    },
    ...SMTP_TIMEOUTS_MS,
    auth: {
      user: env.EMAIL_USER,
      pass: env.EMAIL_PASSWORD,
    },
  };
}

export function resetEmailTransporter() {
  transporter = null;
  cachedTransportKey = '';
}

function getTransporter() {
  const validation = validateSmtpConfig();
  if (!validation.configured || !validation.valid) return null;

  const key = `${env.NODE_ENV}|${validation.host}|${validation.port}|${env.EMAIL_USER}|${env.EMAIL_PASSWORD}`;
  if (!transporter || cachedTransportKey !== key) {
    transporter = nodemailer.createTransport(buildSmtpTransportOptions());
    cachedTransportKey = key;
  }
  return transporter;
}

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function sanitizeSmtpError(err) {
  let msg = String(err?.message || 'Unable to send email through SMTP transport.').split(/[\r\n]/)[0];
  if (env.EMAIL_PASSWORD && env.EMAIL_PASSWORD.length >= 4) {
    msg = msg.split(env.EMAIL_PASSWORD).join('<redacted>');
  }
  if (env.EMAIL_USER && env.EMAIL_USER.length >= 4) {
    msg = msg.split(env.EMAIL_USER).join('<redacted>');
  }
  if (env.EMAIL_HOST && env.EMAIL_HOST.trim().length >= 4) {
    const hostRegex = new RegExp(escapeRegExp(env.EMAIL_HOST.trim()), 'gi');
    msg = msg.replace(hostRegex, '<redacted-host>');
  }
  msg = msg
    .replace(/smtps?:\/\/[^\s]+/gi, 'smtp://<redacted>')
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '<redacted-email>')
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?\b/g, '<redacted-host>')
    .replace(/AUTH\s+\S+/gi, 'AUTH <redacted>')
    .trim();

  return msg ? msg.slice(0, 160) : 'Unable to send email through SMTP transport.';
}

export async function sendEmail({ to, subject, html, text, from }) {
  const effectiveFrom = from !== undefined ? from : env.EMAIL_FROM;
  const smtpValidation = validateSmtpConfig({ fromAddress: effectiveFrom });
  if (!smtpValidation.configured) {
    return {
      sent: false,
      configured: false,
      reason: smtpValidation.reason,
    };
  }

  if (!smtpValidation.valid) {
    return {
      sent: false,
      configured: true,
      reason: smtpValidation.reason,
    };
  }

  const recipientCheck = validateEmailAddressHeader(to, { allowDisplayName: false });
  if (!recipientCheck.valid) {
    return {
      sent: false,
      configured: true,
      reason: 'Invalid recipient email address.',
    };
  }

  const mailer = getTransporter();
  if (!mailer) {
    return {
      sent: false,
      configured: true,
      reason: 'SMTP transport initialization failed.',
    };
  }

  try {
    const info = await mailer.sendMail({
      from: smtpValidation.sender,
      to: recipientCheck.address,
      subject: stripHeaderControlChars(subject),
      text: text || '',
      html,
    });
    return { sent: true, configured: true, messageId: info?.messageId };
  } catch (err) {
    if (env.NODE_ENV !== 'test') {
      console.warn('[EmailWarning] SMTP delivery failed', {
        code: err?.code || 'UNKNOWN',
        responseCode: err?.responseCode || null,
      });
    }
    return {
      sent: false,
      configured: true,
      reason: sanitizeSmtpError(err),
    };
  }
}

export function renderVerificationEmail(user, rawToken) {
  return renderEmailTemplate('VERIFY_EMAIL', {
    recipientName: user?.name || '',
    recipientEmail: user?.email || '',
    rawToken,
  });
}

export async function sendVerificationEmail(user, rawToken) {
  const rendered = renderVerificationEmail(user, rawToken);
  return sendEmail({
    to: user.email,
    ...rendered,
  });
}

export function renderPasswordResetEmail(user, rawToken) {
  return renderEmailTemplate('PASSWORD_RESET', {
    recipientName: user?.name || '',
    recipientEmail: user?.email || '',
    rawToken,
  });
}

export async function sendPasswordResetEmail(user, rawToken) {
  const rendered = renderPasswordResetEmail(user, rawToken);
  return sendEmail({
    to: user.email,
    ...rendered,
  });
}
