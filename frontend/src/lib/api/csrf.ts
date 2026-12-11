export const CSRF_COOKIE_NAME = 'gt_csrf';
export const CSRF_HEADER_NAME = 'X-CSRF-Token';

let fallbackCsrfToken: string | null = null;

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function isMutatingMethod(method?: string): boolean {
  if (!method) return false;
  return MUTATING_METHODS.has(method.toUpperCase());
}

export function setCsrfToken(token: string | null): void {
  fallbackCsrfToken = token;
}

export function getCsrfToken(): string | null {
  if (typeof document !== 'undefined' && document.cookie) {
    const prefix = `${CSRF_COOKIE_NAME}=`;
    const parts = document.cookie.split(';');
    for (const part of parts) {
      const trimmed = part.trim();
      if (trimmed.startsWith(prefix)) {
        const value = decodeURIComponent(trimmed.slice(prefix.length));
        if (value) {
          fallbackCsrfToken = value;
          return value;
        }
      }
    }
  }
  return fallbackCsrfToken;
}
