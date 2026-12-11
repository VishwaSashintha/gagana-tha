import { CookieOptions, Response } from 'express';
import { AppConfiguration } from '../../config/configuration';

export const ACCESS_COOKIE_NAME = 'gt_at';
export const REFRESH_COOKIE_NAME = 'gt_rt';
export const CSRF_COOKIE_NAME = 'gt_csrf';

export function parseDurationMs(ttl: string, fallbackMs: number): number {
  const match = ttl.trim().match(/^(\d+)\s*(s|m|h|d)$/i);
  if (!match) return fallbackMs;
  const value = Number(match[1]);
  const unit = match[2].toLowerCase();
  switch (unit) {
    case 's':
      return value * 1000;
    case 'm':
      return value * 60 * 1000;
    case 'h':
      return value * 60 * 60 * 1000;
    case 'd':
      return value * 24 * 60 * 60 * 1000;
    default:
      return fallbackMs;
  }
}

export function setAuthCookies(
  res: Response,
  tokens: {
    accessToken: string;
    refreshToken?: string;
    csrfToken: string;
  },
  config: AppConfiguration,
): void {
  const secure = config.cookieSecure;
  const accessMaxAge = parseDurationMs(config.jwt.accessTtl, 15 * 60 * 1000);
  const refreshMaxAge = parseDurationMs(config.jwt.refreshTtl, 7 * 24 * 60 * 60 * 1000);

  const baseCookie: CookieOptions = {
    secure,
    sameSite: 'lax',
  };

  res.cookie(ACCESS_COOKIE_NAME, tokens.accessToken, {
    ...baseCookie,
    httpOnly: true,
    path: '/',
    maxAge: accessMaxAge,
  });

  if (tokens.refreshToken) {
    res.cookie(REFRESH_COOKIE_NAME, tokens.refreshToken, {
      ...baseCookie,
      httpOnly: true,
      path: '/api/v1/auth',
      maxAge: refreshMaxAge,
    });
  }

  res.cookie(CSRF_COOKIE_NAME, tokens.csrfToken, {
    ...baseCookie,
    httpOnly: false,
    path: '/',
    maxAge: refreshMaxAge,
  });
}

export function clearAuthCookies(res: Response, config: AppConfiguration): void {
  const secure = config.cookieSecure;
  res.clearCookie(ACCESS_COOKIE_NAME, {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/',
  });
  res.clearCookie(REFRESH_COOKIE_NAME, {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/api/v1/auth',
  });
  res.clearCookie(CSRF_COOKIE_NAME, {
    httpOnly: false,
    secure,
    sameSite: 'lax',
    path: '/',
  });
}
