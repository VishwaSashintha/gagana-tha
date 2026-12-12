import { CSRF_HEADER_NAME, getCsrfToken, isMutatingMethod, setCsrfToken } from './csrf';
import { ApiError, emitApiEvent, parseApiError } from './errors';

export const API_PREFIX = '/api/v1';

export interface PaginatedResponse<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface ApiEnvelope<T> {
  data: T;
  meta?: Record<string, unknown>;
}

type PaginationMeta = Pick<PaginatedResponse<unknown>, 'total' | 'page' | 'limit' | 'totalPages'>;

function isPaginationMeta(meta: Record<string, unknown> | undefined): meta is Record<keyof PaginationMeta, number> {
  return Boolean(
    meta &&
      ['total', 'page', 'limit', 'totalPages'].every(
        (key) => typeof meta[key] === 'number' && Number.isFinite(meta[key]),
      ),
  );
}

function unwrapData<T>(envelope: ApiEnvelope<T>): T {
  const { data, meta } = envelope;
  if (
    data !== null &&
    typeof data === 'object' &&
    'items' in data &&
    Array.isArray(data.items) &&
    isPaginationMeta(meta)
  ) {
    return { ...data, ...meta } as T;
  }
  return data;
}

export interface RequestOptions extends Omit<RequestInit, 'body' | 'method'> {
  method?: string;
  body?: unknown;
  params?: Record<string, unknown>;
  idempotencyKey?: string;
  skipRefresh?: boolean;
  skipGlobalEvents?: boolean;
}

let refreshFlight: Promise<boolean> | null = null;

function buildUrl(path: string, params?: Record<string, unknown>): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const fullPath = normalizedPath.startsWith(API_PREFIX)
    ? normalizedPath
    : `${API_PREFIX}${normalizedPath}`;

  if (!params) return fullPath;

  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item !== undefined && item !== null && item !== '') {
          search.append(key, String(item));
        }
      }
    } else {
      search.set(key, String(value));
    }
  }

  const qs = search.toString();
  return qs ? `${fullPath}?${qs}` : fullPath;
}

