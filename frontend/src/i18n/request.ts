import { getRequestConfig } from 'next-intl/server';
import { cookies } from 'next/headers';
import { AppLocale, DEFAULT_LOCALE, isSupportedLocale } from './config';

export default getRequestConfig(async () => {
  const cookieStore = await cookies();
  const rawLocale = cookieStore.get('gt_locale')?.value;
  const locale: AppLocale = isSupportedLocale(rawLocale) ? rawLocale : DEFAULT_LOCALE;

  return {
    locale,
    messages: (await import(`../../messages/${locale}.json`)).default,
  };
});
