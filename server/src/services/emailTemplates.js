import { env, getPrimaryClientUrl } from '../config/env.js';
import { escapeHtml, sanitizeEmailUrl, stripHeaderControlChars } from '../utils/html.js';

export const EMAIL_BRAND = Object.freeze({
  name: 'FoodWeb',
  tagline: 'Fresh Food Delivered Fast',
  footerText: 'FoodWeb Technologies',
  colors: Object.freeze({
    primary: '#F15A24',
    primaryDark: '#D94312',
    charcoal: '#242424',
    canvas: '#FAFAF8',
    cream: '#FFF4E8',
    success: '#16A34A',
    danger: '#DC2626',
    border: '#E7E5E4',
    muted: '#57534E',
    white: '#FFFFFF',
  }),
});

const BADGE_STYLES = Object.freeze({
  primary: {
    bg: EMAIL_BRAND.colors.cream,
    color: EMAIL_BRAND.colors.primaryDark,
    border: '#FFC694',
  },
  success: {
    bg: '#ECFDF5',
    color: EMAIL_BRAND.colors.success,
    border: '#BBF7D0',
  },
  danger: {
    bg: '#FEF2F2',
    color: EMAIL_BRAND.colors.danger,
    border: '#FECACA',
  },
  neutral: {
    bg: '#F5F5F4',
    color: EMAIL_BRAND.colors.charcoal,
    border: EMAIL_BRAND.colors.border,
  },
});

function hasValue(value) {
  return value !== undefined && value !== null && String(value).trim() !== '';
}

function formatInr(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return '';
  return `₹${num.toFixed(2).replace(/\.00$/, '')}`;
}

function humanizeToken(value) {
  if (!hasValue(value)) return '';
  return String(value).trim().replace(/_/g, ' ');
}

/**
 * Resolves an application-relative CTA path (or same-origin URL) against CLIENT_URL
 * and validates it via sanitizeEmailUrl() to block unsafe schemes and external phishing links.
 */
export function resolveSafeEmailCtaUrl(
  pathOrUrl,
  { isProduction = env.NODE_ENV === 'production' } = {}
) {
  const raw = String(pathOrUrl || '').trim();
  if (!raw) return null;

  if (/[\s\r\n\0]/.test(raw) || raw.startsWith('//')) {
    throw new Error('Unsafe or malformed email CTA path.');
  }

  const baseUrl = getPrimaryClientUrl();
  if (raw.startsWith('/')) {
    return sanitizeEmailUrl(`${baseUrl}${raw}`, { isProduction });
  }

  const sanitized = sanitizeEmailUrl(raw, { isProduction });
  if (new URL(sanitized).origin !== new URL(baseUrl).origin) {
    throw new Error('Email CTA URL must belong to configured FoodWeb frontend origin.');
  }
  return sanitized;
}

/**
 * Shared table-based, inline-CSS branded email layout compatible with desktop and mobile clients.
 */
