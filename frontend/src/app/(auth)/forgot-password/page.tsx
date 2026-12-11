'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { AuthCard } from '@/components/auth/AuthCard';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api/client';
import { ApiError } from '@/lib/api/errors';
import type { components } from '@/types/api.generated';

type ForgotPasswordRequest = components['schemas']['ForgotPasswordDto'];

export default function ForgotPasswordPage() {
  const t = useTranslations('auth');
  const [email, setEmail] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setIsSubmitting(true);
    try {
      const request: ForgotPasswordRequest = { email: email.trim() };
      await api.post<void>('/auth/forgot-password', request, {
        skipRefresh: true,
        skipGlobalEvents: true,
      });
      setSubmitted(true);
    } catch (cause) {
      setError(
        cause instanceof ApiError && cause.isNetworkError
          ? t('networkError')
          : t('unexpectedError'),
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <AuthCard
      title={t('forgotPasswordTitle')}
      description={submitted ? undefined : t('forgotPasswordDescription')}
      footer={
        <Link className="text-blue-200 underline-offset-4 hover:underline" href="/login">
          {t('backToLogin')}
        </Link>
      }
    >
      {submitted ? (
        <p role="status" className="rounded-md bg-emerald-950/60 p-4 text-sm text-emerald-100">
          {t('forgotSubmitted')}
        </p>
      ) : (
        <form className="space-y-5" onSubmit={handleSubmit}>
          <div className="space-y-2">
            <label htmlFor="forgot-email" className="text-sm font-medium text-n-100">
              {t('email')}
            </label>
            <Input
              id="forgot-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className="min-h-11 border-white/15 bg-ink-950 text-white"
            />
          </div>
          {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
          <Button type="submit" disabled={isSubmitting} className="min-h-11 w-full">
            {isSubmitting ? t('sendingResetLink') : t('sendResetLink')}
          </Button>
        </form>
      )}
    </AuthCard>
  );
}
