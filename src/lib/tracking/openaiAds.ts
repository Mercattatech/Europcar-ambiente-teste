import {
  OFFICIAL_OPENAI_ADS_PIXEL_ID,
  OPENAI_ADS_EVENTS_ENDPOINT,
  getTrackingConfig,
  type TrackingRuntimeConfig,
} from './config';

export const OPENAI_ADS_DB_KEYS = {
  pixelId: 'openai_ads_pixel_id',
  apiKey: 'openai_ads_api_key',
  validateOnly: 'openai_ads_validate_only',
} as const;

export interface OpenAiAdsConfig {
  enabled: boolean;
  pixelId: string;
  apiKey: string;
  validateOnly: boolean;
  httpTimeoutMs: number;
}

export interface OpenAiAdsContentItem {
  id: string;
  quantity: number;
  item_price?: number;
}

export interface OpenAiAdsEventData {
  type: 'contents';
  amount?: number;
  currency?: string;
  contents?: OpenAiAdsContentItem[];
}

export interface OpenAiAdsOrderCreatedPayload {
  validate_only: boolean;
  events: Array<{
    id: string;
    type: 'order_created';
    timestamp_ms: number;
    source_url: string;
    action_source: 'web';
    oppref?: string;
    data: OpenAiAdsEventData;
  }>;
}

export interface BuildOpenAiAdsPayloadParams {
  eventId: string;
  timestampMs?: number;
  sourceUrl?: string;
  oppref?: string | null;
  /** Valor inteiro na unidade menor da moeda (ex.: 74672 para R$ 746,72) */
  amountMinor?: number | null;
  /** Código ISO 4217 da moeda (ex.: 'BRL', 'EUR') */
  currency?: string | null;
  /** Código não pessoal do item/categoria (ex.: ACRISS 'EDMR') */
  itemId?: string | null;
  validateOnly?: boolean;
}

/**
 * Monta payload oficial da OpenAI / ChatGPT Ads Conversions API (`order_created`)
 * reutilizando exatamente o `eventId` (`reserva_<reservation_id>`) e zero PII.
 */
export function buildOpenAiAdsOrderCreatedPayload(
  params: BuildOpenAiAdsPayloadParams
): OpenAiAdsOrderCreatedPayload {
  const cleanCurrency = String(params.currency || '').trim().toUpperCase();
  const hasValidCurrency = /^[A-Z]{3}$/.test(cleanCurrency);
  const hasValidAmount =
    typeof params.amountMinor === 'number' &&
    Number.isSafeInteger(params.amountMinor) &&
    params.amountMinor > 0;

  const data: OpenAiAdsEventData = {
    type: 'contents',
  };

  if (hasValidAmount && hasValidCurrency) {
    data.amount = params.amountMinor!;
    data.currency = cleanCurrency;
    const cleanItemId = String(params.itemId || '').trim();
    if (cleanItemId && !cleanItemId.includes('@')) {
      data.contents = [
        {
          id: cleanItemId.slice(0, 80),
          quantity: 1,
          item_price: params.amountMinor!,
        },
      ];
    }
  }

  const cleanOppref = String(params.oppref || '').trim();
  const cleanSourceUrl = String(params.sourceUrl || '').trim() || 'https://www.europcar.com.br/obrigado';

  const eventItem: OpenAiAdsOrderCreatedPayload['events'][number] = {
    id: String(params.eventId || '').trim(),
    type: 'order_created',
    timestamp_ms:
      typeof params.timestampMs === 'number' && Number.isFinite(params.timestampMs)
        ? Math.floor(params.timestampMs)
        : Date.now(),
    source_url: cleanSourceUrl,
    action_source: 'web',
    data,
  };

  if (cleanOppref) {
    eventItem.oppref = cleanOppref.slice(0, 180);
  }

  return {
    validate_only: Boolean(params.validateOnly),
    events: [eventItem],
  };
}

export interface SendOpenAiAdsResult {
  ok: boolean;
  httpStatus?: number;
  responseBody?: string;
  error?: string;
  skipped?: boolean;
}

