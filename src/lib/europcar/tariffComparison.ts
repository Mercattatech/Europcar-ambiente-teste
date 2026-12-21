export interface PoaPremiumInsurance {
  code: string;
  name: string;
  price: number;
  priceBRL: number;
}

export interface PoaOfferSnapshot {
  contractID: string;
  rateId: string;
  totalRateEstimate: string;
  totalRateEstimateInBookingCurrency: string;
  baseRateEstimate?: string;
  baseRateEstimateInBookingCurrency?: string;
  currency: string;
  exchangeRate?: string;
  carCategoryStatusCode?: string;
  statusCode?: string;
  mandatoryEquipmentList?: any[];
  premiumInsurances?: PoaPremiumInsurance[];
  poaPromotion?: any;
}

export interface EtoZeroExcessOfferSnapshot {
  contractID: string;
  rateId: string;
  totalLocal: string;
  totalBRL: string;
  marginPercent?: number;
}

export interface EtoOfferSnapshot {
  contractID: string;
  rateId: string;
  baseTotalLocal: string;
  baseTotalBRL: string;
  marginPercent?: number;
  zeroExcessOffer?: EtoZeroExcessOfferSnapshot;
}

export interface TariffComparison {
  hasBoth: boolean;
  isPromo: boolean;
  isPpMoreExpensiveOrEqual: boolean;
  savingsBRL: number;
  savingsLocal: number;
  discountPct: number;
  poaDailyBRL: number;
  ppDailyBRL: number;
  poaDailyLocal: number;
  ppDailyLocal: number;
  cheapestTariff: 'POA' | 'ETO';
  cheapestTotalBRL: number;
  cheapestTotalLocal: number;
  cheapestDailyBRL: number;
  cheapestDailyLocal: number;
}

const round2 = (v: number): number => Math.round(v * 100) / 100;

const checkZeroExcess = (booking: any): boolean => {
  if (!booking || typeof booking !== 'object') return false;
  if (typeof booking.zeroExcess === 'boolean') return booking.zeroExcess;
  if (booking.zeroExcess === 'true') return true;
  return String(booking.contractID || booking.car?.contractID || '') === '56935495';
};

const isPremiumSelectedForBooking = (booking: any): boolean =>
  booking?.selectedProtectionPackage === 'premium' || checkZeroExcess(booking);

export function compareVehicleTariffs(params: {
  poaTotalBRL: number;
  poaTotalLocal: number;
  ppTotalBRL: number;
  ppTotalLocal: number;
  days: number;
}): TariffComparison {
  const poaTotalBRL = Number.isFinite(params.poaTotalBRL) ? params.poaTotalBRL : 0;
  const poaTotalLocal = Number.isFinite(params.poaTotalLocal) ? params.poaTotalLocal : 0;
  const ppTotalBRL = Number.isFinite(params.ppTotalBRL) ? params.ppTotalBRL : 0;
  const ppTotalLocal = Number.isFinite(params.ppTotalLocal) ? params.ppTotalLocal : 0;
  const d = Math.max(1, params.days || 1);

  const hasBrlBoth = poaTotalBRL > 0 && ppTotalBRL > 0;
  const hasLocalBoth = poaTotalLocal > 0 && ppTotalLocal > 0;
  const hasBoth = hasBrlBoth || hasLocalBoth;

  const comparePoa = hasBrlBoth ? poaTotalBRL : poaTotalLocal;
  const comparePp = hasBrlBoth ? ppTotalBRL : ppTotalLocal;

  const isPromo = hasBoth && comparePoa - comparePp > 0.01;
  const isPpMoreExpensiveOrEqual = hasBoth && !isPromo;

  const savingsBRL = hasBrlBoth && poaTotalBRL > ppTotalBRL ? round2(poaTotalBRL - ppTotalBRL) : 0;
  const savingsLocal = hasLocalBoth && poaTotalLocal > ppTotalLocal ? round2(poaTotalLocal - ppTotalLocal) : 0;
  const discountPct = isPromo && comparePoa > 0 ? Math.max(0, Math.round((1 - comparePp / comparePoa) * 100)) : 0;

  const cheapestTariff: 'POA' | 'ETO' = hasBoth && comparePp <= comparePoa + 0.01 ? 'ETO' : 'POA';
  const cheapestTotalBRL = cheapestTariff === 'ETO' ? ppTotalBRL : poaTotalBRL;
  const cheapestTotalLocal = cheapestTariff === 'ETO' ? ppTotalLocal : poaTotalLocal;

  return {
    hasBoth,
    isPromo,
    isPpMoreExpensiveOrEqual,
    savingsBRL,
    savingsLocal,
    discountPct,
    poaDailyBRL: round2(poaTotalBRL / d),
    ppDailyBRL: round2(ppTotalBRL / d),
    poaDailyLocal: round2(poaTotalLocal / d),
    ppDailyLocal: round2(ppTotalLocal / d),
    cheapestTariff,
    cheapestTotalBRL: round2(cheapestTotalBRL),
    cheapestTotalLocal: round2(cheapestTotalLocal),
    cheapestDailyBRL: round2(cheapestTotalBRL / d),
    cheapestDailyLocal: round2(cheapestTotalLocal / d),
  };
}

