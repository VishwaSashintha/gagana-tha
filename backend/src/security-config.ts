export function isSwaggerEnabled(
  nodeEnv: 'development' | 'production' | 'test',
): boolean {
  return nodeEnv !== 'production';
}

export function isCorsOriginAllowed(
  nodeEnv: 'development' | 'production' | 'test',
  corsOrigins: string[],
  origin: string | undefined,
): boolean {
  if (nodeEnv !== 'production') return true;
  return origin === undefined || corsOrigins.includes(origin);
}

export function normalizeCorsOrigin(origin: string): string | null {
  try {
    const url = new URL(origin);
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    if (url.pathname !== '/' || url.search || url.hash) return null;
    if (!url.hostname || url.hostname.includes('*')) return null;
    return `https://${url.hostname.toLowerCase()}${url.port ? `:${url.port}` : ''}`;
  } catch {
    return null;
  }
}
