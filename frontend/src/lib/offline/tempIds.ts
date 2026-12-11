export const TEMP_ID_PREFIX = 'tmp:';
export const OFFLINE_NUM_PREFIX = 'OFF-';

export function newUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function makeTempId(): string {
  return `${TEMP_ID_PREFIX}${newUuid()}`;
}

export function makeOfflineDisplayRef(seed?: string): string {
  const clean = (seed || newUuid()).replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  return `${OFFLINE_NUM_PREFIX}${clean.slice(0, 8).padEnd(8, '0')}`;
}

export function isTempId(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith(TEMP_ID_PREFIX);
}

export function isOfflineDisplayRef(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith(OFFLINE_NUM_PREFIX);
}

export function collectTempIds(value: unknown): string[] {
  const found = new Set<string>();
  const visit = (node: unknown) => {
    if (isTempId(node)) {
      found.add(node);
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    if (node && typeof node === 'object') {
      for (const v of Object.values(node)) visit(v);
    }
  };
  visit(value);
  return [...found];
}

export function replaceTempIdsDeep<T>(
  value: T,
  idMap: Record<string, string>,
): T {
  const visit = (node: unknown): unknown => {
    if (typeof node === 'string') {
      return isTempId(node) && idMap[node] ? idMap[node] : node;
    }
    if (Array.isArray(node)) {
      return node.map((item) => visit(item));
    }
    if (node && typeof node === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(node)) {
        out[k] = visit(v);
      }
      return out;
    }
    return node;
  };
  return visit(value) as T;
}
