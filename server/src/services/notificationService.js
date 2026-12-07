import { Notification } from '../models/Notification.js';
import { emitToUser } from '../sockets/index.js';
import { SOCKET_EVENTS } from '../utils/constants.js';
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
    // Fire-and-forget transactional email
    sendEmail({
      to: emailTo,
      subject: `FoodWeb — ${title}`,
      text: message,
      html: `<div style="font-family:sans-serif;padding:20px;"><h3 style="color:#F15A24;">${title}</h3><p>${message}</p></div>`,
    }).catch(() => {});
  }

  return notification;
}
