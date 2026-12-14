const CACHE_TTL_MS = 20_000;

interface CacheEntry<T> {
  expiresAt: number;
  data: T;
}

const comissoesXrsCache = new Map<string, CacheEntry<any>>();
const comissoesSimpleCache = new Map<string, CacheEntry<any>>();

export function getCachedXrsRows<T>(key: string): T | null {
  const hit = comissoesXrsCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    comissoesXrsCache.delete(key);
    return null;
  }
  return hit.data as T;
}

export function setCachedXrsRows<T>(key: string, data: T): void {
  if (comissoesXrsCache.size > 20) {
    comissoesXrsCache.clear();
  }
  comissoesXrsCache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, data });
}

export function getCachedSimpleComissoesRows<T>(key: string): T | null {
  const hit = comissoesSimpleCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    comissoesSimpleCache.delete(key);
    return null;
  }
  return hit.data as T;
}

export function setCachedSimpleComissoesRows<T>(key: string, data: T): void {
  if (comissoesSimpleCache.size > 20) {
    comissoesSimpleCache.clear();
  }
  comissoesSimpleCache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, data });
}

export function invalidateAllComissoesCaches(): void {
  comissoesXrsCache.clear();
  comissoesSimpleCache.clear();
}
