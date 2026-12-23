import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { requireStepUp2FA } from '@/lib/security/twoFactor';
import { invalidateAllComissoesCaches } from '@/lib/commissions/commissionsCache';
import {
  ALL_MARGIN_CONTENT_BLOCK_KEYS,
  buildMarginApiPayload,
  getMarginStorageKeys,
} from '@/lib/europcar/etoMarginConfig';

export const dynamic = 'force-dynamic';
const NO_STORE = { 'Cache-Control': 'no-store, max-age=0' };

async function loadMarginBlockMap(): Promise<Map<string, string | null>> {
  const blocks = await prisma.contentBlock.findMany({
    where: { key: { in: ALL_MARGIN_CONTENT_BLOCK_KEYS } },
  });
  return new Map(blocks.map((b) => [b.key, b.value_ptBR]));
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const requestedCountry = (searchParams.get('country') || '').trim();
    const blockMap = await loadMarginBlockMap();
    return NextResponse.json(buildMarginApiPayload(blockMap, requestedCountry), { headers: NO_STORE });
  } catch (error: any) {
    console.error('[margin] DB error, margem indisponível:', error.message);
    return NextResponse.json({ error: 'Margem indisponível' }, { status: 503, headers: NO_STORE });
  }
}

// POST — admin only + Step-Up 2FA
export async function POST(request: Request) {
  const stepUpErr = await requireStepUp2FA(request, 'COMMERCIAL_WRITE', 'Alteração de margem ETO');
  if (stepUpErr) return stepUpErr;

  try {
    const { country, percent, zeroExcessPercent, reset } = await request.json();
    const resolvedKeys = getMarginStorageKeys(country || 'GLOBAL');
    if (!resolvedKeys) {
      return NextResponse.json({ error: 'Escopo/país inválido para margem ETO.' }, { status: 400 });
    }

    const { scope, marginKey, zeroMarginKey } = resolvedKeys;

    if (reset === true) {
      if (scope === 'GLOBAL') {
        return NextResponse.json(
          { error: 'O padrão Mundo (Franquias) não pode ser removido.' },
          { status: 400 }
        );
      }
      await prisma.contentBlock.deleteMany({
        where: { key: { in: [marginKey, zeroMarginKey] } },
      });
      invalidateAllComissoesCaches();
      const updatedMap = await loadMarginBlockMap();
      return NextResponse.json({
        success: true,
        country: scope,
        reset: true,
        snapshot: buildMarginApiPayload(updatedMap, scope),
      });
    }

    let savedPercent: number | undefined;
    if (percent !== undefined) {
      savedPercent = Math.max(0, parseFloat(percent) || 0);
      await prisma.contentBlock.upsert({
        where: { key: marginKey },
        update: { value_ptBR: String(savedPercent) },
        create: { key: marginKey, value_ptBR: String(savedPercent) },
      });
    }

    let savedZeroPercent: number | undefined;
    if (zeroExcessPercent !== undefined) {
      savedZeroPercent = Math.max(0, parseFloat(zeroExcessPercent) || 0);
      await prisma.contentBlock.upsert({
        where: { key: zeroMarginKey },
        update: { value_ptBR: String(savedZeroPercent) },
        create: { key: zeroMarginKey, value_ptBR: String(savedZeroPercent) },
      });
    }

    invalidateAllComissoesCaches();
    const updatedMap = await loadMarginBlockMap();

    return NextResponse.json({
      success: true,
      country: scope,
      percent: savedPercent,
      zeroExcessPercent: savedZeroPercent,
      snapshot: buildMarginApiPayload(updatedMap, scope),
    });
  } catch (error: any) {
    console.error('[margin] Error:', error);
    return NextResponse.json({ error: 'Erro ao salvar margem' }, { status: 500 });
  }
}
