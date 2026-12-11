'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { useTranslations } from 'next-intl';
import { AuthCard } from '@/components/auth/AuthCard';
import { PasswordField } from '@/components/auth/PasswordField';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ApiError } from '@/lib/api/errors';
import { useSession } from '@/lib/auth/session';
import type { components } from '@/types/api.generated';

type LoginRequest = components['schemas']['LoginDto'];

function LoginForm() {
  const t = useTranslations('auth');
  const router = useRouter();
  const searchParams = useSearchParams();
  const { login } = useSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setIsSubmitting(true);
    try {
      const request: LoginRequest = { email: email.trim(), password };
      const session = await login(request.email, request.password);
      if (session.user.mustChangePassword) {
        router.replace('/profile?force=1');
      } else {
        const next = searchParams.get('next');
        const safeNext =
          next?.startsWith('/') && !next.startsWith('//') && !next.startsWith('/\\')
            ? next
            : '/';
        router.replace(safeNext);
      }
    } catch (cause) {
      if (cause instanceof ApiError) {
        if (cause.isNetworkError) setError(t('networkError'));
        else if (cause.status === 401) setError(t('invalidCredentials'));
        else if (cause.status === 423) {
          setError(cause.message || t('sessionLocked'));
        } else if (cause.status === 403) setError(t('accountDisabled'));
        else setError(t('unexpectedError'));
      } else {
        setError(t('unexpectedError'));
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <AuthCard title={t('signInTitle')} description={t('signInDescription')}>
      <form className="space-y-5" onSubmit={handleSubmit}>
        <div className="space-y-2">
          <label htmlFor="login-email" className="text-sm font-medium text-n-100">
            {t('email')}
          </label>
          <Input
            id="login-email"
            type="email"
            autoComplete="username"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            className="min-h-11 border-white/15 bg-ink-950 text-white placeholder:text-n-500"
          />
        </div>
        <PasswordField
          id="login-password"
          label={t('password')}
          value={password}
          onChange={setPassword}
          autoComplete="current-password"
          showPasswordLabel={t('showPassword')}
          hidePasswordLabel={t('hidePassword')}
        />
        {error && (
          <p role="alert" className="rounded-md bg-red-950/60 p-3 text-sm text-red-200">
            {error}
          </p>
        )}
        <Button type="submit" disabled={isSubmitting} className="min-h-11 w-full">
          {isSubmitting ? t('signingIn') : t('signIn')}
        </Button>
        <div className="text-right">
          <Link className="text-sm text-blue-200 underline-offset-4 hover:underline" href="/forgot-password">
            {t('forgotPassword')}
          </Link>
        </div>
      </form>
    </AuthCard>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<main className="min-h-screen bg-ink-950" />}>
      <LoginForm />
    </Suspense>
  );
}