export function buildCheckoutTariffSwitch(booking: any, paymentMethod: string) {
  const originalTariffType = (booking?.tariffType || 'POA') as 'POA' | 'ETO';
  const hasPoaOption = originalTariffType === 'POA' || Boolean(booking?.poaOffer?.contractID);
  const hasOnlineOption = originalTariffType === 'ETO' || Boolean(booking?.etoOffer?.contractID);
  const isPremiumSelected = isPremiumSelectedForBooking(booking);

  if (paymentMethod === 'BALCAO') {
    if (originalTariffType === 'ETO' && booking?.poaOffer?.contractID) {
      const poa = booking.poaOffer as PoaOfferSnapshot;
      const effectiveContractID = String(poa.contractID);
      const effectiveCar = {
        ...(booking.car || {}),
        contractID: poa.contractID,
        rateId: poa.rateId,
        totalRateEstimate: poa.totalRateEstimate,
        totalRateEstimateInBookingCurrency: poa.totalRateEstimateInBookingCurrency,
        baseRateEstimate: poa.baseRateEstimate ?? booking.car?.baseRateEstimate,
        baseRateEstimateInBookingCurrency:
          poa.baseRateEstimateInBookingCurrency ?? booking.car?.baseRateEstimateInBookingCurrency,
        carCategoryStatusCode: poa.carCategoryStatusCode ?? booking.car?.carCategoryStatusCode,
        statusCode: poa.statusCode ?? booking.car?.statusCode,
      };

      const nextXrsInsurances: any[] = Array.isArray(booking.xrsInsurances)
        ? [...booking.xrsInsurances]
        : [];
      const nextExtras: Record<string, number> = { ...(booking.extras || {}) };
      const existingCodes = new Set(
        nextXrsInsurances.map((ins: any) => String(ins?.code || '').trim().toUpperCase()).filter(Boolean)
      );

      let poaPremiumIncluded = false;
      if (isPremiumSelected && Array.isArray(poa.premiumInsurances) && poa.premiumInsurances.length > 0) {
        for (const ins of poa.premiumInsurances) {
          const code = String(ins?.code || '').trim().toUpperCase();
          if (!code) continue;
          if (!existingCodes.has(code)) {
            nextXrsInsurances.push({
              code,
              name: ins.name || code,
              price: Number(ins.price) || 0,
              priceBRL: Number(ins.priceBRL) || 0,
            });
            existingCodes.add(code);
          }
          nextExtras[code] = Math.max(1, Number(nextExtras[code] || 0));
        }
        poaPremiumIncluded = true;
      }

      const effectiveBooking = {
        ...booking,
        contractID: poa.contractID,
        tariffType: 'POA',
        zeroExcess: false,
        car: effectiveCar,
        paymentSplit: undefined,
        etoMarginPercent: 0,
        xrsInsurances: nextXrsInsurances,
        extras: nextExtras,
        mandatoryEquipment: poa.mandatoryEquipmentList ?? booking.mandatoryEquipment,
        ...(poa.poaPromotion ? { poaPromotion: poa.poaPromotion } : {}),
      };

      return {
        hasPoaOption,
        hasOnlineOption,
        isSwitchedToPoa: true as const,
        isSwitchedToEto: false as const,
        poaPremiumIncluded,
        poaPremiumUnavailable: isPremiumSelected && !poaPremiumIncluded,
        effectiveTariffType: 'POA' as const,
        effectiveContractID,
        effectiveZeroExcess: false,
        effectiveCar,
        effectiveBooking,
      };
    }

    const effectiveContractID = String(booking?.contractID || booking?.car?.contractID || '');
    const effectiveCar = booking?.car || {};
    const poaHasIns = (Array.isArray(booking?.xrsInsurances) && booking.xrsInsurances.length > 0) ||
      Boolean(booking?.poaOffer?.premiumInsurances?.length);
    return {
      hasPoaOption,
      hasOnlineOption,
      isSwitchedToPoa: false as const,
      isSwitchedToEto: false as const,
      poaPremiumIncluded: isPremiumSelected && poaHasIns,
      poaPremiumUnavailable: false,
      effectiveTariffType: 'POA' as const,
      effectiveContractID,
      effectiveZeroExcess: false,
      effectiveCar,
      effectiveBooking: booking,
    };
  }

  // Online methods: CREDIT or PIX
  if (originalTariffType === 'POA' && booking?.etoOffer?.contractID) {
    const eto = booking.etoOffer as EtoOfferSnapshot;
    const useZero = Boolean(isPremiumSelected && eto.zeroExcessOffer?.contractID);
    const targetCID = useZero ? String(eto.zeroExcessOffer!.contractID) : String(eto.contractID);
    const targetRateId = useZero ? String(eto.zeroExcessOffer!.rateId || eto.rateId || '') : String(eto.rateId || '');
    const targetTotalLocal = useZero ? String(eto.zeroExcessOffer!.totalLocal || eto.baseTotalLocal) : String(eto.baseTotalLocal);
    const targetTotalBRL = useZero ? String(eto.zeroExcessOffer!.totalBRL || eto.baseTotalBRL) : String(eto.baseTotalBRL);
    const targetMargin = useZero
      ? (eto.zeroExcessOffer!.marginPercent ?? eto.marginPercent ?? 0)
      : (eto.marginPercent ?? 0);

    const effectiveCar = {
      ...(booking.car || {}),
      contractID: targetCID,
      rateId: targetRateId,
      totalRateEstimate: targetTotalLocal,
      totalRateEstimateInBookingCurrency: targetTotalBRL,
    };

    const stripCodes = new Set<string>();
    if (useZero) {
      for (const ins of booking?.poaOffer?.premiumInsurances || []) {
        const c = String(ins?.code || '').trim().toUpperCase();
        if (c) stripCodes.add(c);
      }
      if (booking?.selectedProtectionPackage === 'premium') {
        stripCodes.add('PREMIUM');
      }
    }

    const nextXrsInsurances = Array.isArray(booking.xrsInsurances)
      ? booking.xrsInsurances.filter((ins: any) => !stripCodes.has(String(ins?.code || '').trim().toUpperCase()))
      : [];
    const nextExtras: Record<string, number> = { ...(booking.extras || {}) };
    for (const c of stripCodes) {
      delete nextExtras[c];
    }

    const effectiveBooking = {
      ...booking,
      contractID: targetCID,
      tariffType: 'ETO',
      zeroExcess: useZero,
      car: effectiveCar,
      etoMarginPercent: targetMargin,
      xrsInsurances: nextXrsInsurances,
      extras: nextExtras,
    };

    return {
      hasPoaOption,
      hasOnlineOption,
      isSwitchedToPoa: false as const,
      isSwitchedToEto: true as const,
      poaPremiumIncluded: false,
      poaPremiumUnavailable: false,
      effectiveTariffType: 'ETO' as const,
      effectiveContractID: targetCID,
      effectiveZeroExcess: useZero,
      effectiveCar,
      effectiveBooking,
    };
  }

  const effectiveContractID = String(booking?.contractID || booking?.car?.contractID || '');
  const effectiveZeroExcess = checkZeroExcess(booking);
  const effectiveCar = booking?.car || {};
  return {
    hasPoaOption,
    hasOnlineOption,
    isSwitchedToPoa: false as const,
    isSwitchedToEto: false as const,
    poaPremiumIncluded: false,
    poaPremiumUnavailable: false,
    effectiveTariffType: originalTariffType,
    effectiveContractID,
    effectiveZeroExcess,
    effectiveCar,
    effectiveBooking: booking,
  };
}

