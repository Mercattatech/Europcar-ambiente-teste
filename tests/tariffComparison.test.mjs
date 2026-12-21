import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compareVehicleTariffs,
  buildCheckoutTariffSwitch,
  compareCheckoutOptionTotals,
  computeCheckoutSavings,
} from '../src/lib/europcar/tariffComparison.ts';
import { validateContractPaymentConsistency } from '../src/lib/europcar/paymentMapping.ts';

test('compareVehicleTariffs: POA > PP ativa modo promoção e cheapestTariff = ETO', () => {
  const cmp = compareVehicleTariffs({
    poaTotalBRL: 434.58,
    poaTotalLocal: 67.40,
    ppTotalBRL: 426.83,
    ppTotalLocal: 66.20,
    days: 7,
  });
  assert.equal(cmp.hasBoth, true);
  assert.equal(cmp.isPromo, true);
  assert.equal(cmp.isPpMoreExpensiveOrEqual, false);
  assert.equal(cmp.savingsBRL, 7.75);
  assert.equal(cmp.discountPct, 2);
  assert.equal(cmp.poaDailyBRL, 62.08);
  assert.equal(cmp.ppDailyBRL, 60.98);
  assert.equal(cmp.cheapestTariff, 'ETO');
  assert.equal(cmp.cheapestTotalBRL, 426.83);
  assert.equal(cmp.cheapestDailyBRL, 60.98);
});

test('compareVehicleTariffs: PP > POA mantém cheapestTariff = POA e ativa tag isento de IOF', () => {
  const cmp = compareVehicleTariffs({
    poaTotalBRL: 395.22,
    poaTotalLocal: 61.30,
    ppTotalBRL: 401.34,
    ppTotalLocal: 62.25,
    days: 7,
  });
  assert.equal(cmp.hasBoth, true);
  assert.equal(cmp.isPromo, false);
  assert.equal(cmp.isPpMoreExpensiveOrEqual, true);
  assert.equal(cmp.savingsBRL, 0);
  assert.equal(cmp.discountPct, 0);
  assert.equal(cmp.cheapestTariff, 'POA');
  assert.equal(cmp.cheapestTotalBRL, 395.22);
  assert.equal(cmp.cheapestDailyBRL, 56.46);
});

test('compareVehicleTariffs: PP === POA não risca e usa cheapestTariff = ETO', () => {
  const cmp = compareVehicleTariffs({
    poaTotalBRL: 200,
    poaTotalLocal: 31,
    ppTotalBRL: 200,
    ppTotalLocal: 31,
    days: 2,
  });
  assert.equal(cmp.hasBoth, true);
  assert.equal(cmp.isPromo, false);
  assert.equal(cmp.isPpMoreExpensiveOrEqual, true);
  assert.equal(cmp.cheapestTariff, 'ETO');
});

test('compareVehicleTariffs: sem tarifa PP (ex.: Brasil) hasBoth = false', () => {
  const cmp = compareVehicleTariffs({
    poaTotalBRL: 259.41,
    poaTotalLocal: 259.41,
    ppTotalBRL: 0,
    ppTotalLocal: 0,
    days: 3,
  });
  assert.equal(cmp.hasBoth, false);
  assert.equal(cmp.isPromo, false);
  assert.equal(cmp.isPpMoreExpensiveOrEqual, false);
  assert.equal(cmp.cheapestTariff, 'POA');
});

