import { Notification } from '../models/Notification.js';
import { emitToUser } from '../sockets/index.js';
import { SOCKET_EVENTS } from '../utils/constants.js';
import { escapeHtml, stripHeaderControlChars } from '../utils/html.js';
import { sendEmail } from './emailService.js';

export async function createNotification({
  userId,
  title,
  message,
  category = 'SYSTEM',
  relatedOrderId = null,
  relatedUrl = '',
  emailTo = null,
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
    const safeTitle = escapeHtml(title);
    const safeMessage = escapeHtml(message);
    const cleanSubject = stripHeaderControlChars(`FoodWeb — ${title}`);

    // Fire-and-forget transactional email with sanitized HTML content
    sendEmail({
      to: emailTo,
      subject: cleanSubject,
      text: `${title}\n\n${message}`,
      html: `<div style="font-family:sans-serif;padding:20px;"><h3 style="color:#F15A24;">${safeTitle}</h3><p>${safeMessage}</p></div>`,
    }).catch(() => {});
  }

  return notification;
}