export function compareCheckoutOptionTotals(params: {
  onlineTotalBRL: number;
  poaTotalBRL: number;
}) {
  const onlineTotalBRL = Number.isFinite(params.onlineTotalBRL) ? round2(params.onlineTotalBRL) : 0;
  const poaTotalBRL = Number.isFinite(params.poaTotalBRL) ? round2(params.poaTotalBRL) : 0;
  const bothValid = onlineTotalBRL > 0 && poaTotalBRL > 0;

  const onlineDiscountBRL = bothValid && poaTotalBRL - onlineTotalBRL > 0.01
    ? round2(poaTotalBRL - onlineTotalBRL)
    : 0;
  const onlineDiscountPct = onlineDiscountBRL > 0 && poaTotalBRL > 0
    ? Math.round((onlineDiscountBRL / poaTotalBRL) * 100)
    : 0;

  const poaDiscountBRL = bothValid && onlineTotalBRL - poaTotalBRL > 0.01
    ? round2(onlineTotalBRL - poaTotalBRL)
    : 0;
  const poaDiscountPct = poaDiscountBRL > 0 && onlineTotalBRL > 0
    ? Math.round((poaDiscountBRL / onlineTotalBRL) * 100)
    : 0;

  return {
    onlineTotalBRL,
    poaTotalBRL,
    onlineDiscountBRL,
    onlineDiscountPct,
    poaDiscountBRL,
    poaDiscountPct,
  };
}

