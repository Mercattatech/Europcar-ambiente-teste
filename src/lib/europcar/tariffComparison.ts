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
}

export interface EtoOfferSnapshot {
  contractID: string;
  rateId: string;
  baseTotalLocal: string;
  baseTotalBRL: string;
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
}

const round2 = (v: number): number => Math.round(v * 100) / 100;

const checkZeroExcess = (booking: any): boolean => {
  if (!booking || typeof booking !== 'object') return false;
  if (typeof booking.zeroExcess === 'boolean') return booking.zeroExcess;
  if (booking.zeroExcess === 'true') return true;
  return String(booking.contractID || booking.car?.contractID || '') === '56935495';
};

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
  };
}

export function buildCheckoutTariffSwitch(booking: any, paymentMethod: string) {
  const hasPoaOption = Boolean(booking?.poaOffer?.contractID);
  const isSwitchedToPoa = paymentMethod === 'BALCAO' && hasPoaOption;

  if (isSwitchedToPoa) {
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
    const effectiveBooking = {
      ...booking,
      contractID: poa.contractID,
      tariffType: 'POA',
      zeroExcess: false,
      car: effectiveCar,
      paymentSplit: undefined,
      etoMarginPercent: 0,
      mandatoryEquipment: poa.mandatoryEquipmentList ?? booking.mandatoryEquipment,
    };
    return {
      hasPoaOption,
      isSwitchedToPoa: true as const,
      effectiveTariffType: 'POA' as const,
      effectiveContractID,
      effectiveZeroExcess: false,
      effectiveCar,
      effectiveBooking,
    };
  }

  const effectiveTariffType = (booking?.tariffType || 'POA') as 'POA' | 'ETO';
  const effectiveContractID = String(booking?.contractID || booking?.car?.contractID || '');
  const effectiveZeroExcess = checkZeroExcess(booking);
  const effectiveCar = booking?.car || {};
  return {
    hasPoaOption,
    isSwitchedToPoa: false as const,
    effectiveTariffType,
    effectiveContractID,
    effectiveZeroExcess,
    effectiveCar,
    effectiveBooking: booking,
  };
}

export function computeCheckoutSavings(params: {
  poaOffer?: PoaOfferSnapshot | null;
  etoOffer?: EtoOfferSnapshot | null;
  fallbackEtoBaseBRL?: number;
  extrasBRL?: number;
  equipBRL?: number;
  insBRL?: number;
}) {
  const poaBaseBRL = parseFloat(params.poaOffer?.totalRateEstimateInBookingCurrency || '0') || 0;
  const etoBaseBRL = parseFloat(params.etoOffer?.baseTotalBRL || '0') || params.fallbackEtoBaseBRL || 0;
  const savingsBRL = poaBaseBRL > 0 && etoBaseBRL > 0 && poaBaseBRL - etoBaseBRL > 0.01
    ? round2(poaBaseBRL - etoBaseBRL)
    : 0;
  const savingsPct = savingsBRL > 0 && poaBaseBRL > 0 ? Math.round((savingsBRL / poaBaseBRL) * 100) : 0;
  const extrasTotal = (params.extrasBRL || 0) + (params.equipBRL || 0) + (params.insBRL || 0);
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
