import { useSearchParams, useNavigate, Link } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import toast from 'react-hot-toast';
import { api, getApiErrorMessage } from '../../services/api';

const schema = z
  .object({
    password: z
      .string()
      .min(8, 'Minimum 8 characters')
      .regex(/[A-Z]/, 'Include an uppercase letter')
      .regex(/[a-z]/, 'Include a lowercase letter')
      .regex(/[0-9]/, 'Include a number'),
    confirmPassword: z.string(),
  })
  .refine((d) => d.password === d.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });

export function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const email = searchParams.get('email') || '';
  const token = searchParams.get('token') || '';

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm({ resolver: zodResolver(schema) });

  const onSubmit = async (values) => {
    try {
      await api.post('/auth/reset-password', {
        email,
        token,
        password: values.password,
      });
      toast.success('Password reset successfully!');
      navigate('/login');
    } catch (err) {
      toast.error(getApiErrorMessage(err));
    }
  };

  if (!email || !token) {
    return (
      <div className="flex min-h-[calc(100vh-4rem)] items-center justify-center bg-canvas px-4">
        <div className="card-surface max-w-md p-8 text-center">
          <h1 className="font-display text-xl font-bold text-charcoal">Invalid Reset Link</h1>
          <p className="mt-2 text-sm text-stone-500">
            This password reset link is missing required verification parameters.
          </p>
          <Link to="/forgot-password" className="btn-primary mt-6">
            Request a New Link
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-[calc(100vh-4rem)] items-center justify-center bg-canvas px-4 py-12">
      <div className="card-surface w-full max-w-md p-8">
        <h1 className="font-display text-2xl font-bold text-charcoal">Choose a new password</h1>
        <p className="mt-1 text-sm text-stone-500">Resetting password for {email}</p>
        <form onSubmit={handleSubmit(onSubmit)} className="mt-6 space-y-4">
          <div>
            <label className="mb-1 block text-xs font-semibold uppercase text-stone-600">
              New Password
            </label>
            <input type="password" {...register('password')} className="input-field" />
            {errors.password && (
              <p className="mt-1 text-xs text-danger">{errors.password.message}</p>
            )}
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold uppercase text-stone-600">
              Confirm Password
            </label>
            <input type="password" {...register('confirmPassword')} className="input-field" />
            {errors.confirmPassword && (
              <p className="mt-1 text-xs text-danger">{errors.confirmPassword.message}</p>
            )}
          </div>
          <button type="submit" disabled={isSubmitting} className="btn-primary w-full py-3">
            {isSubmitting ? 'Updating...' : 'Reset Password'}
          </button>
        </form>
      </div>
    </div>
  );
}
