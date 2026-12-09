import crypto from 'crypto';
import { Notification } from '../models/Notification.js';
import { User } from '../models/User.js';
import { emitToUser } from '../sockets/index.js';
import { SOCKET_EVENTS } from '../utils/constants.js';
import { stripHeaderControlChars } from '../utils/html.js';
import { enqueueEmail } from './emailOutboxService.js';

/**
 * Safely resolves { email, name } for a User recipient without throwing on DB failures.
 */
export async function resolveUserRecipient(userId) {
  if (!userId) return { email: null, name: '' };
  try {
    const user = await User.findById(userId).select('name email');
    return {
      email: user?.email || null,
      name: user?.name || '',
    };
  } catch (err) {
    if (process.env.NODE_ENV !== 'test') {
      console.warn('[NotificationRecipientWarning] Failed resolving user recipient', {
        code: err?.code || 'LOOKUP_ERROR',
      });
    }
    return { email: null, name: '' };
  }
}

/**
 * Safely resolves the restaurant owner's User email/name (falling back to restaurant.email only if needed).
 */
export async function resolveRestaurantOwnerRecipient(restaurant) {
  if (!restaurant) return { userId: null, email: null, name: '' };
  const owner = await resolveUserRecipient(restaurant.ownerId);
  return {
    userId: restaurant.ownerId || null,
    email: owner.email || restaurant.email || null,
    name: owner.name || restaurant.restaurantName || '',
  };
}

export async function createNotification({
  userId,
  title,
  message,
  category = 'SYSTEM',
  relatedOrderId = null,
  relatedUrl = '',
  emailTo = null,
  recipientName = '',
  dedupeKey = '',
  templateKey = 'GENERIC_NOTIFICATION',
  templateData = {},
  subject = '',
}) {
  let notification = null;

  try {
    notification = await Notification.create({
      userId,
      title,
      message,
      category,
      relatedOrderId,
      relatedUrl,
    });

    emitToUser(userId, SOCKET_EVENTS.NOTIFICATION_NEW, { notification });
  } catch (err) {
    if (process.env.NODE_ENV !== 'test') {
      console.warn('[NotificationWarning] In-app notification persistence failed', {
        category,
        code: err?.code || 'NOTIFICATION_DB_ERROR',
      });
    }
  }

  if (emailTo) {
    const cleanSubject = stripHeaderControlChars(subject || `FoodWeb — ${title}`);
    const explicitDedupeKey = String(dedupeKey || '').trim();
    const resolvedDedupeKey =
      explicitDedupeKey ||
      (notification?._id
        ? `notif:${notification._id.toString()}`
        : `notif:${String(userId || 'anon')}:${crypto.randomBytes(8).toString('hex')}`);

    const mappedTemplateData = {
      title,
      message,
      category,
      ...(relatedOrderId ? { orderId: relatedOrderId.toString() } : {}),
      ...(relatedUrl ? { ctaPath: relatedUrl } : {}),
      ...templateData,
    };

    try {
      const enqueueRes = await enqueueEmail({
        dedupeKey: resolvedDedupeKey,
        templateKey,
        recipientUserId: userId,
        recipientEmail: emailTo,
        recipientName,
        subject: cleanSubject,
        templateData: mappedTemplateData,
      });

      if (!enqueueRes.persisted && !enqueueRes.duplicate && process.env.NODE_ENV !== 'test') {
        console.warn('[NotificationEmailWarning] Outbox enqueue did not persist', {
          category,
          templateKey,
          reason: enqueueRes.reason || 'Unknown error',
        });
      }
    } catch (err) {
      if (process.env.NODE_ENV !== 'test') {
        console.warn('[NotificationEmailWarning] Unexpected enqueue error', {
          category,
          templateKey,
          code: err?.code || 'OUTBOX_ERROR',
        });
      }
    }
  }

  return notification;
}
