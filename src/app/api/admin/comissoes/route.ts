import { NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import prisma from '@/lib/prisma';
import { checkAdmin } from '@/lib/checkAdmin';
import { ensureXrsNetColumns } from '@/lib/commissions/ensureXrsNetColumns';
import { getCachedSimpleComissoesRows, setCachedSimpleComissoesRows } from '@/lib/commissions/commissionsCache';
import { getLiveExchangeRates, resolveLiveRateToBrl } from '@/lib/commissions/liveExchangeRates';
import { isEtoContract, resolvePricingSnapshot } from '@/lib/commissions/pricingSnapshot';
import {
  computeDisplayMetricsFromDb,
  computeEuropcarPoaCommissionFromChargeLines,
  convertLocalOrBrl,
  EUROPCAR_POA_COMMISSION_RATE,
  round2,
  type XrsQuoteBreakdown,
} from '@/lib/commissions/xrsNetExtractor';

export const dynamic = 'force-dynamic';

interface ProjectedSimpleRow {
  id: string;
  resNumber: string | null;
  merchantOrderId: string;
  amountInCents: number | null;
  status: string;
  operationalStatus: string | null;
  createdAt: Date;
  netAmount: any;
  netCurrency: string | null;
  markupAmount: any;
  exchangeRate: any;
  totalAmount: any;
  totalAmountBrl: any;
  paymentMethod: string | null;
  cieloPaymentId: string | null;
  nome: string | null;
  sobrenome: string | null;
  email: string | null;
  cpf: string | null;
  pickupStation: string | null;
  contractID: string | null;
  tariffType: string | null;
  couponCode: string | null;
  couponLabel: string | null;
  couponDiscountBrl: any;
  pricingSnapshot: any;
  pricingBackfillError: string | null;
  splitNetTotalBrl: any;
  splitOnlineNetBrl: any;
  splitCounterNetBrl: any;
  splitOnlineNetLocal: any;
  splitCounterNetLocal: any;
  splitMarkupPercent: any;
  carTotalRateBrl: any;
  carTotalRateLocal: any;
  carCurrency: string | null;
  carExchangeRate: any;
  onlineDueLocal: any;
  counterDueLocal: any;
  onlineDueBrl: any;
  counterDueBrl: any;
  quoteRaw: any;
  chargeLines: any;
}

function numOrNull(v: any): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function parseCustomerData(cd: any): any {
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

function classifyPayment(
  status: string,
  paymentMethod: string | null,
  hasCieloPaymentId: boolean
): 'PIX' | 'PIX_PENDING' | 'CREDIT_CARD' | 'BALCAO' {
  const pm = paymentMethod || (hasCieloPaymentId && status === 'PENDING_PIX' ? 'PIX' : null);
  if (pm === 'PIX' || status === 'PENDING_PIX') {
    if (status === 'CONFIRMED_PREPAID' || status === 'CONFIRMED' || status === 'ON_REQUEST') {
      return 'PIX';
    }
    if (status === 'PENDING_PIX') return 'PIX_PENDING';
    return 'PIX';
  }
  if (pm === 'CREDIT' || (status === 'CONFIRMED_PREPAID' && pm !== 'PIX')) return 'CREDIT_CARD';
  if (pm === 'BALCAO' || status === 'CONFIRMED_NON_PREPAID') return 'BALCAO';
  return status === 'CONFIRMED_PREPAID' ? 'CREDIT_CARD' : 'BALCAO';
}

function csvCell(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return '';
  const s = String(v).replace(/"/g, '""');
  return `"${s}"`;
}

async function fetchSimpleProjectedRows(startDate: string, endDate: string): Promise<ProjectedSimpleRow[]> {
  const hasDate = Boolean(startDate || endDate);
  const cacheKey = hasDate ? `simple:${startDate}|${endDate}` : 'simple:all';
  const cached = getCachedSimpleComissoesRows<ProjectedSimpleRow[]>(cacheKey);
  if (cached) return cached;

  const gteDate = startDate ? new Date(`${startDate}T00:00:00.000-03:00`) : null;
  const lteDate = endDate ? new Date(`${endDate}T23:59:59.999-03:00`) : null;

  const whereParts: Prisma.Sql[] = [Prisma.sql`status <> 'CANCELLED'`];
  if (gteDate && !isNaN(gteDate.getTime())) whereParts.push(Prisma.sql`"createdAt" >= ${gteDate}`);
  if (lteDate && !isNaN(lteDate.getTime())) whereParts.push(Prisma.sql`"createdAt" <= ${lteDate}`);
  const whereSql = Prisma.sql`WHERE ${Prisma.join(whereParts, ' AND ')}`;

  try {
    const rows = await prisma.$queryRaw<ProjectedSimpleRow[]>`
      WITH base AS (
        SELECT
          id,
          "resNumber",
          "merchantOrderId",
          "amountInCents",
          status,
          "operationalStatus",
          "createdAt",
          "net_amount" AS "netAmount",
          "net_currency" AS "netCurrency",
          "markup_amount" AS "markupAmount",
          "exchange_rate" AS "exchangeRate",
          "total_amount" AS "totalAmount",
          "total_amount_brl" AS "totalAmountBrl",
          "xrs_quote_breakdown" AS breakdown,
          CASE
            WHEN jsonb_typeof("customerData"::jsonb) = 'object' THEN "customerData"::jsonb
            WHEN jsonb_typeof("customerData"::jsonb) = 'string' AND left(("customerData"::jsonb #>> '{}'), 1) = '{'
              THEN ("customerData"::jsonb #>> '{}')::jsonb
            ELSE '{}'::jsonb
          END AS cd
        FROM "LocalReservation"
        ${whereSql}
      )
      SELECT
        id,
        "resNumber",
        "merchantOrderId",
        "amountInCents",
        status,
        "operationalStatus",
        "createdAt",
        "netAmount",
        "netCurrency",
        "markupAmount",
        "exchangeRate",
        "totalAmount",
        "totalAmountBrl",
        cd->>'paymentMethod' AS "paymentMethod",
        cd->>'cieloPaymentId' AS "cieloPaymentId",
        cd->>'nome' AS "nome",
        cd->>'sobrenome' AS "sobrenome",
        cd->>'email' AS "email",
        cd->>'cpf' AS "cpf",
        cd#>>'{booking,pickupStation}' AS "pickupStation",
        cd#>>'{booking,contractID}' AS "contractID",
        cd#>>'{booking,tariffType}' AS "tariffType",
        cd#>>'{couponData,code}' AS "couponCode",
        cd#>>'{couponData,discountLabel}' AS "couponLabel",
        COALESCE(
          NULLIF(cd#>>'{paymentSplit,coupon,discountBRL}', '')::double precision,
          NULLIF(cd#>>'{couponData,discountBRL}', '')::double precision
        ) AS "couponDiscountBrl",
        cd->'pricingSnapshot' AS "pricingSnapshot",
        cd#>>'{pricingBackfill,error}' AS "pricingBackfillError",
        COALESCE(
          NULLIF(cd#>>'{paymentSplit,totalRateEstimateBRL}', '')::double precision,
          NULLIF(cd#>>'{paymentSplit,netTotalBRL}', '')::double precision
        ) AS "splitNetTotalBrl",
        NULLIF(cd#>>'{paymentSplit,online,netSubtotalBRL}', '')::double precision AS "splitOnlineNetBrl",
        NULLIF(cd#>>'{paymentSplit,counter,netSubtotalBRL}', '')::double precision AS "splitCounterNetBrl",
        NULLIF(cd#>>'{paymentSplit,online,netSubtotalLocal}', '')::double precision AS "splitOnlineNetLocal",
        NULLIF(cd#>>'{paymentSplit,counter,netSubtotalLocal}', '')::double precision AS "splitCounterNetLocal",
        NULLIF(cd#>>'{paymentSplit,onlineMarkupPercent}', '')::double precision AS "splitMarkupPercent",
        NULLIF(cd#>>'{booking,car,totalRateEstimateInBookingCurrency}', '')::double precision AS "carTotalRateBrl",
        NULLIF(cd#>>'{booking,car,totalRateEstimate}', '')::double precision AS "carTotalRateLocal",
        cd#>>'{booking,car,currency}' AS "carCurrency",
        NULLIF(cd#>>'{booking,car,exchangeRate}', '')::double precision AS "carExchangeRate",
        NULLIF(breakdown->>'onlineDueLocal', '')::double precision AS "onlineDueLocal",
        NULLIF(breakdown->>'counterDueLocal', '')::double precision AS "counterDueLocal",
        NULLIF(breakdown->>'onlineDueBrl', '')::double precision AS "onlineDueBrl",
        NULLIF(breakdown->>'counterDueBrl', '')::double precision AS "counterDueBrl",
        breakdown->'quoteRaw' AS "quoteRaw",
        breakdown->'chargeLines' AS "chargeLines"
      FROM base
      ORDER BY "createdAt" DESC
    `;
    setCachedSimpleComissoesRows(cacheKey, rows);
    return rows;
  } catch (sqlErr) {
    console.warn('[comissoes GET] Fallback para findMany:', (sqlErr as any)?.message);
    const createdAtFilter: any = {};
    if (gteDate && !isNaN(gteDate.getTime())) createdAtFilter.gte = gteDate;
    if (lteDate && !isNaN(lteDate.getTime())) createdAtFilter.lte = lteDate;
    const rows = await prisma.localReservation.findMany({
      where: {
        status: { not: 'CANCELLED' },
        ...(Object.keys(createdAtFilter).length > 0 ? { createdAt: createdAtFilter } : {}),
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        resNumber: true,
        merchantOrderId: true,
        amountInCents: true,
        status: true,
        operationalStatus: true,
        createdAt: true,
        customerData: true,
        netAmount: true,
        netCurrency: true,
        markupAmount: true,
        exchangeRate: true,
        totalAmount: true,
        totalAmountBrl: true,
        xrsQuoteBreakdown: true,
      },
    });
    const mapped = rows.map((row) => {
      const parsed = parseCustomerData(row.customerData);
      const booking = parsed?.booking || {};
      const bd = (row.xrsQuoteBreakdown && typeof row.xrsQuoteBreakdown === 'object'
        ? row.xrsQuoteBreakdown
        : null) as XrsQuoteBreakdown | null;
      return {
        id: row.id,
        resNumber: row.resNumber,
        merchantOrderId: row.merchantOrderId,
        amountInCents: row.amountInCents,
        status: row.status,
        operationalStatus: row.operationalStatus,
        createdAt: row.createdAt,
        netAmount: row.netAmount,
        netCurrency: row.netCurrency,
        markupAmount: row.markupAmount,
        exchangeRate: row.exchangeRate,
        totalAmount: row.totalAmount,
        totalAmountBrl: row.totalAmountBrl,
        paymentMethod: parsed?.paymentMethod ? String(parsed.paymentMethod) : null,
        cieloPaymentId: parsed?.cieloPaymentId ? String(parsed.cieloPaymentId) : null,
        nome: parsed?.nome ? String(parsed.nome) : null,
        sobrenome: parsed?.sobrenome ? String(parsed.sobrenome) : null,
        email: parsed?.email ? String(parsed.email) : null,
        cpf: parsed?.cpf ? String(parsed.cpf) : null,
        pickupStation: booking?.pickupStation ? String(booking.pickupStation) : null,
        contractID: booking?.contractID ? String(booking.contractID) : null,
        tariffType: booking?.tariffType ? String(booking.tariffType) : null,
        couponCode: parsed?.couponData?.code ? String(parsed.couponData.code) : null,
        couponLabel: parsed?.couponData?.discountLabel ? String(parsed.couponData.discountLabel) : null,
        couponDiscountBrl: parsed?.paymentSplit?.coupon?.discountBRL ?? parsed?.couponData?.discountBRL ?? null,
        pricingSnapshot: parsed?.pricingSnapshot ?? null,
        pricingBackfillError: parsed?.pricingBackfill?.error ? String(parsed.pricingBackfill.error) : null,
        splitNetTotalBrl: parsed?.paymentSplit?.totalRateEstimateBRL ?? parsed?.paymentSplit?.netTotalBRL ?? null,
        splitOnlineNetBrl: parsed?.paymentSplit?.online?.netSubtotalBRL ?? null,
        splitCounterNetBrl: parsed?.paymentSplit?.counter?.netSubtotalBRL ?? null,
        splitOnlineNetLocal: parsed?.paymentSplit?.online?.netSubtotalLocal ?? null,
        splitCounterNetLocal: parsed?.paymentSplit?.counter?.netSubtotalLocal ?? null,
        splitMarkupPercent: parsed?.paymentSplit?.onlineMarkupPercent ?? null,
        carTotalRateBrl: booking?.car?.totalRateEstimateInBookingCurrency ?? null,
        carTotalRateLocal: booking?.car?.totalRateEstimate ?? null,
        carCurrency: booking?.car?.currency ?? null,
        carExchangeRate: booking?.car?.exchangeRate ?? null,
        onlineDueLocal: bd?.onlineDueLocal ?? null,
        counterDueLocal: bd?.counterDueLocal ?? null,
        onlineDueBrl: bd?.onlineDueBrl ?? null,
        counterDueBrl: bd?.counterDueBrl ?? null,
        quoteRaw: bd?.quoteRaw ?? null,
        chargeLines: bd?.chargeLines ?? null,
      };
    });
    setCachedSimpleComissoesRows(cacheKey, mapped);
    return mapped;
  }
}

function matchOpFilter(op: string, opFilter: string): boolean {
  if (!opFilter || opFilter === 'ALL') return true;
  if (opFilter === 'ACTIVE') return ['R', 'S', 'CF'].includes(op);
  if (opFilter === 'DONE') return ['CC', 'CP', 'CO', 'TD', 'NS'].includes(op);
  return op === opFilter;
}

function matchPaymentFilter(tipo: string, paymentFilter: string): boolean {
  if (!paymentFilter || paymentFilter === 'ALL') return true;
  if (paymentFilter === 'ONLINE') return tipo === 'CREDIT_CARD' || tipo === 'PIX';
  return tipo === paymentFilter;
}

export async function GET(request: Request) {
  if (!(await checkAdmin())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    await ensureXrsNetColumns();

    const { searchParams } = new URL(request.url);
    const startDate = (searchParams.get('startDate') || '').trim();
    const endDate = (searchParams.get('endDate') || '').trim();
    const paymentFilter = (searchParams.get('payment') || 'ALL').trim().toUpperCase();
    const opFilter = (searchParams.get('opStatus') || 'ALL').trim().toUpperCase();
    const searchQ = (searchParams.get('q') || '').trim().toLowerCase();
    const exportMode = (searchParams.get('export') || '').trim().toLowerCase();
    const refreshRates = searchParams.get('refreshRates') === '1';
    const page = Math.max(1, Number(searchParams.get('page')) || 1);
    const pageSize = Math.min(100, Math.max(10, Number(searchParams.get('pageSize')) || 25));

    const [config, projectedRows, couponUsages, liveRates] = await Promise.all([
      prisma.contentBlock.findUnique({ where: { key: 'COMMISSION_RATE' } }),
      fetchSimpleProjectedRows(startDate, endDate),
      prisma.couponUsage.findMany({
        where: { resNumber: { not: null }, status: { notIn: ['CANCELLED', 'REFUNDED'] } },
        select: { resNumber: true, discountAmount: true },
      }).catch(() => []),
      getLiveExchangeRates({ forceRefresh: refreshRates }),
    ]);

    const rate = config?.value_ptBR ? parseFloat(config.value_ptBR) || 0 : 0;
    const couponByRes = new Map<string, number>();
    for (const u of couponUsages) {
      if (u.resNumber) couponByRes.set(String(u.resNumber).trim(), Number(u.discountAmount || 0));
    }

    const mappedRows = projectedRows.map((row) => {
      const valor = row.amountInCents ? round2(row.amountInCents / 100) : 0;
      const tipo = classifyPayment(row.status, row.paymentMethod, !!row.cieloPaymentId);
      const opStatus = String(row.operationalStatus || 'R').trim().toUpperCase();

      const cid = String(row.contractID || '').trim();
      const tarifa = cid === '56935495' ? 'ETO_ZERO' : cid === '56935466' || row.tariffType === 'ETO' ? 'ETO' : cid ? 'POA' : null;
      const isPoa = tarifa !== 'ETO' && tarifa !== 'ETO_ZERO' && (tarifa === 'POA' || tipo === 'BALCAO');

      const snapCompat = resolvePricingSnapshot(
        {
          pricingSnapshot: row.pricingSnapshot,
          booking: {
            contractID: row.contractID,
            car: {
              totalRateEstimate: row.carTotalRateLocal,
              totalRateEstimateInBookingCurrency: row.carTotalRateBrl,
              currency: row.carCurrency,
            },
          },
        },
        row.amountInCents
      );

      const lightBreakdown = row.quoteRaw ? ({ quoteRaw: row.quoteRaw } as Partial<XrsQuoteBreakdown>) : null;
      const rawCurrency =
        row.netCurrency ||
        (row.quoteRaw && typeof row.quoteRaw === 'object' ? (row.quoteRaw as any).currency : null) ||
        snapCompat?.netCurrency ||
        row.carCurrency ||
        null;
      const netCurrency = rawCurrency ? String(rawCurrency).trim().toUpperCase() : null;

      const xmlExchangeRate =
        numOrNull(row.exchangeRate) ??
        numOrNull(row.quoteRaw && typeof row.quoteRaw === 'object' ? (row.quoteRaw as any).exchangeRate : null) ??
        numOrNull(row.carExchangeRate) ??
        (netCurrency === 'BRL' ? 1 : null);

      const liveRateInfo = resolveLiveRateToBrl(netCurrency, liveRates, xmlExchangeRate);
      const exchangeRate = liveRateInfo.rate;

      const xrsMetrics = computeDisplayMetricsFromDb(
        {
          netAmount: row.netAmount,
          netCurrency: row.netCurrency,
          markupAmount: row.markupAmount,
          exchangeRate: row.exchangeRate,
          totalAmount: row.totalAmount,
          totalAmountBrl: row.totalAmountBrl,
          xrsQuoteBreakdown: lightBreakdown,
        },
        { liveExchangeRate: liveRateInfo.isLive ? exchangeRate : null }
      );

      const resNetLocal =
        xrsMetrics.totalLocal ??
        snapCompat?.netLocal ??
        numOrNull(row.carTotalRateLocal);

      // NET convertido em BRL SEMPRE pelo câmbio atual (quando moeda != BRL)
      let netBRL: number | null = null;
      if (netCurrency && netCurrency !== 'BRL' && resNetLocal !== null && resNetLocal > 0 && exchangeRate !== null && exchangeRate > 0) {
        netBRL = round2(resNetLocal * exchangeRate);
      } else {
        netBRL = xrsMetrics.totalBrl ?? snapCompat?.netBRL ?? numOrNull(row.carTotalRateBrl);
      }

      let netSource: string | null = null;
      if (xrsMetrics.hasNet || xrsMetrics.totalBrl !== null) {
        netSource = 'XRS_QUOTE';
      } else if (snapCompat) {
        netSource = snapCompat.source;
      }

      const semNetReal = (!netBRL || netBRL <= 0) && isEtoContract(row.contractID);

      // Desconto de cupom
      const couponLabel = row.couponLabel ?? null;
      let descontoCupom: number | null = null;
      if (row.resNumber && couponByRes.has(String(row.resNumber).trim())) {
        descontoCupom = couponByRes.get(String(row.resNumber).trim())!;
      } else if (numOrNull(row.couponDiscountBrl) !== null && numOrNull(row.couponDiscountBrl)! > 0) {
        descontoCupom = numOrNull(row.couponDiscountBrl);
      } else if (couponLabel) {
        const m = couponLabel.match(/R\$\s*([\d.]+,\d{2})/);
        if (m) descontoCupom = parseFloat(m[1].replace(/\./g, '').replace(',', '.'));
      }

      const onlineDueLocal = numOrNull(row.onlineDueLocal) ?? numOrNull(row.splitOnlineNetLocal);
      const counterDueLocal = numOrNull(row.counterDueLocal) ?? numOrNull(row.splitCounterNetLocal);
      const onlineDueBrl = convertLocalOrBrl(
        onlineDueLocal,
        row.onlineDueBrl ?? row.splitOnlineNetBrl,
        netCurrency,
        liveRateInfo.isLive ? exchangeRate : null
      );
      const counterDueBrl = convertLocalOrBrl(
        counterDueLocal,
        row.counterDueBrl ?? row.splitCounterNetBrl,
        netCurrency,
        liveRateInfo.isLive ? exchangeRate : null
      );

      let markupPercent: number | null = null;
      let markupBRL: number | null = null;
      let markupLiquidoBRL: number | null = null;

      if (isPoa) {
        markupPercent = 0;
        markupBRL = 0;
        markupLiquidoBRL = 0;
      } else if (netBRL !== null && netBRL > 0) {
        if (valor > 0 && onlineDueBrl !== null) {
          const mkLiquido = round2(Math.max(0, valor - onlineDueBrl));
          const mkBruto = round2(Math.max(0, mkLiquido + (descontoCupom || 0)));
          markupLiquidoBRL = mkLiquido;
          markupBRL = mkBruto;
          const basePct = onlineDueBrl > 0 ? onlineDueBrl : netBRL;
          markupPercent = basePct > 0 ? round2((mkBruto / basePct) * 100) : 0;
        } else if (valor > 0 && counterDueBrl !== null) {
          const mkLiquido = round2(Math.max(0, (valor + counterDueBrl) - netBRL));
          const mkBruto = round2(Math.max(0, mkLiquido + (descontoCupom || 0)));
          markupLiquidoBRL = mkLiquido;
          markupBRL = mkBruto;
          markupPercent = round2((mkBruto / netBRL) * 100);
        } else if (snapCompat && snapCompat.source === 'XRS_BACKFILL') {
          markupPercent = snapCompat.markupPercent;
          markupBRL = round2(Math.max(0, (valor + (counterDueBrl || 0)) - netBRL));
          markupLiquidoBRL = markupBRL;
        } else {
          const pct = numOrNull(row.splitMarkupPercent) ?? snapCompat?.markupPercent ?? 0;
          markupPercent = round2(pct);
          markupBRL = round2((netBRL * markupPercent) / 100);
          markupLiquidoBRL = descontoCupom ? Math.max(0, round2(markupBRL - descontoCupom)) : markupBRL;
        }
      }

      const geraComissao = tipo === 'CREDIT_CARD' || tipo === 'PIX';
      const comissao = geraComissao ? round2(Math.max(0, markupLiquidoBRL || 0) * (rate / 100)) : 0;
      const isEfetivada = tipo !== 'PIX_PENDING';

      const chargeLinesArr = Array.isArray(row.chargeLines) ? row.chargeLines : [];
      const poaCom = computeEuropcarPoaCommissionFromChargeLines({
        isPoa: isPoa || tipo === 'BALCAO',
        status: row.status,
        operationalStatus: opStatus,
        chargeLines: chargeLinesArr,
        exchangeRate,
        currency: netCurrency,
        useLiveExchangeRate: liveRateInfo.isLive,
      });

      return {
        id: row.id,
        resNumber: row.resNumber,
        merchantOrderId: row.merchantOrderId,
        createdAt: row.createdAt,
        status: row.status,
        operationalStatus: opStatus,
        nome: row.nome || '',
        sobrenome: row.sobrenome || '',
        email: row.email || '',
        cpf: row.cpf || '',
        valorCalculado: valor,
        comissaoCalculada: comissao,
        tipoPagamento: tipo,
        isEfetivada,
        netBRL,
        netLocal: resNetLocal !== null ? round2(resNetLocal) : null,
        netCurrency,
        exchangeRate,
        exchangeRateIsLive: liveRateInfo.isLive,
        xmlExchangeRate,
        markupPercent,
        markupBRL,
        netSource,
        semNetReal,
        netErro: semNetReal ? row.pricingBackfillError : null,
        tarifa,
        isPoa: isPoa || tipo === 'BALCAO',
        estacao: row.pickupStation,
        cupom: row.couponCode ? String(row.couponCode).toUpperCase() : null,
        cupomLabel: couponLabel,
        descontoCupom,
        markupLiquidoBRL,
        basicRentalBrl: poaCom.basicRentalBrl,
        basicRentalLocal: poaCom.basicRentalLocal,
        europcarPoaComissaoBrl: poaCom.europcarPoaCommissionBrl,
        europcarPoaComissaoLocal: poaCom.europcarPoaCommissionLocal,
        hasBasicRental: poaCom.hasBasicRental,
      };
    });

    // Contagens rápidas para os botões de filtro (consistentes com filtros cruzados e busca)
    const searchFiltered = searchQ
      ? mappedRows.filter((r) =>
          [r.resNumber || '', r.merchantOrderId || '', r.nome, r.sobrenome, r.cpf, r.estacao || '']
            .join(' ')
            .toLowerCase()
            .includes(searchQ)
        )
      : mappedRows;

    const countsByPayment: Record<string, number> = {
      ALL: 0,
      ONLINE: 0,
      PIX: 0,
      CREDIT_CARD: 0,
      BALCAO: 0,
      PIX_PENDING: 0,
    };
    const countsByOpStatus: Record<string, number> = {
      ALL: 0,
      ACTIVE: 0,
      R: 0,
      S: 0,
      CF: 0,
      DONE: 0,
      CC: 0,
      CP: 0,
      CO: 0,
      TD: 0,
      NS: 0,
    };

    const grouped = {
      PIX: { vendas: 0, comissao: 0, count: 0 },
      CREDIT_CARD: { vendas: 0, comissao: 0, count: 0 },
      BALCAO: { vendas: 0, comissao: 0, count: 0 },
      PIX_PENDING: { vendas: 0, comissao: 0, count: 0 },
    };

    for (const r of searchFiltered) {
      if (matchOpFilter(r.operationalStatus, opFilter)) {
        countsByPayment.ALL += 1;
        if (r.tipoPagamento === 'CREDIT_CARD' || r.tipoPagamento === 'PIX') countsByPayment.ONLINE += 1;
        if (countsByPayment[r.tipoPagamento] !== undefined) countsByPayment[r.tipoPagamento] += 1;
      }
      if (matchPaymentFilter(r.tipoPagamento, paymentFilter)) {
        countsByOpStatus.ALL += 1;
        if (['R', 'S', 'CF'].includes(r.operationalStatus)) countsByOpStatus.ACTIVE += 1;
        if (['CC', 'CP', 'CO', 'TD', 'NS'].includes(r.operationalStatus)) countsByOpStatus.DONE += 1;
        if (countsByOpStatus[r.operationalStatus] !== undefined) countsByOpStatus[r.operationalStatus] += 1;
      }

      if (r.tipoPagamento === 'PIX') {
        grouped.PIX.vendas += r.valorCalculado;
        grouped.PIX.comissao += r.comissaoCalculada;
        grouped.PIX.count += 1;
      } else if (r.tipoPagamento === 'CREDIT_CARD') {
        grouped.CREDIT_CARD.vendas += r.valorCalculado;
        grouped.CREDIT_CARD.comissao += r.comissaoCalculada;
        grouped.CREDIT_CARD.count += 1;
      } else if (r.tipoPagamento === 'PIX_PENDING') {
        grouped.PIX_PENDING.vendas += r.valorCalculado;
        grouped.PIX_PENDING.comissao += r.comissaoCalculada;
        grouped.PIX_PENDING.count += 1;
      } else {
        grouped.BALCAO.vendas += r.valorCalculado;
        grouped.BALCAO.comissao += r.comissaoCalculada;
        grouped.BALCAO.count += 1;
      }
    }

    const filtered = searchFiltered.filter(
      (r) => matchPaymentFilter(r.tipoPagamento, paymentFilter) && matchOpFilter(r.operationalStatus, opFilter)
    );

    let totalComissao = 0;
    let totalBaseComissaoBrl = 0;
    let totalVendas = 0;
    let totalNet = 0;
    let totalMarkup = 0;
    let totalDesconto = 0;
    let totalMarkupLiquido = 0;
    let efetivadasCount = 0;
    let semNetCount = 0;
    let totalPoaComissaoBrl = 0;

    for (const r of filtered) {
      if (!r.isEfetivada) continue;
      efetivadasCount += 1;
      totalVendas += r.valorCalculado || 0;
      totalComissao += r.comissaoCalculada || 0;
      if (r.tipoPagamento === 'CREDIT_CARD' || r.tipoPagamento === 'PIX') {
        totalBaseComissaoBrl += Math.max(0, r.markupLiquidoBRL || 0);
      }
      totalNet += r.netBRL || 0;
      totalMarkup += r.markupBRL || 0;
      totalDesconto += r.descontoCupom || 0;
      totalMarkupLiquido += r.markupLiquidoBRL || 0;
      totalPoaComissaoBrl += r.europcarPoaComissaoBrl || 0;
      if (r.semNetReal) semNetCount += 1;
    }

    if (exportMode === 'csv') {
      const header = [
        'Reserva',
        'Data',
        'Cliente',
        'Tipo',
        'Status operacional',
        'Valor Venda (BRL)',
        'NET Atual (BRL)',
        'NET (moeda local)',
        'Moeda',
        'Cambio Atual (BRL)',
        'Markup %',
        'Markup (BRL)',
        'Cupom',
        'Desconto cupom (BRL)',
        'Markup liquido (BRL)',
        `Comissao (${rate}% do markup liquido - so Cartao/PIX)`,
        'Comissao Europcar POA 10% (BRL)',
        'Origem NET/Markup',
      ];
      const nFmt = (v: number | null | undefined) => (v == null ? '' : v.toFixed(2).replace('.', ','));
      const csvLines = [header.map(csvCell).join(';')];
      for (const r of filtered) {
        const origin = r.semNetReal
          ? `SEM NET REAL${r.netErro ? ` (${r.netErro})` : ''}`
          : r.netSource === 'XRS_QUOTE'
            ? 'API (registrado na venda)'
            : r.netSource === 'XRS_BACKFILL'
              ? 'API (reconsultado no XRS)'
              : r.netSource === 'EUROPCAR_EXTRATO'
                ? 'Europcar (extrato oficial)'
                : r.netSource === 'NOMINAL_FALLBACK'
                  ? 'Margem Nominal (25%)'
                  : r.netSource === 'SEM_MARKUP'
                    ? 'Tarifa sem markup (POA)'
                    : '';
        csvLines.push(
          [
            r.resNumber || '',
            new Date(r.createdAt).toLocaleDateString('pt-BR'),
            `${r.nome} ${r.sobrenome}`.trim(),
            r.tipoPagamento,
            r.operationalStatus,
            nFmt(r.valorCalculado),
            nFmt(r.netBRL),
            nFmt(r.netLocal),
            r.netCurrency || '',
            r.exchangeRate !== null ? r.exchangeRate.toFixed(6).replace('.', ',') : '',
            r.markupPercent == null ? '' : String(r.markupPercent).replace('.', ','),
            nFmt(r.markupBRL),
            r.cupom || '',
            nFmt(r.descontoCupom),
            nFmt(r.markupLiquidoBRL),
            nFmt(r.comissaoCalculada),
            nFmt(r.europcarPoaComissaoBrl),
            origin,
          ]
            .map(csvCell)
            .join(';')
        );
      }

      return new NextResponse('\uFEFF' + csvLines.join('\n'), {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="comissoes_${startDate || 'inicio'}_${endDate || 'hoje'}.csv"`,
        },
      });
    }

    const pendentesSemNet = mappedRows
      .filter((r) => r.semNetReal && (r.tipoPagamento === 'CREDIT_CARD' || r.tipoPagamento === 'PIX'))
      .map((r) => ({
        resNumber: r.resNumber || '',
        data: new Date(r.createdAt).toLocaleDateString('pt-BR'),
        cliente: `${r.nome} ${r.sobrenome}`.trim(),
        valor: r.valorCalculado || 0,
        tipo: r.tipoPagamento,
      }));

    const totalItems = filtered.length;
    const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
    const safePage = Math.min(page, totalPages);
    const startIdx = (safePage - 1) * pageSize;
    const paginatedRows = filtered.slice(startIdx, startIdx + pageSize);

    return NextResponse.json({
      rate,
      europcarPoaRate: EUROPCAR_POA_COMMISSION_RATE,
      totalComissao: round2(totalComissao),
      totalBaseComissaoBrl: round2(totalBaseComissaoBrl),
      totalVendas: round2(totalVendas),
      totalNet: round2(totalNet),
      totalMarkup: round2(totalMarkup),
      totalDesconto: round2(totalDesconto),
      totalMarkupLiquido: round2(totalMarkupLiquido),
      totalPoaComissaoBrl: round2(totalPoaComissaoBrl),
      efetivadasCount,
      semNetCount,
      countsByPayment,
      countsByOpStatus,
      pendentesSemNet,
      grouped,
      exchangeRates: {
        source: liveRates.source,
        updatedAt: liveRates.updatedAt,
        ratesToBrl: {
          EUR: liveRates.ratesToBrl.EUR ?? null,
          USD: liveRates.ratesToBrl.USD ?? null,
          GBP: liveRates.ratesToBrl.GBP ?? null,
          CHF: liveRates.ratesToBrl.CHF ?? null,
          ZAR: liveRates.ratesToBrl.ZAR ?? null,
          BRL: 1,
        },
      },
      pagination: {
        page: safePage,
        pageSize,
        totalItems,
        totalPages,
      },
      reservations: paginatedRows,
    });
  } catch (error: any) {
    console.error('Comissoes API error:', error);
    return NextResponse.json({ error: 'Erro ao gerar relatório' }, { status: 500 });
  }
}