export async function sendOpenAiAdsOrderCreatedEvent(
  payload: OpenAiAdsOrderCreatedPayload,
  opts: { config: OpenAiAdsConfig; fetchImpl?: typeof fetch }
): Promise<SendOpenAiAdsResult> {
  const cfg = opts.config;
  const pixelId = String(cfg.pixelId || '').trim();
  const apiKey = String(cfg.apiKey || '').trim();

  if (!pixelId || !apiKey) {
    return { ok: false, skipped: true, error: 'MISSING_OPENAI_ADS_PIXEL_OR_API_KEY' };
  }

  const fetchImpl = opts.fetchImpl || fetch;
  const url = `${OPENAI_ADS_EVENTS_ENDPOINT}?pid=${encodeURIComponent(pixelId)}`;

  const ctrl = new AbortController();
  const timeoutId = setTimeout(() => ctrl.abort(), cfg.httpTimeoutMs || 5000);

  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    });

    const text = await res.text().catch(() => '');
    if (!res.ok) {
      return {
        ok: false,
        httpStatus: res.status,
        responseBody: text.slice(0, 500),
        error: `OPENAI_ADS_HTTP_${res.status}: ${text.slice(0, 300)}`,
      };
    }

    return {
      ok: true,
      httpStatus: res.status,
      responseBody: text.slice(0, 500),
    };
  } catch (err: any) {
    return {
      ok: false,
      error: String(err?.message || 'OPENAI_ADS_FETCH_ERROR').slice(0, 300),
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

const DB_CACHE_TTL_MS = 60_000;
let cachedDbConfig: { data: { pixelId: string; apiKey: string; validateOnly: boolean }; expiresAt: number } | null =
  null;

export function invalidateOpenAiAdsConfigCache(): void {
  cachedDbConfig = null;
}

export async function loadRuntimeOpenAiAdsConfig(
  baseConfig?: TrackingRuntimeConfig,
  skipDbLookup: boolean = false
): Promise<OpenAiAdsConfig> {
  const cfg = baseConfig || getTrackingConfig();
  let pixelId = String(cfg.openaiAdsPixelId || OFFICIAL_OPENAI_ADS_PIXEL_ID).trim() || OFFICIAL_OPENAI_ADS_PIXEL_ID;
  let apiKey = String(cfg.openaiAdsApiKey || '').trim();
  let validateOnly = Boolean(cfg.openaiAdsValidateOnly);

  if (!skipDbLookup && !apiKey) {
    const now = Date.now();
    if (!cachedDbConfig || now >= cachedDbConfig.expiresAt) {
      try {
        const { default: prisma } = await import('@/lib/prisma');
        const rows = await prisma.contentBlock
          .findMany({
            where: {
              key: {
                in: [
                  OPENAI_ADS_DB_KEYS.pixelId,
                  OPENAI_ADS_DB_KEYS.apiKey,
                  OPENAI_ADS_DB_KEYS.validateOnly,
                ],
              },
            },
          })
          .catch(() => []);

        const byKey = new Map(rows.map((r) => [r.key, String(r.value_ptBR || '').trim()]));
        cachedDbConfig = {
          data: {
            pixelId: byKey.get(OPENAI_ADS_DB_KEYS.pixelId) || OFFICIAL_OPENAI_ADS_PIXEL_ID,
            apiKey: byKey.get(OPENAI_ADS_DB_KEYS.apiKey) || '',
            validateOnly: byKey.get(OPENAI_ADS_DB_KEYS.validateOnly)?.toLowerCase() === 'true',
          },
          expiresAt: now + DB_CACHE_TTL_MS,
        };
      } catch {
        cachedDbConfig = {
          data: { pixelId, apiKey: '', validateOnly },
          expiresAt: now + DB_CACHE_TTL_MS,
        };
      }
    }

    if (cachedDbConfig?.data) {
      if (cachedDbConfig.data.pixelId) pixelId = cachedDbConfig.data.pixelId;
      if (cachedDbConfig.data.apiKey) apiKey = cachedDbConfig.data.apiKey;
      if (process.env.OPENAI_ADS_VALIDATE_ONLY === undefined) {
        validateOnly = cachedDbConfig.data.validateOnly;
      }
    }
  }

  const enabled =
    cfg.openaiAdsEnabled !== undefined
      ? Boolean(cfg.openaiAdsEnabled) || (!skipDbLookup && apiKey.length > 0 && process.env.OPENAI_ADS_ENABLED !== 'false')
      : apiKey.length > 0;

  return {
    enabled: enabled && apiKey.length > 0 && pixelId.length > 0,
    pixelId,
    apiKey,
    validateOnly,
    httpTimeoutMs: cfg.httpTimeoutMs || 5000,
  };
}
