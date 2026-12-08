const HTML_ESCAPE_MAP = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

const LOCAL_URL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

/**
 * Escapes untrusted dynamic text before interpolating into HTML email templates.
 */
export function escapeHtml(value) {
  if (value === null || value === undefined) return '';
  return String(value).replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch]);
}

/**
 * Strips CR/LF/NUL control bytes from email headers and subjects to prevent header injection.
 */
export function stripHeaderControlChars(value) {
  if (value === null || value === undefined) return '';
  return String(value).replace(/[\r\n\0]+/g, ' ').trim();
}

/**
 * Validates and normalizes URLs before inserting into email href attributes.
 * Enforces scheme rules independently of HTML escaping (rejects javascript:, data:, vbscript:, file:, etc.).
 */
export function sanitizeEmailUrl(
  rawUrl,
  { isProduction = process.env.NODE_ENV === 'production' } = {}
) {
  const value = String(rawUrl || '').trim();
  if (!value || /[\s\r\n\0]/.test(value)) {
    throw new Error('Unsafe or malformed email URL.');
  }

  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error('Invalid email URL format.');
  }

  if (isProduction) {
    if (parsed.protocol !== 'https:') {
      throw new Error('Email URLs must use HTTPS in production.');
    }
    if (LOCAL_URL_HOSTS.has(parsed.hostname.toLowerCase())) {
      throw new Error('Email URLs cannot target localhost in production.');
    }
  } else if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Email URLs must use http:// or https://.');
  } else if (parsed.protocol === 'http:' && !LOCAL_URL_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error('HTTP email URLs are only permitted for localhost in non-production environments.');
  }

  return parsed.toString();
}
