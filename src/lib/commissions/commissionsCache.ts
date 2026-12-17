const CACHE_TTL_MS = 180_000;
const COUPON_TTL_MS = 180_000;
const BACKFILL_COUNTS_TTL_MS = 60_000;

interface CacheEntry<T> {
  expiresAt: number;
  data: T;
}

const comissoesXrsCache = new Map<string, CacheEntry<any>>();
const comissoesSimpleCache = new Map<string, CacheEntry<any>>();
let couponMapCache: CacheEntry<Map<string, number>> | null = null;
let backfillCountsCache: CacheEntry<any> | null = null;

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

export function getCachedCouponMap(): Map<string, number> | null {
  if (!couponMapCache) return null;
  if (Date.now() > couponMapCache.expiresAt) {
    couponMapCache = null;
    return null;
  }
  return couponMapCache.data;
}

export function setCachedCouponMap(data: Map<string, number>): void {
  couponMapCache = { expiresAt: Date.now() + COUPON_TTL_MS, data };
}

export function getCachedBackfillCounts<T>(): T | null {
  if (!backfillCountsCache) return null;
  if (Date.now() > backfillCountsCache.expiresAt) {
    backfillCountsCache = null;
    return null;
  }
  return backfillCountsCache.data as T;
}

export function setCachedBackfillCounts<T>(data: T): void {
  backfillCountsCache = { expiresAt: Date.now() + BACKFILL_COUNTS_TTL_MS, data };
}

export function invalidateAllComissoesCaches(): void {
  comissoesXrsCache.clear();
  comissoesSimpleCache.clear();
  couponMapCache = null;
  backfillCountsCache = null;
}
