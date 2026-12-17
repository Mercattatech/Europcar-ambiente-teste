import { NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import prisma from '@/lib/prisma';
import { checkAdmin } from '@/lib/checkAdmin';
import { readBooking } from '@/lib/europcar/xrsClient';
import { ensureXrsNetColumns } from '@/lib/commissions/ensureXrsNetColumns';
import {
  getCachedBackfillCounts,
  invalidateAllComissoesCaches,
  setCachedBackfillCounts,
} from '@/lib/commissions/commissionsCache';
import {
  extractXrsNetFromReservationNode,
  extractXrsNetFromXml,
  reconstructBreakdownFromPaymentSplit,
  toPrismaXrsNetData,
  type ExtractedXrsNetResult,
} from '@/lib/commissions/xrsNetExtractor';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

const MAX_BATCH_MS = 14_000;

function scoreBreakdown(r: ExtractedXrsNetResult | null | undefined): number {
  if (!r) return 0;
  return (
    (r.breakdown.chargeLines.length > 0 ? 4 : 0) +
    (r.breakdown.payers.length > 0 ? 2 : 0) +
    (r.hasValidNet ? 1 : 0)
  );
}

function parseCustomerDataSafe(cd: any): any {
  if (!cd) return {};
  if (typeof cd === 'string') {
    try {
      return JSON.parse(cd);
    } catch {
      return {};
    }
  }
  return cd;
}

export async function GET(request: Request) {
  if (!(await checkAdmin())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    await ensureXrsNetColumns();

    const { searchParams } = new URL(request.url);
    const fresh = searchParams.get('fresh') === '1';
    if (!fresh) {
      const cached = getCachedBackfillCounts<{
        total: number;
        withNet: number;
        pending: number;
        netUnavailable: number;
        checkedOutCount: number;
        incomplete: number;
      }>();
      if (cached) {
        return NextResponse.json(cached);
      }
    }

    // 1 única query SQL agregada (5x mais rápida que múltiplos count() separados)
    const [row] = await prisma.$queryRaw<
      Array<{
        total: number;
        withNet: number;
        pending: number;
        netUnavailable: number;
        checkedOutCount: number;
        incomplete: number;
      }>
    >`
      SELECT
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE "net_amount" IS NOT NULL)::int AS "withNet",
        COUNT(*) FILTER (WHERE "xrs_quote_breakdown" IS NULL)::int AS pending,
        COUNT(*) FILTER (WHERE "net_amount" IS NULL AND "xrs_quote_breakdown" IS NOT NULL)::int AS "netUnavailable",
        COUNT(*) FILTER (WHERE "operationalStatus" = 'CO')::int AS "checkedOutCount",
        COUNT(*) FILTER (
          WHERE "xrs_quote_breakdown" IS NOT NULL
            AND COALESCE("xrs_quote_breakdown"->>'source', '') <> 'NOT_FOUND'
            AND (
              jsonb_array_length(CASE WHEN jsonb_typeof("xrs_quote_breakdown"->'chargeLines') = 'array' THEN "xrs_quote_breakdown"->'chargeLines' ELSE '[]'::jsonb END) = 0
              OR jsonb_array_length(CASE WHEN jsonb_typeof("xrs_quote_breakdown"->'payers') = 'array' THEN "xrs_quote_breakdown"->'payers' ELSE '[]'::jsonb END) = 0
            )
        )::int AS incomplete
      FROM "LocalReservation"
      WHERE "resNumber" IS NOT NULL
    `;

    const payload = {
      total: Number(row?.total || 0),
      withNet: Number(row?.withNet || 0),
      pending: Number(row?.pending || 0),
      netUnavailable: Number(row?.netUnavailable || 0),
      checkedOutCount: Number(row?.checkedOutCount || 0),
      incomplete: Number(row?.incomplete || 0),
    };
    setCachedBackfillCounts(payload);

    return NextResponse.json(payload);
  } catch (error: any) {
    console.error('[comissoes-xrs/backfill GET] Erro:', error);
    return NextResponse.json({ error: 'Erro ao contar pendências de backfill XRS' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  if (!(await checkAdmin())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const startedAt = Date.now();

  try {
    await ensureXrsNetColumns();

    const body = await request.json().catch(() => ({}));
    const rawMode = String(body?.mode || 'pending');
    const mode: 'pending' | 'missing_xrs' | 'incomplete' | 'all' =
      rawMode === 'all'
        ? 'all'
        : rawMode === 'missing_xrs'
          ? 'missing_xrs'
          : rawMode === 'incomplete'
            ? 'incomplete'
            : 'pending';
    const targetResNumber = typeof body?.resNumber === 'string' && body.resNumber.trim() ? body.resNumber.trim() : null;

    const defaultFallback = mode === 'missing_xrs';
    const useXrsFallback = body?.useXrsFallback !== undefined ? !!body.useXrsFallback : defaultFallback;
    const defaultBatchSize = mode === 'missing_xrs' ? 4 : 10;
    const batchSize = Math.min(25, Math.max(1, Number(body?.batchSize) || defaultBatchSize));
    const offset = Math.max(0, Number(body?.offset) || 0);

    let totalMatching = 0;
    let batch: Array<{
      id: string;
      resNumber: string | null;
      status: string;
      operationalStatus: string | null;
      netAmount: any;
      customerData: any;
      xrsQuoteBreakdown: any;
    }> = [];

    if (targetResNumber) {
      batch = await prisma.localReservation.findMany({
        where: { resNumber: targetResNumber },
        orderBy: { createdAt: 'desc' },
        take: 1,
        select: {
          id: true,
          resNumber: true,
          status: true,
          operationalStatus: true,
          netAmount: true,
          customerData: true,
          xrsQuoteBreakdown: true,
        },
      });
      totalMatching = batch.length;
    } else if (mode === 'incomplete') {
      const [cntRow] = await prisma.$queryRaw<Array<{ cnt: number }>>`
        SELECT COUNT(*)::int AS cnt
        FROM "LocalReservation"
        WHERE "resNumber" IS NOT NULL
          AND "xrs_quote_breakdown" IS NOT NULL
          AND COALESCE("xrs_quote_breakdown"->>'source', '') <> 'NOT_FOUND'
          AND (
            jsonb_array_length(CASE WHEN jsonb_typeof("xrs_quote_breakdown"->'chargeLines') = 'array' THEN "xrs_quote_breakdown"->'chargeLines' ELSE '[]'::jsonb END) = 0
            OR jsonb_array_length(CASE WHEN jsonb_typeof("xrs_quote_breakdown"->'payers') = 'array' THEN "xrs_quote_breakdown"->'payers' ELSE '[]'::jsonb END) = 0
          )
      `;
      totalMatching = Number(cntRow?.cnt || 0);
      const idRows = await prisma.$queryRaw<Array<{ id: string }>>`
        SELECT id
        FROM "LocalReservation"
        WHERE "resNumber" IS NOT NULL
          AND "xrs_quote_breakdown" IS NOT NULL
          AND COALESCE("xrs_quote_breakdown"->>'source', '') <> 'NOT_FOUND'
          AND (
            jsonb_array_length(CASE WHEN jsonb_typeof("xrs_quote_breakdown"->'chargeLines') = 'array' THEN "xrs_quote_breakdown"->'chargeLines' ELSE '[]'::jsonb END) = 0
            OR jsonb_array_length(CASE WHEN jsonb_typeof("xrs_quote_breakdown"->'payers') = 'array' THEN "xrs_quote_breakdown"->'payers' ELSE '[]'::jsonb END) = 0
          )
        ORDER BY "createdAt" DESC
        LIMIT ${batchSize}
        OFFSET ${offset}
      `;
      const ids = idRows.map((r) => r.id);
      if (ids.length > 0) {
        const fetched = await prisma.localReservation.findMany({
          where: { id: { in: ids } },
          select: {
            id: true,
            resNumber: true,
            status: true,
            operationalStatus: true,
            netAmount: true,
            customerData: true,
            xrsQuoteBreakdown: true,
          },
        });
        const byId = new Map(fetched.map((f) => [f.id, f]));
        batch = ids.map((id) => byId.get(id)!).filter(Boolean);
      }
    } else {
      const whereClause: Prisma.LocalReservationWhereInput =
        mode === 'pending'
          ? { resNumber: { not: null }, xrsQuoteBreakdown: { equals: Prisma.DbNull } }
          : mode === 'missing_xrs'
            ? { resNumber: { not: null }, netAmount: null }
            : { resNumber: { not: null } };

      totalMatching = await prisma.localReservation.count({ where: whereClause });
      const useOffset = mode !== 'pending';
      batch = await prisma.localReservation.findMany({
        where: whereClause,
        orderBy: { createdAt: 'desc' },
        skip: useOffset ? offset : 0,
        take: batchSize,
        select: {
          id: true,
          resNumber: true,
          status: true,
          operationalStatus: true,
          netAmount: true,
          customerData: true,
          xrsQuoteBreakdown: true,
        },
      });
    }

    const batchResNumbers = Array.from(
      new Set(batch.map((r) => String(r.resNumber || '').trim()).filter(Boolean))
    );

    // Busca mutações (bookReservation/modifyReservation) separadamente primeiro para nunca ser expulso por centenas de search.searchbyid
    const logsByRes = new Map<string, Array<{ action: string; xmlResponse: string }>>();
    if (batchResNumbers.length > 0 && mode !== 'missing_xrs') {
      const bookLogs = await prisma.logXRS.findMany({
        where: {
          action: { in: ['bookReservation', 'modifyReservation'] },
          hasError: false,
          OR: batchResNumbers.map((rn) => ({ xmlResponse: { contains: rn } })),
        },
        orderBy: { createdAt: 'desc' },
        take: batchResNumbers.length * 5,
        select: { action: true, xmlResponse: true },
      });

      const foundBookRes = new Set<string>();
      for (const rn of batchResNumbers) {
        const matchedBooks = bookLogs.filter((l) => l.xmlResponse && l.xmlResponse.includes(rn));
        if (matchedBooks.length > 0) {
          foundBookRes.add(rn);
          logsByRes.set(rn, matchedBooks);
        }
      }

      const remainingResNumbers = batchResNumbers.filter((rn) => !foundBookRes.has(rn));
      if (remainingResNumbers.length > 0) {
        const searchLogs = await prisma.logXRS.findMany({
          where: {
            action: 'search.searchbyid',
            hasError: false,
            OR: remainingResNumbers.map((rn) => ({ xmlResponse: { contains: rn } })),
          },
          orderBy: { createdAt: 'desc' },
          take: remainingResNumbers.length * 3,
          select: { action: true, xmlResponse: true },
        });

        for (const rn of remainingResNumbers) {
          const matched = searchLogs.filter((l) => l.xmlResponse && l.xmlResponse.includes(rn));
          logsByRes.set(rn, matched);
        }
      }
    }

    let processedCount = 0;
    let filledFromLog = 0;
    let filledFromXrs = 0;
    let repairedIncomplete = 0;
    let markedUnavailable = 0;
    let checkoutSynced = 0;
    let timedOut = false;

    const results: Array<{
      resNumber: string;
      status: 'LOG_XRS' | 'XRS_SEARCHBYID' | 'NET_INDISPONIVEL' | 'ERRO';
      detail: string;
      operationalStatus?: string;
    }> = [];

    for (const row of batch) {
      if (processedCount > 0 && Date.now() - startedAt >= MAX_BATCH_MS) {
        timedOut = true;
        break;
      }

      const resNumber = String(row.resNumber || '').trim();
      if (!resNumber) {
        processedCount += 1;
        continue;
      }

      let extracted: ExtractedXrsNetResult | null = null;
      let syncedOpStatus: string | null = null;
      let sourceUsed: 'LOG_XRS' | 'XRS_SEARCHBYID' | null = null;

      try {
        // 1. Preferencial: buscar no cache em memória do lote do LogXRS, escolhendo o candidato com score mais completo
        const sortedLogs = logsByRes.get(resNumber) || [];
        let bestLog: ExtractedXrsNetResult | null = null;
        let bestLogScore = 0;

        for (const log of sortedLogs) {
          const parsed = await extractXrsNetFromXml(log.xmlResponse, resNumber, 'LOG_XRS');
          if (!parsed) continue;
          const sc = scoreBreakdown(parsed);
          if (!bestLog || sc > bestLogScore) {
            bestLog = parsed;
            bestLogScore = sc;
          }
          if (sc >= 7) {
            break;
          }
        }

        if (bestLog && (bestLogScore >= 6 || !useXrsFallback)) {
          extracted = bestLog;
          sourceUsed = 'LOG_XRS';
        }

        // 2. Fallback: consultar search.searchbyid no XRS quando não achou completo no LogXRS (respeitando budget de tempo)
        if ((!extracted || bestLogScore < 6) && useXrsFallback && Date.now() - startedAt < MAX_BATCH_MS) {
          const xrs = await readBooking(resNumber);
          if (xrs.found) {
            if (xrs.xrsStatusCode && xrs.xrsStatusCode !== row.operationalStatus) {
              syncedOpStatus = xrs.xrsStatusCode;
            }
            if (xrs.reservationNode) {
              const fromXrs = extractXrsNetFromReservationNode(xrs.reservationNode, 'XRS_SEARCHBYID');
              const xrsScore = scoreBreakdown(fromXrs);
              if (fromXrs && (!bestLog || xrsScore > bestLogScore || (xrsScore === bestLogScore && fromXrs.hasValidNet))) {
                extracted = fromXrs;
                sourceUsed = 'XRS_SEARCHBYID';
              }
            }
          }
        }

        if (!extracted && bestLog) {
          extracted = bestLog;
          sourceUsed = 'LOG_XRS';
        }

        // Preserva NET/quote existentes se o XML recuperado veio incompleto ou ausente em mode=incomplete
        const existingBd =
          row.xrsQuoteBreakdown && typeof row.xrsQuoteBreakdown === 'object' ? (row.xrsQuoteBreakdown as any) : null;
        if (!extracted && existingBd && existingBd.quoteRaw) {
          extracted = {
            hasValidNet: Boolean(existingBd.netAvailable),
            netAmount: row.netAmount !== null && row.netAmount !== undefined ? Number(row.netAmount) : null,
            netCurrency: existingBd.quoteRaw?.currency ?? null,
            markupAmount: null,
            exchangeRate: existingBd.quoteRaw?.exchangeRate ? Number(existingBd.quoteRaw.exchangeRate) : null,
            totalAmount: existingBd.quoteRaw?.totalRateEstimate ? Number(existingBd.quoteRaw.totalRateEstimate) : null,
            totalAmountBrl: existingBd.quoteRaw?.totalRateEstimateInBookingCurrency
              ? Number(existingBd.quoteRaw.totalRateEstimateInBookingCurrency)
              : null,
            netBrl: null,
            markupBrl: null,
            markupPercent: null,
            xrsStatusCode: existingBd.xrsStatusCode ?? null,
            breakdown: existingBd,
          };
          sourceUsed = existingBd.source || 'LOG_XRS';
        }

        if (extracted) {
          // 3. Se chargeLines ou payers ainda vieram vazios no XML, completar com customerData.paymentSplit
          const missingCharges = extracted.breakdown.chargeLines.length === 0;
          const missingPayers = extracted.breakdown.payers.length === 0;
          if (missingCharges || missingPayers) {
            const parsedCd = parseCustomerDataSafe(row.customerData);
            if (parsedCd?.paymentSplit) {
              const cid = String(parsedCd?.booking?.contractID || '').trim();
              const recovered = reconstructBreakdownFromPaymentSplit({
                paymentSplit: parsedCd.paymentSplit,
                contractID: cid || null,
                isZeroExcess: cid === '56935495',
                customerName: `${parsedCd?.nome || ''} ${parsedCd?.sobrenome || ''}`.trim() || null,
              });
              if (missingCharges && recovered.chargeLines.length > 0) {
                extracted.breakdown.chargeLines = recovered.chargeLines;
              }
              if (missingPayers && recovered.payers.length > 0) {
                extracted.breakdown.payers = recovered.payers;
                extracted.breakdown.onlineDueLocal = extracted.breakdown.onlineDueLocal ?? recovered.onlineDueLocal;
                extracted.breakdown.onlineDueBrl = extracted.breakdown.onlineDueBrl ?? recovered.onlineDueBrl;
                extracted.breakdown.counterDueLocal = extracted.breakdown.counterDueLocal ?? recovered.counterDueLocal;
                extracted.breakdown.counterDueBrl = extracted.breakdown.counterDueBrl ?? recovered.counterDueBrl;
              }
            }
          }

          const prismaNetData =
            mode === 'incomplete' && row.netAmount !== null && !extracted.hasValidNet
              ? { xrsQuoteBreakdown: extracted.breakdown as any }
              : toPrismaXrsNetData(extracted);

          const updateData: any = {
            ...prismaNetData,
            ...(syncedOpStatus ? { operationalStatus: syncedOpStatus } : {}),
          };
          await prisma.localReservation.update({
            where: { id: row.id },
            data: updateData,
          });
          if (syncedOpStatus) checkoutSynced += 1;
          if (extracted.breakdown.chargeLines.length > 0 && extracted.breakdown.payers.length > 0) {
            repairedIncomplete += 1;
          }

          if (extracted.hasValidNet) {
            if (sourceUsed === 'LOG_XRS') filledFromLog += 1;
            else filledFromXrs += 1;
            results.push({
              resNumber,
              status: sourceUsed || 'LOG_XRS',
              detail: `NET ${extracted.netCurrency || ''} ${extracted.netAmount?.toFixed(2)} | Markup ${extracted.markupPercent?.toFixed(2)}%`,
              ...(syncedOpStatus ? { operationalStatus: syncedOpStatus } : {}),
            });
          } else {
            markedUnavailable += 1;
            results.push({
              resNumber,
              status: 'NET_INDISPONIVEL',
              detail: 'XML sem xrsBasePrice — marcado como net indisponível',
              ...(syncedOpStatus ? { operationalStatus: syncedOpStatus } : {}),
            });
          }
        } else {
          await prisma.localReservation.update({
            where: { id: row.id },
            data: {
              ...(syncedOpStatus ? { operationalStatus: syncedOpStatus } : {}),
              xrsQuoteBreakdown: {
                version: 1,
                source: 'NOT_FOUND',
                capturedAt: new Date().toISOString(),
                netAvailable: false,
                reason: 'Sem XML em LogXRS nem cotação retornada pelo XRS',
                resNumber,
                xrsStatusCode: syncedOpStatus || row.operationalStatus || null,
                quoteRaw: {
                  xrsBasePrice: null,
                  basePrice: null,
                  totalRateEstimate: null,
                  totalRateEstimateInBookingCurrency: null,
                  totalRateEstimateInRentingCurrency: null,
                  currency: null,
                  bookingCurrencyOfTotalRateEstimate: null,
                  rentingCurrencyOfTotalRateEstimate: null,
                  exchangeRate: null,
                  isPrepaid: null,
                  isPriceSecret: null,
                  areTaxesIncluded: null,
                },
                chargeLines: [],
                payers: [],
                onlineDueLocal: null,
                onlineDueBrl: null,
                counterDueLocal: null,
                counterDueBrl: null,
                includedInsurances: [],
                mandatoryInsurances: [],
                optionalInsurances: [],
                equipments: [],
              } as any,
            },
          });
          if (syncedOpStatus) checkoutSynced += 1;
          markedUnavailable += 1;
          results.push({
            resNumber,
            status: 'NET_INDISPONIVEL',
            detail: 'Sem XML no LogXRS nem quote no XRS — marcado como net indisponível',
            ...(syncedOpStatus ? { operationalStatus: syncedOpStatus } : {}),
          });
        }
      } catch (err: any) {
        results.push({
          resNumber,
          status: 'ERRO',
          detail: err?.message || 'Erro ao processar reserva',
        });
      }

      processedCount += 1;
    }

    const filledTotal = filledFromLog + filledFromXrs;
    if (processedCount > 0) {
      invalidateAllComissoesCaches();
    }
    const nextOffset =
      mode === 'pending'
        ? 0
        : mode === 'missing_xrs'
          ? offset + Math.max(0, processedCount - filledTotal)
          : mode === 'incomplete'
            ? offset + Math.max(0, processedCount - repairedIncomplete)
            : offset + processedCount;
    const remaining =
      mode === 'pending'
        ? Math.max(0, totalMatching - processedCount)
        : mode === 'missing_xrs'
          ? Math.max(0, totalMatching - filledTotal - nextOffset)
          : mode === 'incomplete'
            ? Math.max(0, totalMatching - repairedIncomplete - nextOffset)
            : Math.max(0, totalMatching - nextOffset);

    return NextResponse.json({
      mode,
      processed: processedCount,
      filledFromLog,
      filledFromXrs,
      markedUnavailable,
      checkoutSynced,
      remaining,
      nextOffset,
      timedOut,
      elapsedMs: Date.now() - startedAt,
      results,
    });
  } catch (error: any) {
    console.error('[comissoes-xrs/backfill POST] Erro:', error);
    return NextResponse.json({ error: 'Erro ao executar backfill XRS NET' }, { status: 500 });
  }
}
