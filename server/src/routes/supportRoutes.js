import express from 'express';
import {
  createTicket,
  createTicketSchema,
  getTicketById,
  listMyTickets,
  replyTicketSchema,
  replyToTicket,
} from '../controllers/supportController.js';
import { authenticateUser } from '../middleware/auth.js';
import { validateRequest } from '../middleware/validateRequest.js';

const router = express.Router();

router.use(authenticateUser);

router.get('/tickets', listMyTickets);
router.post('/tickets', validateRequest({ body: createTicketSchema }), createTicket);
router.get('/tickets/:id', getTicketById);
router.post('/tickets/:id/reply', validateRequest({ body: replyTicketSchema }), replyToTicket);

export default router;
