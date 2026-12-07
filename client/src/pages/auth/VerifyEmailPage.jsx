import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CheckCircle2, XCircle, Loader2 } from 'lucide-react';
import { api, getApiErrorMessage } from '../../services/api';

export function VerifyEmailPage() {
  const [searchParams] = useSearchParams();
  const email = searchParams.get('email') || '';
  const token = searchParams.get('token') || '';
  const [status, setStatus] = useState('loading');
  const [message, setMessage] = useState('Verifying your email address...');

  useEffect(() => {
    if (!email || !token) {
      setStatus('error');
      setMessage('Verification link is incomplete.');
      return;
    }

    api
      .post('/auth/verify-email', { email, token })
      .then(() => {
        setStatus('success');
        setMessage('Your email has been verified! You can now enjoy all FoodWeb features.');
      })
      .catch((err) => {
        setStatus('error');
        setMessage(getApiErrorMessage(err, 'Verification link is invalid or expired.'));
      });
  }, [email, token]);

  return (
    <div className="flex min-h-[calc(100vh-4rem)] items-center justify-center bg-canvas px-4">
      <div className="card-surface w-full max-w-md p-8 text-center">
        {status === 'loading' && (
          <Loader2 className="mx-auto h-12 w-12 animate-spin text-primary" />
        )}
        {status === 'success' && <CheckCircle2 className="mx-auto h-12 w-12 text-success" />}
        {status === 'error' && <XCircle className="mx-auto h-12 w-12 text-danger" />}
        <h1 className="mt-4 font-display text-2xl font-bold text-charcoal">
          {status === 'loading'
            ? 'Verifying Email'
            : status === 'success'
            ? 'Email Verified'
            : 'Verification Failed'}
        </h1>
        <p className="mt-2 text-sm text-stone-600">{message}</p>
        <Link to="/login" className="btn-primary mt-6 inline-flex">
          Continue to FoodWeb
        </Link>
      </div>
    </div>
  );
}
