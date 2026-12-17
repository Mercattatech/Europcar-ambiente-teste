import { NextResponse } from 'next/server';
import { checkAdmin } from '@/lib/checkAdmin';
import { OFFICIAL_OPENAI_ADS_PIXEL_ID } from '@/lib/tracking/config';
import {
  buildOpenAiAdsOrderCreatedPayload,
  loadRuntimeOpenAiAdsConfig,
  sendOpenAiAdsOrderCreatedEvent,
} from '@/lib/tracking/openaiAds';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  if (!(await checkAdmin())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const body = await request.json().catch(() => ({}));
    const savedCfg = await loadRuntimeOpenAiAdsConfig(undefined, false);

    const pixelId =
      String(body?.pixelId || savedCfg.pixelId || OFFICIAL_OPENAI_ADS_PIXEL_ID).trim() ||
      OFFICIAL_OPENAI_ADS_PIXEL_ID;
    const rawKey = String(body?.apiKey || '').trim();
    const apiKey = rawKey && !rawKey.includes('••••') ? rawKey : savedCfg.apiKey;

    if (!apiKey) {
      return NextResponse.json(
        {
          ok: false,
          pixelId,
          validateOnly: true,
          error: 'Informe a API Key do ChatGPT Ads (ou configure OPENAI_ADS_API_KEY no servidor).',
        },
        { status: 400 }
      );
    }

    const payload = buildOpenAiAdsOrderCreatedPayload({
      eventId: `reserva_test_${Date.now()}`,
      sourceUrl: 'https://www.europcar.com.br/obrigado',
      amountMinor: 74672,
      currency: 'BRL',
      itemId: 'EDMR',
      validateOnly: true,
    });

    const result = await sendOpenAiAdsOrderCreatedEvent(payload, {
      config: {
        enabled: true,
        pixelId,
        apiKey,
        validateOnly: true,
        httpTimeoutMs: 5000,
      },
    });

    return NextResponse.json({
      ok: result.ok,
      httpStatus: result.httpStatus ?? null,
      pixelId,
      validateOnly: true,
      payloadPreview: payload,
      responseBody: result.responseBody || null,
      error: result.error || null,
    });
  } catch (err: any) {
    console.error('[test-openai-ads POST Error]', err?.message);
    return NextResponse.json(
      { ok: false, error: 'Erro interno ao testar OpenAI Ads Conversions API' },
      { status: 500 }
    );
  }
}
