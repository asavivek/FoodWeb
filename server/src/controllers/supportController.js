import crypto from 'crypto';
import { z } from 'zod';
import { SupportTicket } from '../models/SupportTicket.js';
import { ApiError } from '../utils/ApiError.js';
import { sendSuccess } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ROLES } from '../utils/constants.js';
import { bindAssetToEntity, verifyOwnedAssetForEntity } from '../services/assetService.js';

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

  return sendSuccess(res, {
    message: 'Reply posted.',
    data: { ticket },
  });
});
