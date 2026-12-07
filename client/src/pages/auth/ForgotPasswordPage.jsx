import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import toast from 'react-hot-toast';
import { Mail, ArrowLeft, CheckCircle2 } from 'lucide-react';
import { api, getApiErrorMessage } from '../../services/api';

const schema = z.object({
  email: z.string().email('Enter a valid email address'),
});

export function ForgotPasswordPage() {
  const [submitted, setSubmitted] = useState(false);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm({ resolver: zodResolver(schema) });

  const onSubmit = async (values) => {
    try {
      await api.post('/auth/forgot-password', values);
      setSubmitted(true);
      toast.success('Reset request processed');
    } catch (err) {
      toast.error(getApiErrorMessage(err));
    }
  };

  return (
    <div className="flex min-h-[calc(100vh-4rem)] items-center justify-center bg-canvas px-4 py-12">
      <div className="card-surface w-full max-w-md p-8">
        {submitted ? (
          <div className="text-center">
            <CheckCircle2 className="mx-auto h-12 w-12 text-success" />
            <h1 className="mt-4 font-display text-2xl font-bold text-charcoal">Check your inbox</h1>
            <p className="mt-2 text-sm text-stone-600">
              If an account matches that email, we sent instructions to reset your password.
            </p>
            <Link to="/login" className="btn-primary mt-6 w-full">
              Back to Sign In
            </Link>
          </div>
        ) : (
          <>
            <h1 className="font-display text-2xl font-bold text-charcoal">Reset your password</h1>
            <p className="mt-1 text-sm text-stone-500">
              Enter your registered email to receive a secure password reset link.
            </p>
            <form onSubmit={handleSubmit(onSubmit)} className="mt-6 space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-semibold uppercase text-stone-600">
                  Email Address
                </label>
                <div className="relative">
                  <Mail className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400" />
                  <input
                    type="email"
                    {...register('email')}
                    placeholder="you@example.com"
                    className="input-field pl-10"
                  />
                </div>
                {errors.email && (
                  <p className="mt-1 text-xs text-danger">{errors.email.message}</p>
                )}
              </div>
              <button type="submit" disabled={isSubmitting} className="btn-primary w-full py-3">
                {isSubmitting ? 'Sending...' : 'Send Reset Link'}
              </button>
            </form>
            <Link
              to="/login"
              className="mt-5 inline-flex items-center gap-1.5 text-sm font-semibold text-stone-600 hover:text-primary"
            >
              <ArrowLeft className="h-4 w-4" />
              Back to Sign In
            </Link>
          </>
        )}
      </div>
    </div>
  );
}