async function runSingleFlightRefresh(): Promise<boolean> {
  if (refreshFlight) {
    return refreshFlight;
  }

  refreshFlight = (async () => {
    try {
      const headers = new Headers();
      const csrf = getCsrfToken();
      if (csrf) {
        headers.set(CSRF_HEADER_NAME, csrf);
      }

      const res = await fetch(`${API_PREFIX}/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
        headers,
      });

      if (!res.ok) {
        setCsrfToken(null);
        return false;
      }

      const text = await res.text();
      if (text) {
        try {
          const json = JSON.parse(text) as { data?: { csrfToken?: string } };
          if (json.data?.csrfToken) {
            setCsrfToken(json.data.csrfToken);
          }
        } catch {
          // Non-JSON refresh response still counts if 2xx
        }
      }
      return true;
    } catch {
      return false;
    } finally {
      refreshFlight = null;
    }
  })();

  return refreshFlight;
}

async function executeFetch(path: string, options: RequestOptions = {}): Promise<Response> {
  const method = (options.method || 'GET').toUpperCase();
  const headers = new Headers(options.headers);
  const url = buildUrl(path, options.params);

  const isFormData =
    typeof FormData !== 'undefined' && options.body instanceof FormData;
  const isRawBinary =
    options.body instanceof Blob || options.body instanceof ArrayBuffer;

  let encodedBody: BodyInit | undefined;
  if (options.body !== undefined) {
    if (isFormData || isRawBinary || typeof options.body === 'string') {
      encodedBody = options.body as BodyInit;
    } else {
      if (!headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      encodedBody = JSON.stringify(options.body);
    }
  }

  if (!headers.has('Accept')) {
    headers.set('Accept', 'application/json');
  }

  if (isMutatingMethod(method)) {
    const csrf = getCsrfToken();
    if (csrf && !headers.has(CSRF_HEADER_NAME)) {
      headers.set(CSRF_HEADER_NAME, csrf);
    }
  }

  if (options.idempotencyKey && !headers.has('Idempotency-Key')) {
    headers.set('Idempotency-Key', options.idempotencyKey);
  }

  let response: Response;
  try {
    response = await fetch(url, {
      ...options,
      method,
      headers,
      body: encodedBody,
      credentials: 'include',
    });
  } catch (err) {
    throw new ApiError({
      status: 0,
      code: 'NETWORK_ERROR',
      message: err instanceof Error ? err.message : 'Network request failed',
      isNetworkError: true,
    });
  }

  return response;
}

async function parseErrorBody(response: Response): Promise<unknown> {
  const text = await response.text().catch(() => '');
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

export async function apiRequestWithMeta<T>(
  path: string,
  options: RequestOptions = {},
): Promise<ApiEnvelope<T>> {
  let response = await executeFetch(path, options);

  if (!response.ok) {
    const errBody = await parseErrorBody(response);
    let apiError = parseApiError(response.status, errBody, response.statusText);

    const isAuthRefreshEligible =
      !options.skipRefresh &&
      apiError.isTokenExpired &&
      !path.includes('/auth/login') &&
      !path.includes('/auth/refresh');

    if (isAuthRefreshEligible) {
      const refreshed = await runSingleFlightRefresh();
      if (refreshed) {
        response = await executeFetch(path, { ...options, skipRefresh: true });
        if (!response.ok) {
          const retryErrBody = await parseErrorBody(response);
          apiError = parseApiError(response.status, retryErrBody, response.statusText);
        } else {
          return unwrapSuccessResponse<T>(response);
        }
      }
    }

    if (!options.skipGlobalEvents) {
      if (apiError.status === 401) {
        emitApiEvent('unauthenticated', apiError);
      } else if (apiError.status === 403) {
        emitApiEvent('forbidden', apiError);
      } else if (apiError.status === 423) {
        emitApiEvent('locked', apiError);
      }
    }

    throw apiError;
  }

  return unwrapSuccessResponse<T>(response);
}

async function unwrapSuccessResponse<T>(response: Response): Promise<ApiEnvelope<T>> {
  if (response.status === 204 || response.status === 205) {
    return { data: undefined as T };
  }

  const text = await response.text();
  if (!text) {
    return { data: undefined as T };
  }

  const parsed = JSON.parse(text) as unknown;
  if (parsed && typeof parsed === 'object' && 'data' in parsed) {
    const envelope = parsed as { data: T; meta?: Record<string, unknown> };
    return { data: envelope.data, meta: envelope.meta };
  }

  return { data: parsed as T };
}

export async function apiBlob(
  path: string,
  options: Omit<RequestOptions, 'body'> & { body?: unknown } = {},
): Promise<{ blob: Blob; filename?: string; contentType: string; headers: Headers }> {
  let response = await executeFetch(path, options);

  if (!response.ok) {
    const errBody = await parseErrorBody(response);
    let apiError = parseApiError(response.status, errBody, response.statusText);

    if (!options.skipRefresh && apiError.isTokenExpired) {
      const refreshed = await runSingleFlightRefresh();
      if (refreshed) {
        response = await executeFetch(path, { ...options, skipRefresh: true });
        if (!response.ok) {
          const retryErr = await parseErrorBody(response);
          apiError = parseApiError(response.status, retryErr, response.statusText);
        }
      }
    }

    if (!response.ok) {
      if (!options.skipGlobalEvents) {
        if (apiError.status === 401) emitApiEvent('unauthenticated', apiError);
        else if (apiError.status === 403) emitApiEvent('forbidden', apiError);
        else if (apiError.status === 423) emitApiEvent('locked', apiError);
      }
      throw apiError;
    }
  }

  const blob = await response.blob();
  const disp = response.headers.get('content-disposition') ?? '';
  const match = /filename="?([^";]+)"?/i.exec(disp);
  return {
    blob,
    filename: match?.[1],
    contentType: response.headers.get('content-type') || 'application/octet-stream',
    headers: response.headers,
  };
}

export const api = {
  get: async <T>(path: string, params?: Record<string, unknown>, options?: RequestOptions) => {
    const res = await apiRequestWithMeta<T>(path, { ...options, method: 'GET', params });
    return unwrapData(res);
  },
  getWithMeta: async <T>(
    path: string,
    params?: Record<string, unknown>,
    options?: RequestOptions,
  ) => apiRequestWithMeta<T>(path, { ...options, method: 'GET', params }),
  post: async <T>(path: string, body?: unknown, options?: RequestOptions) => {
    const res = await apiRequestWithMeta<T>(path, { ...options, method: 'POST', body });
    return res.data;
  },
  postWithMeta: async <T>(path: string, body?: unknown, options?: RequestOptions) =>
    apiRequestWithMeta<T>(path, { ...options, method: 'POST', body }),
  patch: async <T>(path: string, body?: unknown, options?: RequestOptions) => {
    const res = await apiRequestWithMeta<T>(path, { ...options, method: 'PATCH', body });
    return res.data;
  },
  put: async <T>(path: string, body?: unknown, options?: RequestOptions) => {
    const res = await apiRequestWithMeta<T>(path, { ...options, method: 'PUT', body });
    return res.data;
  },
  delete: async <T = void>(path: string, options?: RequestOptions) => {
    const res = await apiRequestWithMeta<T>(path, { ...options, method: 'DELETE' });
    return res.data;
  },
  upload: async <T>(path: string, formData: FormData, options?: RequestOptions) => {
    const res = await apiRequestWithMeta<T>(path, {
      ...options,
      method: 'POST',
      body: formData,
    });
    return res.data;
  },
  blob: apiBlob,
};

export function resetRefreshFlightForTests(): void {
  refreshFlight = null;
}
