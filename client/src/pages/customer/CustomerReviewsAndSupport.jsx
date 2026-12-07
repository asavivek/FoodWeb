import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { Star, LifeBuoy, Send, MessageSquare } from 'lucide-react';
import { api, getApiErrorMessage } from '../../services/api';
import { useAuthStore } from '../../store/authStore';
import { StatusBadge } from '../../components/common/StatusBadge';
import { ImageUploader } from '../../components/common/ImageUploader';

export function MyReviewsPage() {
  const { data: reviews = [], isLoading } = useQuery({
    queryKey: ['my-reviews'],
    queryFn: async () => {
      const res = await api.get('/reviews/me');
      return res.data.data.reviews;
    },
  });

  if (isLoading) return <div className="h-40 animate-pulse rounded-2xl bg-stone-200" />;

  return (
    <div className="space-y-4">
      <h2 className="font-display text-xl font-bold text-charcoal">My Reviews</h2>
      {reviews.length === 0 ? (
        <div className="card-surface p-8 text-center text-sm text-stone-500">
          You haven't reviewed any delivered orders yet.
        </div>
      ) : (
        reviews.map((r) => (
          <div key={r._id} className="card-surface p-5">
            <div className="flex items-center justify-between">
              <Link
                to={`/restaurants/${r.restaurantId?.slug}`}
                className="font-display text-lg font-bold text-charcoal hover:text-primary"
              >
                {r.restaurantId?.restaurantName}
              </Link>
              <span className="inline-flex items-center gap-1 rounded-lg bg-green-50 px-2.5 py-1 text-xs font-bold text-success">
                <Star className="h-3.5 w-3.5 fill-current" />
                {r.rating}/5
              </span>
            </div>
            {r.comment && <p className="mt-2 text-sm text-stone-600">{r.comment}</p>}
            <p className="mt-2 text-xs text-stone-400">
              {new Date(r.createdAt).toLocaleDateString()}
            </p>
          </div>
        ))
      )}
    </div>
  );
}

export function SupportPage() {
  const { isAuthenticated } = useAuthStore();
  const queryClient = useQueryClient();
  const [category, setCategory] = useState('ORDER_ISSUE');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [attachment, setAttachment] = useState({ url: '', publicId: '' });
  const [replyText, setReplyText] = useState({});

  const { data: tickets = [], isLoading } = useQuery({
    queryKey: ['my-support-tickets'],
    enabled: isAuthenticated,
    queryFn: async () => {
      const res = await api.get('/support/tickets');
      return res.data.data.tickets;
    },
  });

  const createMutation = useMutation({
    mutationFn: () =>
      api.post('/support/tickets', {
        category,
        subject,
        description,
        attachments: attachment.url ? [attachment] : [],
      }),
    onSuccess: () => {
      toast.success('Support ticket submitted!');
      setSubject('');
      setDescription('');
      setAttachment({ url: '', publicId: '' });
      queryClient.invalidateQueries({ queryKey: ['my-support-tickets'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const replyMutation = useMutation({
    mutationFn: ({ id, message }) => api.post(`/support/tickets/${id}/reply`, { message }),
    onSuccess: (_, vars) => {
      toast.success('Reply sent');
      setReplyText((prev) => ({ ...prev, [vars.id]: '' }));
      queryClient.invalidateQueries({ queryKey: ['my-support-tickets'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  return (
    <div className="mx-auto max-w-5xl px-4 py-12 sm:px-6">
      <div className="flex items-center gap-3">
        <div className="rounded-2xl bg-cream p-3 text-primary">
          <LifeBuoy className="h-6 w-6" />
        </div>
        <div>
          <h1 className="font-display text-3xl font-bold text-charcoal">Customer Support</h1>
          <p className="text-sm text-stone-500">
            Get help with orders, refunds, or account questions
          </p>
        </div>
      </div>

      {!isAuthenticated ? (
        <div className="card-surface mt-8 p-8 text-center">
          <p className="text-sm text-stone-600">
            Please sign in to submit and track support tickets.
          </p>
          <Link to="/login" className="btn-primary mt-4 inline-flex">
            Sign In
          </Link>
        </div>
      ) : (
        <div className="mt-8 grid gap-8 lg:grid-cols-12">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              createMutation.mutate();
            }}
            className="card-surface space-y-4 p-6 lg:col-span-5"
          >
            <h2 className="font-display text-lg font-bold text-charcoal">Open a Ticket</h2>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="input-field"
            >
              <option value="ORDER_ISSUE">Order Issue</option>
              <option value="PAYMENT_REFUND">Payment / Refund</option>
              <option value="DELIVERY_ISSUE">Delivery Issue</option>
              <option value="RESTAURANT_QUALITY">Food Quality</option>
              <option value="ACCOUNT_HELP">Account Help</option>
              <option value="OTHER">Other</option>
            </select>
            <input
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Subject *"
              className="input-field"
              required
            />
            <textarea
              rows={4}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Describe the problem in detail..."
              className="input-field"
              required
            />
            <ImageUploader
              label="Supporting Image (Optional)"
              value={attachment}
              onChange={setAttachment}
              folder="foodweb/support"
            />
            <button type="submit" disabled={createMutation.isPending} className="btn-primary w-full">
              <Send className="h-4 w-4" />
              Submit Ticket
            </button>
          </form>

          <div className="space-y-4 lg:col-span-7">
            <h2 className="font-display text-lg font-bold text-charcoal">Your Support Tickets</h2>
            {isLoading ? (
              <div className="h-40 animate-pulse rounded-2xl bg-stone-200" />
            ) : tickets.length === 0 ? (
              <div className="card-surface p-8 text-center text-sm text-stone-500">
                No support tickets opened yet.
              </div>
            ) : (
              tickets.map((t) => (
                <div key={t._id} className="card-surface p-5 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="font-mono text-xs font-bold text-primary">
                        {t.ticketNumber}
                      </span>
                      <h3 className="font-display text-base font-bold text-charcoal">{t.subject}</h3>
                    </div>
                    <StatusBadge status={t.status} />
                  </div>
                  <div className="space-y-2 rounded-xl bg-canvas p-3">
                    {(t.messages || []).map((m, idx) => (
                      <div key={idx} className="text-xs">
                        <span className="font-bold text-charcoal">{m.senderRole}: </span>
                        <span className="text-stone-600">{m.message}</span>
                      </div>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <input
                      value={replyText[t._id] || ''}
                      onChange={(e) =>
                        setReplyText((prev) => ({ ...prev, [t._id]: e.target.value }))
                      }
                      placeholder="Write a reply..."
                      className="input-field py-2 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (replyText[t._id]?.trim()) {
                          replyMutation.mutate({ id: t._id, message: replyText[t._id].trim() });
                        }
                      }}
                      className="btn-secondary px-3 py-2 text-xs"
                    >
                      <MessageSquare className="h-3.5 w-3.5" />
                      Reply
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