test('buildCheckoutTariffSwitch: ETO Premium -> BALCAO injeta PREMIUM POA e passa na trava', () => {
  const booking = {
    contractID: '56935495',
    tariffType: 'ETO',
    zeroExcess: true,
    selectedProtectionPackage: 'premium',
    etoMarginPercent: 25,
    paymentSplit: { online: { subtotalBRL: 351.87 }, totalBRL: 351.87 },
    xrsInsurances: [],
    extras: {},
    car: {
      carCategoryCode: 'EDMR',
      contractID: '56935495',
      rateId: 'ETO_ZERO_RATE_ID',
      totalRateEstimate: '55.47',
      totalRateEstimateInBookingCurrency: '351.87',
    },
    poaOffer: {
      contractID: '55138134',
      rateId: 'POA_RATE_ID',
      totalRateEstimate: '40.77',
      totalRateEstimateInBookingCurrency: '258.61',
      currency: 'EUR',
      exchangeRate: '6.343',
      premiumInsurances: [
        { code: 'PREMIUM', name: 'Proteção Premium', price: 35.62, priceBRL: 229.65 },
      ],
    },
    etoOffer: {
      contractID: '56935466',
      rateId: 'ETO_BASE_RATE',
      baseTotalLocal: '38.24',
      baseTotalBRL: '244.44',
      marginPercent: 5,
      zeroExcessOffer: {
        contractID: '56935495',
        rateId: 'ETO_ZERO_RATE_ID',
        totalLocal: '55.47',
        totalBRL: '351.87',
        marginPercent: 25,
      },
    },
  };

  const balcaoSwitch = buildCheckoutTariffSwitch(booking, 'BALCAO');
  assert.equal(balcaoSwitch.hasPoaOption, true);
  assert.equal(balcaoSwitch.hasOnlineOption, true);
  assert.equal(balcaoSwitch.isSwitchedToPoa, true);
  assert.equal(balcaoSwitch.poaPremiumIncluded, true);
  assert.equal(balcaoSwitch.poaPremiumUnavailable, false);
  assert.equal(balcaoSwitch.effectiveContractID, '55138134');
  assert.equal(balcaoSwitch.effectiveTariffType, 'POA');
  assert.equal(balcaoSwitch.effectiveZeroExcess, false);
  assert.equal(balcaoSwitch.effectiveCar.rateId, 'POA_RATE_ID');
  assert.equal(balcaoSwitch.effectiveCar.totalRateEstimateInBookingCurrency, '258.61');
  assert.equal(balcaoSwitch.effectiveBooking.paymentSplit, undefined);
  assert.equal(balcaoSwitch.effectiveBooking.extras.PREMIUM, 1);
  assert.equal(balcaoSwitch.effectiveBooking.xrsInsurances.length, 1);
  assert.equal(balcaoSwitch.effectiveBooking.xrsInsurances[0].code, 'PREMIUM');
  assert.equal(balcaoSwitch.effectiveBooking.xrsInsurances[0].priceBRL, 229.65);

  assert.equal(
    validateContractPaymentConsistency({
      method: 'BALCAO',
      contractID: balcaoSwitch.effectiveBooking.contractID,
      tariffType: balcaoSwitch.effectiveBooking.tariffType,
    }),
    null,
  );

  for (const onlineMethod of ['CREDIT', 'PIX']) {
    const onlineSwitch = buildCheckoutTariffSwitch(booking, onlineMethod);
    assert.equal(onlineSwitch.isSwitchedToPoa, false);
    assert.equal(onlineSwitch.effectiveContractID, '56935495');
    assert.equal(onlineSwitch.effectiveTariffType, 'ETO');
    assert.equal(onlineSwitch.effectiveZeroExcess, true);
    assert.equal(onlineSwitch.effectiveBooking.paymentSplit.online.subtotalBRL, 351.87);
  }
});

