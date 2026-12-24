const entries = new Map<string, { value: string; expiresAt: number }>();

export function setCache(key: string, value: string, ttlMs: number): void {
  entries.set(key, { value, expiresAt: Date.now() + ttlMs });
}

export function getCache(key: string): string | undefined {
  const entry = entries.get(key);
  return entry !== undefined && entry.expiresAt > Date.now() ? entry.value : undefined;
}
