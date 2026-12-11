import { defaultCache } from '@serwist/next/worker';
import type { PrecacheEntry, RuntimeCaching, SerwistGlobalConfig } from 'serwist';
import {
  ExpirationPlugin,
  NetworkOnly,
  Serwist,
  StaleWhileRevalidate,
} from 'serwist';

declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined;
  }
}

declare const self: WorkerGlobalScope;

const REFERENCE_GET_PREFIXES = [
  '/api/v1/sync/bootstrap',
  '/api/v1/reference',
  '/api/v1/settings/public',
  '/api/v1/couriers',
  '/api/v1/branches',
];

const apiMutationRule: RuntimeCaching = {
  matcher: ({ url, request }) =>
    url.pathname.startsWith('/api/v1/') && request.method !== 'GET',
  handler: new NetworkOnly(),
};

const apiReferenceGetRule: RuntimeCaching = {
  matcher: ({ url, request }) =>
    request.method === 'GET' &&
    REFERENCE_GET_PREFIXES.some((prefix) => url.pathname.startsWith(prefix)),
  handler: new StaleWhileRevalidate({
    cacheName: 'gt-api-reference-v1',
    plugins: [
      new ExpirationPlugin({
        maxEntries: 64,
        maxAgeSeconds: 24 * 60 * 60,
      }),
    ],
  }),
};

const apiOtherGetRule: RuntimeCaching = {
  matcher: ({ url, request }) =>
    request.method === 'GET' && url.pathname.startsWith('/api/v1/'),
  handler: new NetworkOnly(),
};

const serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  skipWaiting: true,
  clientsClaim: true,
  navigationPreload: true,
  runtimeCaching: [
    apiMutationRule,
    apiReferenceGetRule,
    apiOtherGetRule,
    ...defaultCache,
  ],
});

serwist.addEventListeners();
