import crypto from 'crypto';
import { z } from 'zod';
import { SupportTicket } from '../models/SupportTicket.js';
import { ApiError } from '../utils/ApiError.js';
import { sendSuccess } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ROLES } from '../utils/constants.js';
import { bindAssetToEntity, verifyOwnedAssetForEntity } from '../services/assetService.js';
import { createNotification, resolveUserRecipient } from '../services/notificationService.js';
import { Order } from '../models/Order.js';

const HTTP_IMAGE_URL_SCHEMA = z
  .string()
  .trim()
  .refine((val) => /^https?:\/\/.+/i.test(val), {
    message: 'Attachment URL must start with http:// or https://',
  });

export const createTicketSchema = z.object({
  orderId: z.string().optional().nullable(),
  category: z.enum([
    'ORDER_ISSUE',
    'PAYMENT_REFUND',
    'DELIVERY_ISSUE',
    'RESTAURANT_QUALITY',
    'ACCOUNT_HELP',
    'OTHER',
  ]),
  subject: z.string().trim().min(4).max(200),
  description: z.string().trim().min(10).max(2000),
  attachments: z
    .array(
      z.object({
        url: HTTP_IMAGE_URL_SCHEMA,
        publicId: z.string().optional().default(''),
      })
    )
    .optional()
    .default([]),
});

export const replyTicketSchema = z.object({
  message: z.string().trim().min(1).max(2000),
});

export const createTicket = asyncHandler(async (req, res) => {
  const attachments = req.body.attachments || [];
  for (const att of attachments) {
    if (att.publicId) {
      await verifyOwnedAssetForEntity({
        publicId: att.publicId,
        user: req.user,
        allowedFolders: ['foodweb/support', 'foodweb/tickets'],
      });
    }
  }

  const ticketNumber = `TKT-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const ticket = await SupportTicket.create({
    ticketNumber,
    userId: req.user._id,
    orderId: req.body.orderId || null,
    category: req.body.category,
    subject: req.body.subject,
    description: req.body.description,
    attachments,
    messages: [
      {
        senderId: req.user._id,
        senderRole: req.user.role,
        message: req.body.description,
        attachments,
      },
    ],
  });

  for (const att of attachments) {
    if (att.publicId) {
      await bindAssetToEntity(att.publicId, 'SupportTicket', ticket._id);
    }
  }

  const orderDoc = ticket.orderId
    ? await Order.findById(ticket.orderId).select('orderNumber').catch(() => null)
    : null;

  await createNotification({
    userId: req.user._id,
    title: `Support Ticket Created (${ticket.ticketNumber})`,
    message: `We received your support request (${ticket.ticketNumber}): ${ticket.subject}`,
    category: 'SYSTEM',
    relatedOrderId: ticket.orderId || null,
    relatedUrl: '/contact',
    emailTo: req.user.email,
    recipientName: req.user.name,
    dedupeKey: `support_created:${ticket._id.toString()}`,
    templateKey: 'SUPPORT_UPDATE',
    templateData: {
      ticketNumber: ticket.ticketNumber,
      ticketStatus: ticket.status,
      ...(orderDoc?.orderNumber ? { orderNumber: orderDoc.orderNumber } : {}),
      reason: ticket.subject,
    },
  });

  return sendSuccess(res, {
    statusCode: 201,
    message: 'Support ticket created.',
    data: { ticket },
  });
});

export const listMyTickets = asyncHandler(async (req, res) => {
  const tickets = await SupportTicket.find({ userId: req.user._id }).sort({ createdAt: -1 });
  return sendSuccess(res, { message: 'Support tickets fetched.', data: { tickets } });
});

export const getTicketById = asyncHandler(async (req, res) => {
  const ticket = await SupportTicket.findById(req.params.id).populate('orderId', 'orderNumber total');
  if (!ticket) throw new ApiError(404, 'Support ticket not found.');

  if (
    req.user.role !== ROLES.ADMIN &&
    ticket.userId.toString() !== req.user._id.toString()
  ) {
    throw new ApiError(403, 'Access denied.');
  }

  return sendSuccess(res, { message: 'Ticket fetched.', data: { ticket } });
});

export const replyToTicket = asyncHandler(async (req, res) => {
  const ticket = await SupportTicket.findById(req.params.id);
  if (!ticket) throw new ApiError(404, 'Ticket not found.');

  if (
    req.user.role !== ROLES.ADMIN &&
    ticket.userId.toString() !== req.user._id.toString()
  ) {
    throw new ApiError(403, 'Access denied.');
  }

  ticket.messages.push({
    senderId: req.user._id,
    senderRole: req.user.role,
    message: req.body.message,
  });

  if (req.user.role === ROLES.ADMIN && ticket.status === 'OPEN') {
    ticket.status = 'IN_PROGRESS';
    ticket.assignedAdminId = req.user._id;
  }

  await ticket.save();

  const latestMsg = ticket.messages[ticket.messages.length - 1];
  if (req.user.role === ROLES.ADMIN && ticket.userId.toString() !== req.user._id.toString()) {
    const ownerRecipient = await resolveUserRecipient(ticket.userId);
    await createNotification({
      userId: ticket.userId,
      title: `Support Ticket ${ticket.ticketNumber} Reply`,
      message: `Support team posted a reply on ticket ${ticket.ticketNumber}.`,
      category: 'SYSTEM',
      relatedOrderId: ticket.orderId || null,
      relatedUrl: '/contact',
      emailTo: ownerRecipient.email,
      recipientName: ownerRecipient.name,
      dedupeKey: `support_reply:${ticket._id.toString()}:${latestMsg._id.toString()}`,
      templateKey: 'SUPPORT_UPDATE',
      templateData: {
        ticketNumber: ticket.ticketNumber,
        ticketStatus: ticket.status,
        reason: req.body.message,
      },
    });
  } else if (
    req.user.role !== ROLES.ADMIN &&
    ticket.assignedAdminId &&
    ticket.assignedAdminId.toString() !== req.user._id.toString()
  ) {
    const adminRecipient = await resolveUserRecipient(ticket.assignedAdminId);
    await createNotification({
      userId: ticket.assignedAdminId,
      title: `Customer Reply on Ticket ${ticket.ticketNumber}`,
      message: `A new reply was posted on assigned ticket ${ticket.ticketNumber}.`,
      category: 'SYSTEM',
      relatedOrderId: ticket.orderId || null,
      relatedUrl: '/admin/support',
      emailTo: adminRecipient.email,
      recipientName: adminRecipient.name,
      dedupeKey: `support_reply:${ticket._id.toString()}:${latestMsg._id.toString()}:admin`,
      templateKey: 'SUPPORT_UPDATE',
      templateData: {
        ticketNumber: ticket.ticketNumber,
        ticketStatus: ticket.status,
        reason: req.body.message,
      },
    });
  }

  return sendSuccess(res, {
    message: 'Reply posted.',
    data: { ticket },
  });
});