export function renderBrandedEmailLayout({
  subject,
  preheader = '',
  badgeText = '',
  badgeTone = 'primary',
  heading,
  recipientName = '',
  paragraphs = [],
  detailRows = [],
  ctaLabel = '',
  ctaUrl = null,
  securityNote = '',
  textParagraphs = null,
  isProduction = env.NODE_ENV === 'production',
} = {}) {
  const cleanSubject = stripHeaderControlChars(subject || EMAIL_BRAND.name).slice(0, 200);
  const clientUrl = sanitizeEmailUrl(getPrimaryClientUrl(), { isProduction });
  const validatedCtaUrl = ctaUrl ? sanitizeEmailUrl(ctaUrl, { isProduction }) : null;

  const displayName = hasValue(recipientName) ? String(recipientName).trim() : 'there';
  const cleanParagraphs = (Array.isArray(paragraphs) ? paragraphs : [])
    .filter(hasValue)
    .map((p) => String(p).trim());
  const cleanDetails = (Array.isArray(detailRows) ? detailRows : []).filter(
    (row) => row && hasValue(row.label) && hasValue(row.value)
  );
  const badgeStyle = BADGE_STYLES[badgeTone] || BADGE_STYLES.primary;

  const safePreheader = escapeHtml(preheader || heading || cleanSubject);
  const safeHeading = escapeHtml(heading || cleanSubject);
  const safeName = escapeHtml(displayName);
  const safeClientUrl = escapeHtml(clientUrl);

  const badgeHtml = hasValue(badgeText)
    ? `<tr>
        <td style="padding:0 0 12px 0;">
          <span style="display:inline-block;padding:5px 12px;border-radius:999px;background-color:${badgeStyle.bg};color:${badgeStyle.color};border:1px solid ${badgeStyle.border};font-family:'Plus Jakarta Sans',Arial,sans-serif;font-size:12px;font-weight:700;letter-spacing:0.3px;text-transform:uppercase;">
            ${escapeHtml(badgeText)}
          </span>
        </td>
      </tr>`
    : '';

  const paragraphsHtml = cleanParagraphs
    .map(
      (p) =>
        `<p style="margin:0 0 14px 0;font-family:'Plus Jakarta Sans',Arial,sans-serif;font-size:15px;line-height:1.6;color:${EMAIL_BRAND.colors.charcoal};">${escapeHtml(p)}</p>`
    )
    .join('\n');

  const detailsHtml =
    cleanDetails.length > 0
      ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:18px 0;background-color:${EMAIL_BRAND.colors.canvas};border:1px solid ${EMAIL_BRAND.colors.border};border-radius:10px;">
          ${cleanDetails
            .map(
              (row, index) => `<tr>
                <td style="padding:10px 14px;${index > 0 ? `border-top:1px solid ${EMAIL_BRAND.colors.border};` : ''}font-family:'Plus Jakarta Sans',Arial,sans-serif;font-size:13px;color:${EMAIL_BRAND.colors.muted};width:40%;vertical-align:top;">
                  ${escapeHtml(String(row.label).trim())}
                </td>
                <td style="padding:10px 14px;${index > 0 ? `border-top:1px solid ${EMAIL_BRAND.colors.border};` : ''}font-family:'Plus Jakarta Sans',Arial,sans-serif;font-size:13px;font-weight:600;color:${EMAIL_BRAND.colors.charcoal};text-align:right;vertical-align:top;word-break:break-word;">
                  ${escapeHtml(String(row.value).trim())}
                </td>
              </tr>`
            )
            .join('\n')}
        </table>`
      : '';

  const ctaHtml =
    validatedCtaUrl && hasValue(ctaLabel)
      ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:22px 0 14px 0;">
          <tr>
            <td align="center" bgcolor="${EMAIL_BRAND.colors.primary}" style="border-radius:10px;background-color:${EMAIL_BRAND.colors.primary};">
              <a href="${escapeHtml(validatedCtaUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:13px 24px;font-family:'Plus Jakarta Sans',Arial,sans-serif;font-size:14px;font-weight:700;color:${EMAIL_BRAND.colors.white};text-decoration:none;border-radius:10px;border:1px solid ${EMAIL_BRAND.colors.primaryDark};background-color:${EMAIL_BRAND.colors.primary};">
                ${escapeHtml(String(ctaLabel).trim())}
              </a>
            </td>
          </tr>
        </table>
        <p style="margin:0 0 14px 0;font-family:'Plus Jakarta Sans',Arial,sans-serif;font-size:12px;line-height:1.5;color:${EMAIL_BRAND.colors.muted};word-break:break-all;">
          If the button does not work, open this link: <a href="${escapeHtml(validatedCtaUrl)}" style="color:${EMAIL_BRAND.colors.primaryDark};text-decoration:underline;">${escapeHtml(validatedCtaUrl)}</a>
        </p>`
      : '';

  const securityHtml = hasValue(securityNote)
    ? `<p style="margin:16px 0 0 0;padding-top:14px;border-top:1px solid ${EMAIL_BRAND.colors.border};font-family:'Plus Jakarta Sans',Arial,sans-serif;font-size:12px;line-height:1.5;color:${EMAIL_BRAND.colors.muted};">
        ${escapeHtml(securityNote)}
      </p>`
    : '';

  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${escapeHtml(cleanSubject)}</title>
  </head>
  <body style="margin:0;padding:0;background-color:${EMAIL_BRAND.colors.canvas};font-family:'Plus Jakarta Sans',Arial,sans-serif;color:${EMAIL_BRAND.colors.charcoal};">
    <div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">
      ${safePreheader}
    </div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${EMAIL_BRAND.colors.canvas}" style="background-color:${EMAIL_BRAND.colors.canvas};width:100%;">
      <tr>
        <td align="center" style="padding:24px 12px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;width:100%;background-color:${EMAIL_BRAND.colors.white};border:1px solid ${EMAIL_BRAND.colors.border};border-radius:14px;overflow:hidden;">
            <tr>
              <td bgcolor="${EMAIL_BRAND.colors.cream}" style="background-color:${EMAIL_BRAND.colors.cream};border-top:4px solid ${EMAIL_BRAND.colors.primary};border-bottom:1px solid #FFE4CA;padding:18px 24px;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                  <tr>
                    <td style="font-family:'Outfit','Plus Jakarta Sans',Arial,sans-serif;font-size:22px;font-weight:800;letter-spacing:-0.3px;color:${EMAIL_BRAND.colors.charcoal};">
                      Food<span style="color:${EMAIL_BRAND.colors.primary};">Web</span>
                    </td>
                    <td align="right" style="font-family:'Plus Jakarta Sans',Arial,sans-serif;font-size:12px;font-weight:600;color:${EMAIL_BRAND.colors.muted};">
                      ${escapeHtml(EMAIL_BRAND.tagline)}
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:26px 24px;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                  ${badgeHtml}
                  <tr>
                    <td>
                      <h1 style="margin:0 0 14px 0;font-family:'Outfit','Plus Jakarta Sans',Arial,sans-serif;font-size:22px;line-height:1.3;font-weight:700;color:${EMAIL_BRAND.colors.charcoal};">
                        ${safeHeading}
                      </h1>
                      <p style="margin:0 0 14px 0;font-family:'Plus Jakarta Sans',Arial,sans-serif;font-size:15px;line-height:1.6;color:${EMAIL_BRAND.colors.charcoal};">
                        Hi ${safeName},
                      </p>
                      ${paragraphsHtml}
                      ${detailsHtml}
                      ${ctaHtml}
                      ${securityHtml}
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td bgcolor="${EMAIL_BRAND.colors.canvas}" style="background-color:${EMAIL_BRAND.colors.canvas};border-top:1px solid ${EMAIL_BRAND.colors.border};padding:16px 24px;text-align:center;">
                <p style="margin:0 0 4px 0;font-family:'Plus Jakarta Sans',Arial,sans-serif;font-size:12px;font-weight:600;color:${EMAIL_BRAND.colors.charcoal};">
                  ${escapeHtml(EMAIL_BRAND.footerText)}
                </p>
                <p style="margin:0;font-family:'Plus Jakarta Sans',Arial,sans-serif;font-size:12px;color:${EMAIL_BRAND.colors.muted};">
                  <a href="${safeClientUrl}" style="color:${EMAIL_BRAND.colors.primaryDark};text-decoration:none;">Open FoodWeb</a>
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  const resolvedTextParagraphs = Array.isArray(textParagraphs)
    ? textParagraphs.filter(hasValue).map((p) => String(p).trim())
    : cleanParagraphs;

  const textSections = [
    `${EMAIL_BRAND.name}${hasValue(badgeText) ? ` — ${badgeText}` : ''}`,
    `${heading || cleanSubject}`,
    `Hi ${displayName},`,
    ...resolvedTextParagraphs,
    ...(cleanDetails.length > 0
      ? [cleanDetails.map((r) => `${String(r.label).trim()}: ${String(r.value).trim()}`).join('\n')]
      : []),
    ...(validatedCtaUrl ? [`${ctaLabel || 'Open link'}: ${validatedCtaUrl}`] : []),
    ...(hasValue(securityNote) ? [String(securityNote).trim()] : []),
    `--\n${EMAIL_BRAND.footerText}\n${clientUrl}`,
  ];

  return {
    subject: cleanSubject,
    html,
    text: textSections.join('\n\n'),
  };
}

