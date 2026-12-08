import { Notification } from '../models/Notification.js';
import { emitToUser } from '../sockets/index.js';
import { SOCKET_EVENTS } from '../utils/constants.js';
import { stripHeaderControlChars } from '../utils/html.js';
import { enqueueEmail } from './emailOutboxService.js';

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
}) {
  const notification = await Notification.create({
    userId,
    title,
    message,
    category,
    relatedOrderId,
    relatedUrl,
  });

  emitToUser(userId, SOCKET_EVENTS.NOTIFICATION_NEW, { notification });

  if (emailTo) {
    const cleanSubject = stripHeaderControlChars(`FoodWeb — ${title}`);
    const resolvedDedupeKey =
      String(dedupeKey || '').trim() || `notif:${notification._id.toString()}`;

    try {
      const enqueueRes = await enqueueEmail({
        dedupeKey: resolvedDedupeKey,
        templateKey,
        recipientUserId: userId,
        recipientEmail: emailTo,
        recipientName,
        subject: cleanSubject,
        templateData: {
          title,
          message,
          category,
          relatedOrderId: relatedOrderId ? relatedOrderId.toString() : '',
          ...templateData,
        },
      });

      if (!enqueueRes.persisted && !enqueueRes.duplicate && process.env.NODE_ENV !== 'test') {
        console.warn('[NotificationEmailWarning] Outbox enqueue did not persist', {
          category,
          reason: enqueueRes.reason || 'Unknown error',
        });
      }
    } catch (err) {
      if (process.env.NODE_ENV !== 'test') {
        console.warn('[NotificationEmailWarning] Unexpected enqueue error', {
          category,
          code: err?.code || 'OUTBOX_ERROR',
        });
      }
    }
  }

  return notification;
}