test('buildCheckoutTariffSwitch: POA Premium -> CREDIT/PIX usa ETO Zero Excess e remove PREMIUM POA duplicado', () => {
  const booking = {
    contractID: '55538534',
    tariffType: 'POA',
    zeroExcess: false,
    selectedProtectionPackage: 'premium',
    extras: { PREMIUM: 1 },
    xrsInsurances: [{ code: 'PREMIUM', name: 'Proteção Premium', price: 35.62, priceBRL: 229.65 }],
    car: {
      carCategoryCode: 'EDMR',
      contractID: '55538534',
      rateId: 'POA_PROMO_RATE',
      totalRateEstimate: '34.94',
      totalRateEstimateInBookingCurrency: '221.63',
    },
    poaOffer: {
      contractID: '55538534',
      rateId: 'POA_PROMO_RATE',
      totalRateEstimate: '34.94',
      totalRateEstimateInBookingCurrency: '221.63',
      currency: 'EUR',
      premiumInsurances: [{ code: 'PREMIUM', name: 'Proteção Premium', price: 35.62, priceBRL: 229.65 }],
    },
    etoOffer: {
      contractID: '56935466',
      rateId: 'ETO_BASE_RATE',
      baseTotalLocal: '38.24',
      baseTotalBRL: '244.44',
      marginPercent: 5,
      zeroExcessOffer: {
        contractID: '56935495',
        rateId: 'ETO_ZERO_RATE_ID',
        totalLocal: '55.47',
        totalBRL: '351.87',
        marginPercent: 25,
      },
    },
  };

  const onlineSwitch = buildCheckoutTariffSwitch(booking, 'CREDIT');
  assert.equal(onlineSwitch.hasOnlineOption, true);
  assert.equal(onlineSwitch.hasPoaOption, true);
  assert.equal(onlineSwitch.isSwitchedToEto, true);
  assert.equal(onlineSwitch.effectiveTariffType, 'ETO');
  assert.equal(onlineSwitch.effectiveContractID, '56935495');
  assert.equal(onlineSwitch.effectiveZeroExcess, true);
  assert.equal(onlineSwitch.effectiveCar.totalRateEstimateInBookingCurrency, '351.87');
  assert.equal(onlineSwitch.effectiveBooking.xrsInsurances.length, 0);
  assert.equal(onlineSwitch.effectiveBooking.extras.PREMIUM, undefined);

  assert.equal(
    validateContractPaymentConsistency({
      method: 'CREDIT',
      contractID: onlineSwitch.effectiveBooking.contractID,
      tariffType: onlineSwitch.effectiveBooking.tariffType,
    }),
    null,
  );
});

test('compareCheckoutOptionTotals: desconto aparece somente na opção mais barata', () => {
  const onlineCheaper = compareCheckoutOptionTotals({ onlineTotalBRL: 351.87, poaTotalBRL: 488.26 });
  assert.equal(onlineCheaper.onlineDiscountBRL, 136.39);
  assert.equal(onlineCheaper.onlineDiscountPct, 28);
  assert.equal(onlineCheaper.poaDiscountBRL, 0);
  assert.equal(onlineCheaper.poaDiscountPct, 0);

  const poaCheaper = compareCheckoutOptionTotals({ onlineTotalBRL: 244.44, poaTotalBRL: 221.63 });
  assert.equal(poaCheaper.onlineDiscountBRL, 0);
  assert.equal(poaCheaper.poaDiscountBRL, 22.81);
  assert.equal(poaCheaper.poaDiscountPct, 9);
});

test('computeCheckoutSavings: calcula economia base e total completo no balcão (com Premium opcional)', () => {
  const s = computeCheckoutSavings({
    poaOffer: {
      contractID: '57269673',
      rateId: 'R1',
      totalRateEstimate: '67.40',
      totalRateEstimateInBookingCurrency: '434.58',
      currency: 'EUR',
    },
    etoOffer: {
      contractID: '56935466',
      rateId: 'R2',
      baseTotalLocal: '66.20',
      baseTotalBRL: '426.83',
    },
    extrasBRL: 172.27,
    equipBRL: 50.0,
    poaPremiumBRL: 100.0,
  });
  assert.equal(s.hasSavings, true);
  assert.equal(s.savingsBRL, 7.75);
  assert.equal(s.savingsPct, 2);
  assert.equal(s.poaFullBRL, 756.85);
});