function buildVerifyEmailTemplate({ recipientName, recipientEmail, rawToken }) {
  const isProduction = env.NODE_ENV === 'production';
  const clientUrl = getPrimaryClientUrl();
  const verifyUrl = sanitizeEmailUrl(
    `${clientUrl}/verify-email?token=${encodeURIComponent(rawToken)}&email=${encodeURIComponent(recipientEmail)}`,
    { isProduction }
  );

  return renderBrandedEmailLayout({
    subject: 'Verify your FoodWeb email address',
    preheader: 'Confirm your email address to activate your FoodWeb account.',
    badgeText: 'Email Verification',
    badgeTone: 'primary',
    heading: 'Welcome to FoodWeb!',
    recipientName,
    paragraphs: [
      'Please verify your email address to activate all features on your FoodWeb account.',
    ],
    ctaLabel: 'Verify Email',
    ctaUrl: verifyUrl,
    securityNote: 'This verification link expires in 24 hours. If you did not create an account, you can safely ignore this email.',
    textParagraphs: [
      'Please verify your email address to activate all features on your FoodWeb account.',
      'This verification link expires in 24 hours.',
    ],
    isProduction,
  });
}

function buildPasswordResetTemplate({ recipientName, recipientEmail, rawToken }) {
  const isProduction = env.NODE_ENV === 'production';
  const clientUrl = getPrimaryClientUrl();
  const resetUrl = sanitizeEmailUrl(
    `${clientUrl}/reset-password?token=${encodeURIComponent(rawToken)}&email=${encodeURIComponent(recipientEmail)}`,
    { isProduction }
  );

  return renderBrandedEmailLayout({
    subject: 'Reset your FoodWeb password',
    preheader: 'Use this link within 30 minutes to reset your FoodWeb password.',
    badgeText: 'Password Reset',
    badgeTone: 'danger',
    heading: 'Password Reset Request',
    recipientName,
    paragraphs: [
      'We received a request to reset your FoodWeb password. Click the button below to choose a new password.',
    ],
    ctaLabel: 'Reset Password',
    ctaUrl: resetUrl,
    securityNote: 'This link expires in 30 minutes. If you did not request a password reset, you can safely ignore this email.',
    textParagraphs: [
      'We received a request to reset your FoodWeb password. Use the link below within 30 minutes to choose a new password.',
    ],
    isProduction,
  });
}

