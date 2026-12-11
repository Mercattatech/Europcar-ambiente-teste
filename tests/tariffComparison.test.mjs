/**
 * Testes da comparação promocional POA × PP (tela de veículos) e troca de tarifa no checkout.
 *
 * Rodar:  npm run test:tariff
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  compareVehicleTariffs,
  buildCheckoutTariffSwitch,
  computeCheckoutSavings,
} from '../src/lib/europcar/tariffComparison.ts';
import { validateContractPaymentConsistency } from '../src/lib/europcar/paymentMapping.ts';

test('compareVehicleTariffs: POA > PP ativa modo promoção (exemplo print Citroen C3: 434.58 vs 426.83)', () => {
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
});

test('compareVehicleTariffs: PP > POA mantém 2 colunas e ativa tag Cancelamento Grátis + isento de IOF', () => {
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
});

test('compareVehicleTariffs: PP === POA não risca e usa tag de IOF', () => {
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
});

test('buildCheckoutTariffSwitch: trocar para BALCAO usa poaOffer.contractID e passa na trava de consistência', () => {
  const booking = {
    contractID: '56935495',
    tariffType: 'ETO',
    zeroExcess: true,
    etoMarginPercent: 25,
    paymentSplit: { online: { subtotalBRL: 441.01 }, totalBRL: 441.01 },
    car: {
      carCategoryCode: 'EDMR',
      contractID: '56935495',
      rateId: 'ETO_RATE_ID',
      totalRateEstimate: '68.40',
      totalRateEstimateInBookingCurrency: '441.01',
    },
    poaOffer: {
      contractID: '55138134',
      rateId: 'POA_RATE_ID',
      totalRateEstimate: '67.40',
      totalRateEstimateInBookingCurrency: '434.58',
      currency: 'EUR',
      exchangeRate: '6.447285',
    },
    etoOffer: {
      contractID: '56935466',
      rateId: 'ETO_BASE_RATE',
      baseTotalLocal: '66.20',
      baseTotalBRL: '426.83',
    },
  };

  const balcaoSwitch = buildCheckoutTariffSwitch(booking, 'BALCAO');
  assert.equal(balcaoSwitch.hasPoaOption, true);
  assert.equal(balcaoSwitch.isSwitchedToPoa, true);
  assert.equal(balcaoSwitch.effectiveContractID, '55138134');
  assert.equal(balcaoSwitch.effectiveTariffType, 'POA');
  assert.equal(balcaoSwitch.effectiveZeroExcess, false);
  assert.equal(balcaoSwitch.effectiveCar.rateId, 'POA_RATE_ID');
  assert.equal(balcaoSwitch.effectiveCar.totalRateEstimateInBookingCurrency, '434.58');
  assert.equal(balcaoSwitch.effectiveBooking.paymentSplit, undefined);

  // Deve passar na trava do /api/reservas
  assert.equal(
    validateContractPaymentConsistency({
      method: 'BALCAO',
      contractID: balcaoSwitch.effectiveBooking.contractID,
      tariffType: balcaoSwitch.effectiveBooking.tariffType,
    }),
    null,
  );

  // Voltar para CREDIT / PIX restaura ETO + Franquia Zero + paymentSplit
  for (const onlineMethod of ['CREDIT', 'PIX']) {
    const onlineSwitch = buildCheckoutTariffSwitch(booking, onlineMethod);
    assert.equal(onlineSwitch.isSwitchedToPoa, false);
    assert.equal(onlineSwitch.effectiveContractID, '56935495');
    assert.equal(onlineSwitch.effectiveTariffType, 'ETO');
    assert.equal(onlineSwitch.effectiveZeroExcess, true);
    assert.equal(onlineSwitch.effectiveBooking.paymentSplit.online.subtotalBRL, 441.01);
  }
});

test('computeCheckoutSavings: calcula economia base e total completo no balcão', () => {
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
  });
  assert.equal(s.hasSavings, true);
  assert.equal(s.savingsBRL, 7.75);
  assert.equal(s.savingsPct, 2);
  assert.equal(s.poaFullBRL, 656.85);

  const noSavings = computeCheckoutSavings({
    poaOffer: {
      contractID: '57269673',
      rateId: 'R1',
      totalRateEstimate: '61.30',
      totalRateEstimateInBookingCurrency: '395.22',
      currency: 'EUR',
    },
    etoOffer: {
      contractID: '56935466',
      rateId: 'R2',
      baseTotalLocal: '62.25',
      baseTotalBRL: '401.34',
    },
  });
  assert.equal(noSavings.hasSavings, false);
  assert.equal(noSavings.savingsBRL, 0);
});
