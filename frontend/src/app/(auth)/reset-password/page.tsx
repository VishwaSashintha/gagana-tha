'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { useTranslations } from 'next-intl';
import { AuthCard } from '@/components/auth/AuthCard';
import { PasswordField } from '@/components/auth/PasswordField';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api/client';
import { ApiError } from '@/lib/api/errors';
import type { components } from '@/types/api.generated';

type ResetPasswordRequest = components['schemas']['ResetPasswordDto'];

function passwordScore(password: string): number {
  return [
    password.length >= 10,
    /[a-z]/.test(password),
    /[A-Z]/.test(password),
    /\d/.test(password),
  ].filter(Boolean).length;
}

function ResetPasswordForm() {
  const t = useTranslations('auth');
  const searchParams = useSearchParams();
  const token = searchParams.get('token')?.trim() ?? '';
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const score = passwordScore(password);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    if (password !== confirmation) {
      setError(t('passwordMismatch'));
      return;
    }
    if (score < 4) {
      setError(t('passwordRequirements'));
      return;
    }
    setIsSubmitting(true);
    try {
      const request: ResetPasswordRequest = { token, newPassword: password };
      await api.post<void>('/auth/reset-password', request, {
        skipRefresh: true,
        skipGlobalEvents: true,
      });
      setSubmitted(true);
    } catch (cause) {
      setError(
        cause instanceof ApiError && cause.isNetworkError
          ? t('networkError')
          : t('resetExpired'),
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  if (!token || submitted) {
    return (
      <AuthCard
        title={submitted ? t('passwordResetSuccess') : t('resetExpired')}
        description={submitted ? t('passwordResetSuccessBody') : t('resetExpiredBody')}
        footer={
          <Link
            className="text-blue-200 underline-offset-4 hover:underline"
            href={submitted ? '/login' : '/forgot-password'}
          >
            {submitted ? t('backToLogin') : t('requestAnotherLink')}
          </Link>
        }
      />
    );
  }

  return (
    <AuthCard title={t('resetPasswordTitle')} description={t('passwordRequirements')}>
      <form className="space-y-5" onSubmit={handleSubmit}>
        <PasswordField
          id="reset-password"
          label={t('newPassword')}
          value={password}
          onChange={setPassword}
          autoComplete="new-password"
          showPasswordLabel={t('showPassword')}
          hidePasswordLabel={t('hidePassword')}
        />
        <div aria-live="polite" className="space-y-1">
          <div
            role="progressbar"
            aria-label={t('passwordStrength')}
            aria-valuemin={0}
            aria-valuemax={4}
            aria-valuenow={score}
            className="h-1.5 overflow-hidden rounded-full bg-white/10"
          >
            <div
              className="h-full bg-blue-400 transition-all"
              style={{ width: `${score * 25}%` }}
            />
          </div>
          <p className="text-xs text-n-300">
            {t('passwordStrength')}: {t(score < 2 ? 'weak' : score < 4 ? 'medium' : 'strong')}
          </p>
        </div>
        <PasswordField
          id="reset-confirm-password"
          label={t('confirmPassword')}
          value={confirmation}
          onChange={setConfirmation}
          autoComplete="new-password"
          showPasswordLabel={t('showPassword')}
          hidePasswordLabel={t('hidePassword')}
        />
        {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
        <Button type="submit" disabled={isSubmitting} className="min-h-11 w-full">
          {isSubmitting ? t('savingPassword') : t('resetPasswordTitle')}
        </Button>
      </form>
    </AuthCard>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={<main className="min-h-screen bg-ink-950" />}>
      <ResetPasswordForm />
    </Suspense>
  );
}