function buildAccountSecurityTemplate({ recipientName, subject, templateData = {} }) {
  const isSuspended = templateData.accountStatus === 'SUSPENDED';
  const heading = templateData.title || 'Account Security Notice';
  const resolvedSubject = subject || `FoodWeb — ${heading}`;
  const defaultCta = resolveSafeEmailCtaUrl(templateData.ctaPath || '/login');

  return renderBrandedEmailLayout({
    subject: resolvedSubject,
    preheader: templateData.message || heading,
    badgeText: isSuspended ? 'Security Alert' : 'Account Security',
    badgeTone: isSuspended ? 'danger' : 'primary',
    heading,
    recipientName,
    paragraphs: [
      templateData.message ||
        'A security-sensitive change was recorded on your FoodWeb account.',
    ],
    detailRows: [
      { label: 'Event', value: humanizeToken(templateData.eventType) },
      { label: 'Account Status', value: humanizeToken(templateData.accountStatus) },
      { label: 'Details', value: templateData.reason },
    ],
    ctaLabel: templateData.ctaLabel || 'Open FoodWeb Account',
    ctaUrl: defaultCta,
    securityNote:
      'If you did not authorize this activity, update your password immediately or contact FoodWeb support.',
  });
}

function buildOrderConfirmationTemplate({ recipientName, subject, templateData = {} }) {
  const orderLabel = hasValue(templateData.orderNumber)
    ? `Order ${String(templateData.orderNumber).trim()}`
    : 'Your FoodWeb Order';
  const ctaPath =
    templateData.ctaPath ||
    (hasValue(templateData.orderId)
      ? `/account/orders/${encodeURIComponent(String(templateData.orderId).trim())}`
      : '/account/orders');

  return renderBrandedEmailLayout({
    subject: subject || `Order Confirmed — ${orderLabel}`,
    preheader: `${orderLabel} has been placed with FoodWeb.`,
    badgeText: 'Order Placed',
    badgeTone: 'success',
    heading: templateData.title || 'Order Confirmed!',
    recipientName,
    paragraphs: [
      templateData.message ||
        `${orderLabel} has been received and sent to ${templateData.restaurantName || 'the restaurant'}.`,
    ],
    detailRows: [
      { label: 'Order Number', value: templateData.orderNumber },
      { label: 'Restaurant', value: templateData.restaurantName },
      { label: 'Order Total', value: formatInr(templateData.total) },
      { label: 'Payment Method', value: humanizeToken(templateData.paymentMethod) },
      { label: 'Status', value: humanizeToken(templateData.orderStatus || 'ORDER_PLACED') },
    ],
    ctaLabel: templateData.ctaLabel || 'Track Order',
    ctaUrl: resolveSafeEmailCtaUrl(ctaPath),
  });
}

