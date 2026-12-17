const FRESH_TTL_MS = 180_000;
const STALE_TTL_MS = 900_000;
const CACHE_TTL_MS = FRESH_TTL_MS;
const COUPON_TTL_MS = 180_000;
const MARGIN_CONFIG_TTL_MS = 180_000;
const BACKFILL_COUNTS_TTL_MS = 60_000;

interface CacheEntry<T> {
  expiresAt: number;
  staleUntil?: number;
  data: T;
}

const comissoesXrsCache = new Map<string, CacheEntry<any>>();
const comissoesSimpleCache = new Map<string, CacheEntry<any>>();
let couponMapCache: CacheEntry<Map<string, number>> | null = null;
let marginConfigCache: CacheEntry<Map<string, number>> | null = null;
let backfillCountsCache: CacheEntry<any> | null = null;

export function getCachedXrsEntry<T>(key: string): { data: T; isStale: boolean } | null {
  const hit = comissoesXrsCache.get(key);
  if (!hit) return null;
  const now = Date.now();
  const staleUntil = hit.staleUntil ?? hit.expiresAt;
  if (now > staleUntil) {
    comissoesXrsCache.delete(key);
    return null;
  }
  return {
    data: hit.data as T,
    isStale: now > hit.expiresAt,
  };
}

export function getCachedXrsRows<T>(key: string): T | null {
  const hit = getCachedXrsEntry<T>(key);
  if (!hit || hit.isStale) return null;
  return hit.data;
}

export function setCachedXrsRows<T>(key: string, data: T): void {
  if (comissoesXrsCache.size > 20) {
    comissoesXrsCache.clear();
  }
  const now = Date.now();
  comissoesXrsCache.set(key, {
    expiresAt: now + FRESH_TTL_MS,
    staleUntil: now + STALE_TTL_MS,
    data,
  });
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

export function getCachedMarginConfig(): Map<string, number> | null {
  if (!marginConfigCache) return null;
  if (Date.now() > marginConfigCache.expiresAt) {
    marginConfigCache = null;
    return null;
  }
  return marginConfigCache.data;
}

export function setCachedMarginConfig(data: Map<string, number>): void {
  marginConfigCache = { expiresAt: Date.now() + MARGIN_CONFIG_TTL_MS, data };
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
  marginConfigCache = null;
  backfillCountsCache = null;
}
