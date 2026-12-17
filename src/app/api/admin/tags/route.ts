import { NextResponse } from 'next/server';
import { checkAdmin } from '@/lib/checkAdmin';
import prisma from '@/lib/prisma';
import { requireStepUp2FA } from '@/lib/security/twoFactor';
import { OFFICIAL_OPENAI_ADS_PIXEL_ID } from '@/lib/tracking/config';
import { OPENAI_ADS_DB_KEYS, invalidateOpenAiAdsConfigCache } from '@/lib/tracking/openaiAds';

// Chaves usadas para armazenar as configs no ContentBlock
const TAG_KEYS = {
   googleAnalyticsId: 'google_analytics_id',
   gtmId: 'google_tag_manager_id',
   customHeadScripts: 'custom_head_scripts',
   customBodyScripts: 'custom_body_scripts',
   openaiAdsPixelId: OPENAI_ADS_DB_KEYS.pixelId,
   openaiAdsApiKey: OPENAI_ADS_DB_KEYS.apiKey,
   openaiAdsValidateOnly: OPENAI_ADS_DB_KEYS.validateOnly,
};

function maskSecret(val: string | null | undefined): string {
   const s = String(val || '').trim();
   if (!s) return '';
   if (s.length <= 6) return '••••••';
   return '••••••••••••' + s.slice(-4);
}

// GET — Retorna todas as tags cadastradas
export async function GET() {
   if (!(await checkAdmin())) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
   }

   try {
      const keys = Object.values(TAG_KEYS);
      const configs = await prisma.contentBlock.findMany({
         where: { key: { in: keys } }
      });

      const result: Record<string, any> = {};
      for (const key of keys) {
         const found = configs.find(c => c.key === key);
         const rawVal = found?.value_ptBR || '';
         if (key === TAG_KEYS.openaiAdsApiKey) {
            result[key] = maskSecret(rawVal);
         } else if (key === TAG_KEYS.openaiAdsPixelId) {
            result[key] = rawVal || OFFICIAL_OPENAI_ADS_PIXEL_ID;
         } else if (key === TAG_KEYS.openaiAdsValidateOnly) {
            result[key] = rawVal === 'true' ? 'true' : 'false';
         } else {
            result[key] = rawVal;
         }
      }
      result.openai_ads_env_configured = Boolean((process.env.OPENAI_ADS_API_KEY || '').trim());

      return NextResponse.json(result);
   } catch (error: any) {
      console.error('Tags API error:', error);
      return NextResponse.json({ error: 'Erro ao carregar tags' }, { status: 500 });
   }
}

const GA_ID_RE = /^G-[A-Z0-9]{6,16}$/;
const GTM_ID_RE = /^GTM-[A-Z0-9]{5,12}$/;
const OPENAI_PID_RE = /^[A-Za-z0-9_-]{6,64}$/;

// POST — Salva/atualiza as tags (com validação estrita anti-injeção de scripts + Step-Up 2FA)
export async function POST(request: Request) {
   const stepUpErr = await requireStepUp2FA(request, 'TAGS_WRITE', 'Alteração de Tags GA4/GTM/OpenAI');
   if (stepUpErr) return stepUpErr;

   try {
      const body = await request.json();

      const rawGa = String(body.google_analytics_id ?? body.googleAnalyticsId ?? '').trim();
      const rawGtm = String(body.google_tag_manager_id ?? body.gtmId ?? '').trim();
      const rawOpenAiPid = String(body.openai_ads_pixel_id ?? OFFICIAL_OPENAI_ADS_PIXEL_ID).trim();
      const rawOpenAiValidateOnly = String(body.openai_ads_validate_only ?? 'false').trim().toLowerCase() === 'true' ? 'true' : 'false';
      let nextOpenAiApiKey = String(body.openai_ads_api_key ?? '').trim();

      if (rawGa && !GA_ID_RE.test(rawGa)) {
         return NextResponse.json({ error: 'Google Analytics ID inválido (formato esperado: G-XXXXXXXXXX).' }, { status: 400 });
      }
      if (rawGtm && !GTM_ID_RE.test(rawGtm)) {
         return NextResponse.json({ error: 'Google Tag Manager ID inválido (formato esperado: GTM-XXXXXXX).' }, { status: 400 });
      }
      if (rawOpenAiPid && !OPENAI_PID_RE.test(rawOpenAiPid)) {
         return NextResponse.json({ error: 'OpenAI Ads Pixel ID inválido.' }, { status: 400 });
      }

      if (nextOpenAiApiKey.includes('••••')) {
         const existingKey = await prisma.contentBlock.findUnique({ where: { key: TAG_KEYS.openaiAdsApiKey } });
         nextOpenAiApiKey = existingKey?.value_ptBR || '';
      }

      const safeValues: Record<string, string> = {
         google_analytics_id: rawGa,
         google_tag_manager_id: rawGtm,
         custom_head_scripts: '',
         custom_body_scripts: '',
         [TAG_KEYS.openaiAdsPixelId]: rawOpenAiPid || OFFICIAL_OPENAI_ADS_PIXEL_ID,
         [TAG_KEYS.openaiAdsApiKey]: nextOpenAiApiKey,
         [TAG_KEYS.openaiAdsValidateOnly]: rawOpenAiValidateOnly,
      };

      const updates = Object.values(TAG_KEYS).map((dbKey) =>
         prisma.contentBlock.upsert({
            where: { key: dbKey },
            update: { value_ptBR: safeValues[dbKey] ?? '' },
            create: { key: dbKey, value_ptBR: safeValues[dbKey] ?? '' },
         })
      );

      await Promise.all(updates);
      invalidateOpenAiAdsConfigCache();

      return NextResponse.json({ success: true });
   } catch (error: any) {
      console.error('Tags API error:', error);
      return NextResponse.json({ error: 'Erro ao salvar tags' }, { status: 500 });
   }
}