function buildRestaurantNewOrderTemplate({ recipientName, subject, templateData = {} }) {
  const orderLabel = hasValue(templateData.orderNumber)
    ? String(templateData.orderNumber).trim()
    : 'New Order';
  const ctaPath =
    templateData.ctaPath ||
    (hasValue(templateData.orderId)
      ? `/restaurant/orders/${encodeURIComponent(String(templateData.orderId).trim())}`
      : '/restaurant/orders');

  // Deliberately omits customer email, phone, and street address to preserve customer privacy
  return renderBrandedEmailLayout({
    subject: subject || `New Incoming Order — ${orderLabel}`,
    preheader: `New order ${orderLabel} is waiting for your restaurant confirmation.`,
    badgeText: 'New Order',
    badgeTone: 'primary',
    heading: templateData.title || 'New Incoming Order!',
    recipientName,
    paragraphs: [
      templateData.message ||
        `A new customer order (${orderLabel}) is awaiting your confirmation in your FoodWeb Partner Dashboard.`,
    ],
    detailRows: [
      { label: 'Order Number', value: templateData.orderNumber },
      { label: 'Restaurant', value: templateData.restaurantName },
      { label: 'Order Total', value: formatInr(templateData.total) },
      { label: 'Payment Method', value: humanizeToken(templateData.paymentMethod) },
    ],
    ctaLabel: templateData.ctaLabel || 'Review Order in Dashboard',
    ctaUrl: resolveSafeEmailCtaUrl(ctaPath),
  });
}

function buildOrderStatusUpdateTemplate({ recipientName, subject, templateData = {} }) {
  const statusUpper = String(templateData.orderStatus || '').toUpperCase();
  let badgeTone = 'primary';
  if (statusUpper === 'DELIVERED') badgeTone = 'success';
  else if (
    ['CANCELLED', 'RESTAURANT_REJECTED', 'DELIVERY_FAILED'].includes(statusUpper)
  ) {
    badgeTone = 'danger';
  }

  const ctaPath =
    templateData.ctaPath ||
    (hasValue(templateData.orderId)
      ? `/account/orders/${encodeURIComponent(String(templateData.orderId).trim())}`
      : '/account/orders');

  return renderBrandedEmailLayout({
    subject:
      subject ||
      (hasValue(templateData.orderNumber)
        ? `Order Update — ${templateData.orderNumber}`
        : 'FoodWeb Order Status Update'),
    preheader: templateData.message || templateData.title || 'Your FoodWeb order status changed.',
    badgeText: humanizeToken(templateData.orderStatus) || 'Order Update',
    badgeTone,
    heading: templateData.title || 'Order Status Updated',
    recipientName,
    paragraphs: [
      templateData.message || 'There is a new update on your FoodWeb order.',
    ],
    detailRows: [
      { label: 'Order Number', value: templateData.orderNumber },
      { label: 'Restaurant', value: templateData.restaurantName },
      { label: 'Order Status', value: humanizeToken(templateData.orderStatus) },
      { label: 'Order Total', value: formatInr(templateData.total) },
      { label: 'Reason', value: templateData.reason },
    ],
    ctaLabel: templateData.ctaLabel || 'View Order Details',
    ctaUrl: resolveSafeEmailCtaUrl(ctaPath),
  });
}

