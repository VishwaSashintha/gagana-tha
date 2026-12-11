export interface ApiErrorDetail {
  field?: string;
  message: string;
  [key: string]: unknown;
}

export interface ApiErrorOptions {
  status: number;
  code: string;
  message: string;
  details?: ApiErrorDetail[];
  requestId?: string;
  isNetworkError?: boolean;
}

export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: ApiErrorDetail[];
  public readonly requestId?: string;
  public readonly isNetworkError: boolean;

  constructor(options: ApiErrorOptions) {
    super(options.message);
    this.name = 'ApiError';
    this.status = options.status;
    this.code = options.code;
    this.details = options.details;
    this.requestId = options.requestId;
    this.isNetworkError = Boolean(options.isNetworkError);
  }

  get isUnauthorized(): boolean {
    return this.status === 401;
  }

  get isTokenExpired(): boolean {
    return this.status === 401 && this.code === 'TOKEN_EXPIRED';
  }

  get isForbidden(): boolean {
    return this.status === 403;
  }

  get isLocked(): boolean {
    return this.status === 423;
  }

  get isConflict(): boolean {
    return this.status === 409;
  }
}

export type ApiEventType = 'unauthenticated' | 'forbidden' | 'locked';
export type ApiEventListener = (event: { type: ApiEventType; error: ApiError }) => void;

const listeners = new Set<ApiEventListener>();

export function subscribeApiEvents(listener: ApiEventListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function emitApiEvent(type: ApiEventType, error: ApiError): void {
  for (const listener of listeners) {
    try {
      listener({ type, error });
    } catch {
      // Never break API control flow on event listener error
    }
  }
}

interface BackendErrorShape {
  error?: {
    code?: string;
    message?: string;
    details?: ApiErrorDetail[];
  };
  meta?: {
    requestId?: string;
  };
  code?: string;
  message?: string | string[];
  details?: ApiErrorDetail[];
}

export function parseApiError(status: number, body: unknown, fallbackStatusText = 'Request failed'): ApiError {
  if (body && typeof body === 'object') {
    const raw = body as BackendErrorShape;
    if (raw.error && typeof raw.error === 'object') {
      return new ApiError({
        status,
        code: raw.error.code || `HTTP_${status}`,
        message: raw.error.message || fallbackStatusText,
        details: Array.isArray(raw.error.details) ? raw.error.details : undefined,
        requestId: raw.meta?.requestId,
      });
    }
    const msg = Array.isArray(raw.message)
      ? raw.message[0]
      : typeof raw.message === 'string'
        ? raw.message
        : fallbackStatusText;
    return new ApiError({
      status,
      code: raw.code || `HTTP_${status}`,
      message: msg || fallbackStatusText,
      details: Array.isArray(raw.details) ? raw.details : undefined,
      requestId: raw.meta?.requestId,
    });
  }

  return new ApiError({
    status,
    code: `HTTP_${status}`,
    message: typeof body === 'string' && body.trim() ? body : fallbackStatusText,
  });
}
