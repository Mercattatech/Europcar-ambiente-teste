export type LiveExchangeRateSource =
  | 'OPEN_ER_API'
  | 'FRANKFURTER'
  | 'AWESOME_API'
  | 'CACHE_STALE'
  | 'UNAVAILABLE';

export interface LiveExchangeRatesSnapshot {
  baseCurrency: 'BRL';
  ratesToBrl: Record<string, number>;
  source: LiveExchangeRateSource;
  updatedAt: string;
}

const TTL_MS = 15 * 60 * 1000;
const STALE_MAX_MS = 6 * 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 2500;

let cachedSnapshot: LiveExchangeRatesSnapshot | null = null;
let cachedAtMs = 0;
let inflightFetch: Promise<LiveExchangeRatesSnapshot> | null = null;

function round6(n: number): number {
  return Math.round((n + Number.EPSILON) * 1_000_000) / 1_000_000;
}

async function fetchFromOpenErApi(): Promise<LiveExchangeRatesSnapshot | null> {
  try {
    const res = await fetch('https://open.er-api.com/v6/latest/BRL', {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const data = await res.json();
    const rawRates = data?.rates;
    if (!rawRates || typeof rawRates !== 'object') return null;

    const ratesToBrl: Record<string, number> = { BRL: 1 };
    for (const [k, v] of Object.entries(rawRates)) {
      const num = Number(v);
      const code = String(k || '').trim().toUpperCase();
      if (code && code !== 'BRL' && Number.isFinite(num) && num > 0) {
        ratesToBrl[code] = round6(1 / num);
      }
    }

    if (Object.keys(ratesToBrl).length <= 1) return null;
    return {
      baseCurrency: 'BRL',
      ratesToBrl,
      source: 'OPEN_ER_API',
      updatedAt: new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

async function fetchFromFrankfurter(): Promise<LiveExchangeRatesSnapshot | null> {
  try {
    const res = await fetch('https://api.frankfurter.app/latest?from=BRL', {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const data = await res.json();
    const rawRates = data?.rates;
    if (!rawRates || typeof rawRates !== 'object') return null;

    const ratesToBrl: Record<string, number> = { BRL: 1 };
    for (const [k, v] of Object.entries(rawRates)) {
      const num = Number(v);
      const code = String(k || '').trim().toUpperCase();
      if (code && code !== 'BRL' && Number.isFinite(num) && num > 0) {
        ratesToBrl[code] = round6(1 / num);
      }
    }

    if (Object.keys(ratesToBrl).length <= 1) return null;
    return {
      baseCurrency: 'BRL',
      ratesToBrl,
      source: 'FRANKFURTER',
      updatedAt: new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

async function fetchFromAwesomeApi(): Promise<LiveExchangeRatesSnapshot | null> {
  try {
    const res = await fetch(
      'https://economia.awesomeapi.com.br/json/last/EUR-BRL,USD-BRL,GBP-BRL,CHF-BRL,ZAR-BRL',
      {
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        cache: 'no-store',
      }
    );
    if (!res.ok) return null;
    const data = await res.json();
    if (!data || typeof data !== 'object') return null;

    const ratesToBrl: Record<string, number> = { BRL: 1 };
    for (const item of Object.values(data as Record<string, any>)) {
      const code = String(item?.code || '').trim().toUpperCase();
      const bid = parseFloat(String(item?.bid ?? ''));
      if (code && code !== 'BRL' && Number.isFinite(bid) && bid > 0) {
        ratesToBrl[code] = round6(bid);
      }
    }

    if (Object.keys(ratesToBrl).length <= 1) return null;
    return {
      baseCurrency: 'BRL',
      ratesToBrl,
      source: 'AWESOME_API',
      updatedAt: new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

function raceFirstTruthy<T>(promises: Array<Promise<T | null>>): Promise<T | null> {
  return new Promise((resolve) => {
    let pending = promises.length;
    let settled = false;
    if (pending === 0) {
      resolve(null);
      return;
    }
    for (const p of promises) {
      p.then((val) => {
        if (!settled && val) {
          settled = true;
          resolve(val);
          return;
        }
        pending -= 1;
        if (!settled && pending <= 0) {
          settled = true;
          resolve(null);
        }
      }).catch(() => {
        pending -= 1;
        if (!settled && pending <= 0) {
          settled = true;
          resolve(null);
        }
      });
    }
  });
}

async function loadLiveSnapshot(): Promise<LiveExchangeRatesSnapshot> {
  const fromPrimary = await raceFirstTruthy([fetchFromOpenErApi(), fetchFromFrankfurter()]);
  if (fromPrimary) return fromPrimary;

  const fromAwesome = await fetchFromAwesomeApi();
  if (fromAwesome) return fromAwesome;

  if (cachedSnapshot) {
    return {
      ...cachedSnapshot,
      source: 'CACHE_STALE',
    };
  }

  return {
    baseCurrency: 'BRL',
    ratesToBrl: { BRL: 1 },
    source: 'UNAVAILABLE',
    updatedAt: new Date().toISOString(),
  };
}

function triggerRefresh(): Promise<LiveExchangeRatesSnapshot> {
  const run = loadLiveSnapshot()
    .then((snap) => {
      if (snap.source !== 'UNAVAILABLE') {
        cachedSnapshot = snap;
        cachedAtMs = Date.now();
      }
      return snap;
    })
    .finally(() => {
      if (inflightFetch === run) {
        inflightFetch = null;
      }
    });

  inflightFetch = run;
  return run;
}

/**
 * Obtém as cotações atuais (1 unidade da moeda estrangeira → BRL) com cache de 15 minutos,
 * stale-while-revalidate de até 6 horas e race paralelo entre Open ER API e Frankfurter.
 */
export async function getLiveExchangeRates(opts?: {
  forceRefresh?: boolean;
}): Promise<LiveExchangeRatesSnapshot> {
  const forceRefresh = !!opts?.forceRefresh;
  const now = Date.now();

  if (!forceRefresh && cachedSnapshot) {
    const age = now - cachedAtMs;
    if (age < TTL_MS) {
      return cachedSnapshot;
    }
    if (age < STALE_MAX_MS) {
      if (!inflightFetch) {
        void triggerRefresh();
      }
      return cachedSnapshot;
    }
  }

  if (inflightFetch && !forceRefresh) {
    return inflightFetch;
  }

  return triggerRefresh();
}

/**
 * Resolve a cotação atual em BRL para uma moeda.
 * Retorna `isLive: true` quando veio da tabela ao vivo (ou BRL = 1),
 * e `isLive: false` quando caiu no fallback salvo na reserva.
 */
export function resolveLiveRateToBrl(
  currency: string | null | undefined,
  snapshot: LiveExchangeRatesSnapshot | null | undefined,
  fallbackRate?: number | null
): { rate: number | null; isLive: boolean } {
  const cur = String(currency || '').trim().toUpperCase();
  if (cur === 'BRL') {
    return { rate: 1, isLive: true };
  }

  const live = cur && snapshot?.ratesToBrl ? Number(snapshot.ratesToBrl[cur]) : NaN;
  if (Number.isFinite(live) && live > 0) {
    return { rate: round6(live), isLive: true };
  }

  const fb = fallbackRate !== null && fallbackRate !== undefined ? Number(fallbackRate) : NaN;
  if (Number.isFinite(fb) && fb > 0) {
    return { rate: round6(fb), isLive: false };
  }

  return { rate: null, isLive: false };
}
