export const locales = ['en', 'si', 'ta'] as const;
export type AppLocale = (typeof locales)[number];

export const DEFAULT_LOCALE: AppLocale =
  (process.env.NEXT_PUBLIC_DEFAULT_LOCALE as AppLocale | undefined) || 'en';

export const LOCALE_LABELS: Record<AppLocale, string> = {
  en: 'English',
  si: 'සිංහල',
  ta: 'தமிழ்',
};

export function isSupportedLocale(value: string | undefined): value is AppLocale {
  return Boolean(value && (locales as readonly string[]).includes(value));
}
