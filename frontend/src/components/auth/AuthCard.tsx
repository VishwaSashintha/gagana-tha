import React from 'react';
import { BrandLogo } from '@/components/branding/BrandLogo';

export function AuthCard({
  children,
  title,
  description,
  footer,
}: {
  children?: React.ReactNode;
  title: string;
  description?: string;
  footer?: React.ReactNode;
}) {
  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-ink-950 px-4 py-10 text-n-50">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 opacity-70"
        style={{
          backgroundImage:
            'radial-gradient(1px 1px at 12% 18%, #d9e5ff 99%, transparent), radial-gradient(1px 1px at 78% 12%, #d9e5ff 99%, transparent), radial-gradient(1px 1px at 35% 72%, #d9e5ff 99%, transparent), radial-gradient(1px 1px at 88% 81%, #d9e5ff 99%, transparent), radial-gradient(1px 1px at 58% 44%, #d9e5ff 99%, transparent)',
        }}
      />
      <section className="relative w-full max-w-md rounded-2xl border border-white/10 bg-ink-900/90 p-6 shadow-2xl backdrop-blur sm:p-8">
        <div className="mb-7 text-center">
          <BrandLogo size="lg" className="mx-auto mb-3 shadow-sm" />
          <p className="mb-2 text-sm font-semibold tracking-[0.18em] text-blue-200">
            GAGANA THARU
          </p>
          <h1 className="text-2xl font-bold text-white">{title}</h1>
          {description && (
            <p className="mt-2 text-sm text-n-300">{description}</p>
          )}
        </div>
        {children}
        {footer && <div className="mt-6 text-center text-sm">{footer}</div>}
      </section>
    </main>
  );
}
