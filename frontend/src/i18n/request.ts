import { getRequestConfig } from 'next-intl/server';
import { cookies } from 'next/headers';

export const locales = ['en', 'si', 'ta'] as const;
export type AppLocale = (typeof locales)[number];

export default getRequestConfig(async () => {
  const cookieStore = await cookies();
  const rawLocale = cookieStore.get('gt_locale')?.value;
  const locale: AppLocale =
    rawLocale && (locales as readonly string[]).includes(rawLocale)
      ? (rawLocale as AppLocale)
      : 'en';

  return {
    locale,
    messages: (await import(`../../messages/${locale === 'en' ? 'en' : 'en'}.json`)).default,
  };
});