function buildPaymentUpdateTemplate({ recipientName, subject, templateData = {} }) {
  const paymentUpper = String(templateData.paymentStatus || '').toUpperCase();
  let badgeTone = 'primary';
  if (['PAID', 'CAPTURED'].includes(paymentUpper)) badgeTone = 'success';
  else if (paymentUpper === 'FAILED') badgeTone = 'danger';

  const ctaPath =
    templateData.ctaPath ||
    (hasValue(templateData.orderId)
      ? `/account/orders/${encodeURIComponent(String(templateData.orderId).trim())}`
      : '/account/orders');

  return renderBrandedEmailLayout({
    subject:
      subject ||
      (hasValue(templateData.orderNumber)
        ? `Payment Update — ${templateData.orderNumber}`
        : 'FoodWeb Payment Update'),
    preheader: templateData.message || templateData.title || 'Update for your FoodWeb payment.',
    badgeText: humanizeToken(templateData.paymentStatus) || 'Payment Update',
    badgeTone,
    heading: templateData.title || 'Payment Status Update',
    recipientName,
    paragraphs: [
      templateData.message || 'Here is the latest update regarding your order payment.',
    ],
    detailRows: [
      { label: 'Order Number', value: templateData.orderNumber },
      { label: 'Amount', value: formatInr(templateData.total) },
      { label: 'Payment Method', value: humanizeToken(templateData.paymentMethod) },
      { label: 'Payment Status', value: humanizeToken(templateData.paymentStatus) },
      { label: 'Note', value: templateData.reason },
    ],
    ctaLabel:
      templateData.ctaLabel ||
      (paymentUpper === 'FAILED' ? 'Retry Payment' : 'View Order Receipt'),
    ctaUrl: resolveSafeEmailCtaUrl(ctaPath),
  });
}

function buildRefundUpdateTemplate({ recipientName, subject, templateData = {} }) {
  const statusUpper = String(templateData.paymentStatus || '').toUpperCase();
  let badgeTone = 'primary';
  if (['REFUNDED', 'PARTIALLY_REFUNDED', 'PROCESSED'].includes(statusUpper)) {
    badgeTone = 'success';
  } else if (['FAILED', 'REJECTED'].includes(statusUpper)) {
    badgeTone = 'danger';
  }

  const ctaPath =
    templateData.ctaPath ||
    (hasValue(templateData.orderId)
      ? `/account/orders/${encodeURIComponent(String(templateData.orderId).trim())}`
      : '/account/orders');

  return renderBrandedEmailLayout({
    subject:
      subject ||
      (hasValue(templateData.orderNumber)
        ? `Refund Update — ${templateData.orderNumber}`
        : 'FoodWeb Refund Update'),
    preheader: templateData.message || templateData.title || 'Update for your FoodWeb refund.',
    badgeText: humanizeToken(templateData.paymentStatus) || 'Refund Update',
    badgeTone,
    heading: templateData.title || 'Refund Status Update',
    recipientName,
    paragraphs: [
      templateData.message || 'Here is the latest update on your refund request.',
    ],
    detailRows: [
      { label: 'Order Number', value: templateData.orderNumber },
      { label: 'Refund Amount', value: formatInr(templateData.refundAmount) },
      { label: 'Status', value: humanizeToken(templateData.paymentStatus) },
      { label: 'Reason', value: templateData.reason },
    ],
    ctaLabel: templateData.ctaLabel || 'View Order & Refund Status',
    ctaUrl: resolveSafeEmailCtaUrl(ctaPath),
  });
}

function buildPartnerApprovalTemplate({ recipientName, subject, templateData = {} }) {
  const statusUpper = String(templateData.approvalStatus || '').toUpperCase();
  let badgeTone = 'primary';
  if (statusUpper === 'APPROVED') badgeTone = 'success';
  else if (['REJECTED', 'SUSPENDED'].includes(statusUpper)) badgeTone = 'danger';

  return renderBrandedEmailLayout({
    subject: subject || templateData.title || 'FoodWeb Partner Account Update',
    preheader: templateData.message || 'Your FoodWeb partner application status has changed.',
    badgeText: humanizeToken(templateData.approvalStatus) || 'Partner Update',
    badgeTone,
    heading: templateData.title || 'Partner Account Status Update',
    recipientName,
    paragraphs: [
      templateData.message ||
        'Your FoodWeb partner onboarding status has been updated.',
    ],
    detailRows: [
      { label: 'Partner', value: templateData.restaurantName },
      { label: 'Status', value: humanizeToken(templateData.approvalStatus) },
      { label: 'Notes', value: templateData.reason },
    ],
    ctaLabel: templateData.ctaLabel || 'Open Partner Dashboard',
    ctaUrl: resolveSafeEmailCtaUrl(templateData.ctaPath || ''),
  });
}