export function computeCheckoutSavings(params: {
  poaOffer?: PoaOfferSnapshot | null;
  etoOffer?: EtoOfferSnapshot | null;
  fallbackEtoBaseBRL?: number;
  extrasBRL?: number;
  equipBRL?: number;
  insBRL?: number;
  poaPremiumBRL?: number;
}) {
  const poaBaseBRL = parseFloat(params.poaOffer?.totalRateEstimateInBookingCurrency || '0') || 0;
  const etoBaseBRL = parseFloat(params.etoOffer?.baseTotalBRL || '0') || params.fallbackEtoBaseBRL || 0;
  const savingsBRL = poaBaseBRL > 0 && etoBaseBRL > 0 && poaBaseBRL - etoBaseBRL > 0.01
    ? round2(poaBaseBRL - etoBaseBRL)
    : 0;
  const savingsPct = savingsBRL > 0 && poaBaseBRL > 0 ? Math.round((savingsBRL / poaBaseBRL) * 100) : 0;
  const extrasTotal = (params.extrasBRL || 0) + (params.equipBRL || 0) + (params.insBRL || 0) + (params.poaPremiumBRL || 0);
  const poaFullBRL = poaBaseBRL > 0 ? round2(poaBaseBRL + extrasTotal) : 0;
  const hasSavings = savingsBRL > 0.01;

  return {
    poaBaseBRL: round2(poaBaseBRL),
    etoBaseBRL: round2(etoBaseBRL),
    savingsBRL,
    savingsPct,
    poaFullBRL,
    hasSavings,
  };
}