function buildSupportUpdateTemplate({ recipientName, subject, templateData = {} }) {
  const statusUpper = String(templateData.ticketStatus || '').toUpperCase();
  const badgeTone = ['RESOLVED', 'CLOSED'].includes(statusUpper) ? 'success' : 'primary';

  return renderBrandedEmailLayout({
    subject:
      subject ||
      (hasValue(templateData.ticketNumber)
        ? `Support Ticket Update — ${templateData.ticketNumber}`
        : 'FoodWeb Support Update'),
    preheader: templateData.message || 'Your FoodWeb support ticket has a new update.',
    badgeText: humanizeToken(templateData.ticketStatus) || 'Support Update',
    badgeTone,
    heading: templateData.title || 'Support Ticket Update',
    recipientName,
    paragraphs: [
      templateData.message || 'There is a new update on your FoodWeb support ticket.',
    ],
    detailRows: [
      { label: 'Ticket Number', value: templateData.ticketNumber },
      { label: 'Ticket Status', value: humanizeToken(templateData.ticketStatus) },
      { label: 'Related Order', value: templateData.orderNumber },
      { label: 'Notes', value: templateData.reason },
    ],
    ctaLabel: templateData.ctaLabel || 'View Support Tickets',
    ctaUrl: resolveSafeEmailCtaUrl(templateData.ctaPath || '/account/support'),
  });
}

function buildGenericNotificationTemplate({ recipientName, subject, templateData = {} }) {
  const heading = templateData.title || subject || 'FoodWeb Notification';
  const resolvedSubject = subject || `FoodWeb — ${heading}`;

  return renderBrandedEmailLayout({
    subject: resolvedSubject,
    preheader: templateData.message || heading,
    badgeText: humanizeToken(templateData.category) || 'Notification',
    badgeTone: 'primary',
    heading,
    recipientName,
    paragraphs: [templateData.message || ''],
    detailRows: [
      { label: 'Order Number', value: templateData.orderNumber },
      { label: 'Status', value: humanizeToken(templateData.orderStatus) },
    ],
    ctaLabel: templateData.ctaLabel || (hasValue(templateData.ctaPath) ? 'Open in FoodWeb' : ''),
    ctaUrl: resolveSafeEmailCtaUrl(templateData.ctaPath || ''),
  });
}

const TEMPLATE_RENDERERS = Object.freeze({
  VERIFY_EMAIL: buildVerifyEmailTemplate,
  PASSWORD_RESET: buildPasswordResetTemplate,
  ACCOUNT_SECURITY: buildAccountSecurityTemplate,
  ORDER_CONFIRMATION: buildOrderConfirmationTemplate,
  RESTAURANT_NEW_ORDER: buildRestaurantNewOrderTemplate,
  ORDER_STATUS_UPDATE: buildOrderStatusUpdateTemplate,
  PAYMENT_UPDATE: buildPaymentUpdateTemplate,
  REFUND_UPDATE: buildRefundUpdateTemplate,
  PARTNER_APPROVAL: buildPartnerApprovalTemplate,
  SUPPORT_UPDATE: buildSupportUpdateTemplate,
  GENERIC_NOTIFICATION: buildGenericNotificationTemplate,
});

/**
 * Renders any supported FoodWeb email template with unified branding, HTML escaping,
 * CTA URL validation, and a plain-text fallback.
 */
export function renderEmailTemplate(templateKey, context = {}) {
  const renderer = TEMPLATE_RENDERERS[templateKey];
  if (!renderer) {
    throw new Error(`Unsupported email template key: ${String(templateKey || '')}`);
  }
  return renderer(context);
}

export function getSupportedEmailTemplates() {
  return Object.keys(TEMPLATE_RENDERERS);
}
