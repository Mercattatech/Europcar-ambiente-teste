import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  extractXrsNetFromXml,
  computeDisplayMetricsFromDb,
  computeEuropcarPoaCommissionFromChargeLines,
  toPrismaXrsNetData,
  computeRealMarkupAudit,
  computeBasicRentalMarkupAndCommission,
  computeClientDiffMarkupAndCommission,
  computeNoMarkupItemsBrlFromChargeLines,
  convertLocalOrBrl,
  resolveRowPayerSplit,
  aggregatePayerListTotals,
  reconstructBreakdownFromPaymentSplit,
} from '../src/lib/commissions/xrsNetExtractor.ts';
import { resolveLiveRateToBrl } from '../src/lib/commissions/liveExchangeRates.ts';
import { computeReservationMetrics } from '../src/lib/europcar/reservationMetrics.ts';

const XML_1209163275 = `<?xml version="1.0" encoding="UTF-8"?>
<message>
  <serviceResponse returnCode="OK">
    <reservation resNumber="1209163275" carCategory="EDMR" statusCode="CO">
      <quote
        areTaxesIncluded="Y"
        bookingCurrencyOfTotalRateEstimate="BRL"
        currency="EUR"
        exchangeRate="6.412"
        isPrepaid="Y"
        isPriceSecret="Y"
        rentingCurrencyOfTotalRateEstimate="EUR"
        xrsBasePrice="212.39"
        totalRateEstimate="265.02"
        totalRateEstimateInBookingCurrency="1699.43"
        totalRateEstimateInRentingCurrency="265.02">
        <insuranceList>
          <insurance code="CDW" type="I" price="0.00" priceInBookingCurrency="0.00" excessWithPOM="1900.00" bkExcessWithPOM="12182.80" />
          <insurance code="THW" type="I" price="0.00" priceInBookingCurrency="0.00" excessWithPOM="2910.00" bkExcessWithPOM="18658.92" />
          <insurance code="RSA" descr="Roadside Assistance" type="O" price="6.00" priceInBookingCurrency="38.49" rentalPriceAI="42.02" rentalPriceInBookingCurrencyAI="269.43" />
        </insuranceList>
        <chargeList>
          <chargeLine chrgTy="00001" chrgTyDesc="BASIC RENTAL" price="200.00" priceInBookingCurrency="1282.40">
            <payer ba="73675595" />
          </chargeLine>
          <chargeLine chrgTy="00024" auxK="8" chrgTyDesc="AIRPORT SURCHARGE" price="17.23" priceInBookingCurrency="110.48">
            <payer ba="73675595" />
          </chargeLine>
          <chargeLine chrgTy="00028" auxK="73675595" chrgPct="22.00" chrgTyDesc="VAT" price="47.79" priceInBookingCurrency="306.55">
            <payer ba="73675595" />
          </chargeLine>
        </chargeList>
        <payerList>
          <payer ba="73675595" dueToPayInRentingCurrency="265.02" dueToPayInBookingCurrency="1699.43" />
        </payerList>
      </quote>
    </reservation>
  </serviceResponse>
</message>`;

test('Critério de aceite — Reserva real 1209163275 calcula Net, Markup, Total, % Markup e exclui opcional RSA', async () => {
  const extracted = await extractXrsNetFromXml(XML_1209163275, '1209163275', 'LOG_XRS');
  assert.ok(extracted);
  assert.equal(extracted.hasValidNet, true);

  // Net: EUR 212,39 | R$ 1.361,84
  assert.equal(extracted.netCurrency, 'EUR');
  assert.equal(extracted.netAmount, 212.39);
  assert.equal(extracted.netBrl, 1361.84);

  // Markup: EUR 52,63 | R$ 337,46
  assert.equal(extracted.markupAmount, 52.63);
  assert.equal(extracted.markupBrl, 337.46);

  // Total: EUR 265,02 | R$ 1.699,43
  assert.equal(extracted.totalAmount, 265.02);
  assert.equal(extracted.totalAmountBrl, 1699.43);

  // % markup sobre o net: 24,78%
  assert.equal(extracted.markupPercent, 24.78);
  assert.equal(extracted.exchangeRate, 6.412);
  assert.equal(extracted.xrsStatusCode, 'CO');

  // Opcional RSA (R$ 269,43) fica separado em optionalInsurances e NÃO altera Net, Markup ou Total
  assert.equal(extracted.breakdown.includedInsurances.length, 2);
  assert.equal(extracted.breakdown.optionalInsurances.length, 1);
  const rsa = extracted.breakdown.optionalInsurances[0];
  assert.equal(rsa.code, 'RSA');
  assert.equal(rsa.type, 'O');
  assert.equal(rsa.dailyPrice, 6.00);
  assert.equal(rsa.dailyPriceBrl, 38.49);
  assert.equal(rsa.rentalPriceAI, 42.02);
  assert.equal(rsa.rentalPriceBrlAI, 269.43);

  // Simula leitura do banco (snapshot imutável sem recalcular com câmbio do dia)
  const dbPayload = toPrismaXrsNetData(extracted);
  const display = computeDisplayMetricsFromDb(dbPayload);
  assert.equal(display.hasNet, true);
  assert.equal(display.netLocal, 212.39);
  assert.equal(display.netBrl, 1361.84);
  assert.equal(display.markupLocal, 52.63);
  assert.equal(display.markupBrl, 337.46);
  assert.equal(display.totalLocal, 265.02);
  assert.equal(display.totalBrl, 1699.43);
  assert.equal(display.markupPercent, 24.78);
});

test('Regra 4 — Não arredonda antes de calcular markup nem antes de converter pelo exchangeRate', async () => {
  // 100.004 e 125.009 têm diferença 25.005 (que se arredondado antes daria 125.01 - 100.00 = 25.01; sem arredondar dá 25.005 -> 25.01, e * 6.000 = 150.03)
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
  <message>
    <serviceResponse returnCode="OK">
      <reservation resNumber="999000111">
        <quote currency="EUR" bookingCurrencyOfTotalRateEstimate="BRL" exchangeRate="6.000" xrsBasePrice="100.004" totalRateEstimate="125.009" totalRateEstimateInBookingCurrency="750.05" />
      </reservation>
    </serviceResponse>
  </message>`;

  const extracted = await extractXrsNetFromXml(xml, '999000111', 'XRS_SEARCHBYID');
  assert.ok(extracted);
  // 125.009 - 100.004 = 25.005 -> * 6 = 150.03 (se tivesse subtraído após arredondar 125.01 - 100.00 = 25.01 * 6 = 150.06 — errado!)
  assert.equal(extracted.markupBrl, 150.03);
  assert.equal(extracted.netBrl, 600.02);
});

test('Regra 5 — Reserva antiga sem xrsBasePrice marca net indisponível e mantém null sem estimar', async () => {
  const xmlLegacy = `<?xml version="1.0" encoding="UTF-8"?>
  <message>
    <serviceResponse returnCode="OK">
      <reservation resNumber="1208543518" statusCode="CF">
        <quote currency="EUR" bookingCurrencyOfTotalRateEstimate="BRL" exchangeRate="5.8125" basePrice="186.94" totalRateEstimate="251.67" totalRateEstimateInBookingCurrency="1462.83" />
      </reservation>
    </serviceResponse>
  </message>`;

  const extracted = await extractXrsNetFromXml(xmlLegacy, '1208543518', 'LOG_XRS');
  assert.ok(extracted);
  assert.equal(extracted.hasValidNet, false);
  assert.equal(extracted.netAmount, null);
  assert.equal(extracted.markupAmount, null);
  assert.equal(extracted.netBrl, null);
  assert.equal(extracted.markupBrl, null);
  assert.equal(extracted.markupPercent, null);
  assert.equal(extracted.totalAmount, 251.67);
  assert.equal(extracted.totalAmountBrl, 1462.83);
  assert.equal(extracted.breakdown.netAvailable, false);

  const display = computeDisplayMetricsFromDb(toPrismaXrsNetData(extracted));
  assert.equal(display.hasNet, false);
  assert.equal(display.netLocal, null);
  assert.equal(display.markupLocal, null);
  assert.equal(display.markupPercent, null);
});

test('Separa chargeList, payerList (online vs balcão), equipamentos e reserva em BRL (exchangeRate ausente -> 1)', async () => {
  const xmlBrl = `<?xml version="1.0" encoding="UTF-8"?>
  <message>
    <serviceResponse returnCode="OK">
      <reservation resNumber="1209555000" statusCode="S">
        <quote currency="BRL" bookingCurrencyOfTotalRateEstimate="BRL" xrsBasePrice="400.00" totalRateEstimate="480.00" totalRateEstimateInBookingCurrency="480.00">
          <insuranceList>
            <insurance code="SNOW-IT" descr="Correntes" type="M" price="10.00" priceInBookingCurrency="10.00" rentalPriceAI="50.00" rentalPriceInBookingCurrencyAI="50.00" />
          </insuranceList>
          <equipmentList>
            <equipment code="CST" descr="Cadeira bebe" qty="1" type="O" price="20.00" priceInBookingCurrency="20.00" rentalPriceAI="60.00" rentalPriceInBookingCurrencyAI="60.00" />
          </equipmentList>
          <chargeList>
            <chargeLine chrgTy="00001" chrgTyDesc="BASIC RENTAL" price="400.00" priceInBookingCurrency="400.00"><payer ba="73675595" /></chargeLine>
            <chargeLine chrgTy="00028" chrgTyDesc="VAT" price="80.00" priceInBookingCurrency="80.00"><payer dvrName="Joao" /></chargeLine>
          </chargeList>
          <payerList>
            <payer ba="73675595" dueToPayInRentingCurrency="400.00" dueToPayInBookingCurrency="400.00" />
            <payer dvrName="Joao" dueToPayInRentingCurrency="80.00" dueToPayInBookingCurrency="80.00" />
          </payerList>
        </quote>
      </reservation>
    </serviceResponse>
  </message>`;

  const extracted = await extractXrsNetFromXml(xmlBrl, '1209555000', 'BOOK_XRS');
  assert.ok(extracted);
  assert.equal(extracted.hasValidNet, true);
  assert.equal(extracted.exchangeRate, 1);
  assert.equal(extracted.netBrl, 400);
  assert.equal(extracted.markupBrl, 80);
  assert.equal(extracted.markupPercent, 20);
  assert.equal(extracted.breakdown.onlineDueBrl, 400);
  assert.equal(extracted.breakdown.counterDueBrl, 80);
  assert.equal(extracted.breakdown.mandatoryInsurances.length, 1);
  assert.equal(extracted.breakdown.equipments.length, 1);
  assert.equal(extracted.breakdown.chargeLines.length, 2);
});

test('Auditoria Markup Real — Reserva real 1209947446 (ETO_ZERO Genebra) calcula caixa real e comissão 7,5%', () => {
  const audit = computeRealMarkupAudit({
    isPoa: false,
    tipoPagamento: 'CREDIT_CARD',
    status: 'CONFIRMED_PREPAID',
    commissionRate: 7.5,
    totalXrsBrl: 2607.74,
    onlineDueBrl: 1983.22,
    counterDueBrl: 624.52,
    cieloPaidBrl: 2127.11,
    noMarkupItemsBrl: 0,
    adminMarkupPercent: 5.5,
    couponDiscountBrl: 0,
  });

  assert.equal(audit.hasNet, true);
  assert.equal(audit.originalXrsBrl, 2607.74);
  assert.equal(audit.markupBaseBrl, 2607.74);
  assert.equal(audit.clientTotalBrl, 2751.63);
  assert.equal(audit.markupRealBrl, 143.89);
  assert.equal(audit.markupRealPercent, 5.52);
  assert.equal(audit.auditStatus, 'MATCH');
  assert.equal(audit.baseComissaoBrl, 143.89);
  assert.equal(audit.comissaoBrl, 10.79);
});

test('Auditoria Markup Real — Reserva POA/Balcão (1209950334) fica com markup R$ 0,00 e comissão R$ 0,00', () => {
  const audit = computeRealMarkupAudit({
    isPoa: true,
    tipoPagamento: 'BALCAO',
    status: 'CONFIRMED_NON_PREPAID',
    commissionRate: 7.5,
    totalXrsBrl: 6195.26,
    onlineDueBrl: null,
    counterDueBrl: 6195.26,
    cieloPaidBrl: 6195.26,
    adminMarkupPercent: 0,
  });

  assert.equal(audit.hasNet, true);
  assert.equal(audit.originalXrsBrl, 6195.26);
  assert.equal(audit.markupBaseBrl, 0);
  assert.equal(audit.markupRealBrl, 0);
  assert.equal(audit.markupRealPercent, 0);
  assert.equal(audit.auditStatus, 'POA_NO_MARKUP');
  assert.equal(audit.comissaoBrl, 0);
});

test('Auditoria Markup Real — ETO com 25% setado + cupom 5%: % pré-cupom bate 25% e comissão incide sobre markup líquido pós-cupom', () => {
  // NET XRS = 1000,00 (800 online + 200 balcao). Markup 25% = 250 -> online = 1050. Cupom 5% sobre 1050 = 52,50 -> Cielo cobrou 997,50.
  const audit = computeRealMarkupAudit({
    isPoa: false,
    tipoPagamento: 'PIX',
    status: 'CONFIRMED_PREPAID',
    commissionRate: 7.5,
    totalXrsBrl: 1000.00,
    onlineDueBrl: 800.00,
    counterDueBrl: 200.00,
    cieloPaidBrl: 997.50,
    noMarkupItemsBrl: 0,
    adminMarkupPercent: 25,
    couponDiscountBrl: 52.50,
  });

  assert.equal(audit.markupRealBrl, 197.50);
  assert.equal(audit.markupBeforeCouponBrl, 250.00);
  assert.equal(audit.markupRealPercent, 19.75);
  assert.equal(audit.markupBeforeCouponPercent, 25.00);
  assert.equal(audit.auditStatus, 'MATCH');
  assert.equal(audit.comissaoBrl, 14.81); // 197.50 * 7.5% = 14.8125 -> 14.81
});

test('Auditoria Markup Real — Exclui SNOW-IT (0% margem) da base onde o markup aplicou e comprova % exato', () => {
  const noMarkupBrl = computeNoMarkupItemsBrlFromChargeLines([
    { chrgTy: '00001', auxK: '', chrgTyDesc: 'BASIC RENTAL', chrgPct: null, price: 50.95, priceInBookingCurrency: 319.48, payerSide: 'online', businessAccount: '73675595', dvrName: null },
    { chrgTy: '00024', auxK: '8', chrgTyDesc: 'AIRPORT SURCHARGE', chrgPct: 5, price: 2.55, priceInBookingCurrency: 15.99, payerSide: 'online', businessAccount: '73675595', dvrName: null },
    { chrgTy: '00028', auxK: '73675595', chrgPct: 22, chrgTyDesc: 'VAT', price: 11.77, priceInBookingCurrency: 73.80, payerSide: 'online', businessAccount: '73675595', dvrName: null },
    { chrgTy: '00700', auxK: 'SNOW-IT', chrgTyDesc: 'SNOW CHAINS ITALY', chrgPct: null, price: 24.00, priceInBookingCurrency: 150.49, payerSide: 'counter', businessAccount: null, dvrName: 'Driver' },
    { chrgTy: '00028', auxK: '', chrgTyDesc: 'VAT', chrgPct: 22, price: 5.28, priceInBookingCurrency: 33.11, payerSide: 'counter', businessAccount: null, dvrName: 'Driver' },
  ], false);

  assert.equal(noMarkupBrl, 183.60);

  // Total XRS = 592,87 | Base tributavel = 409,27 | 25% markup sobre 409,27 = 102,32 | Cielo = 511,59
  const audit = computeRealMarkupAudit({
    isPoa: false,
    tipoPagamento: 'CREDIT_CARD',
    status: 'CONFIRMED_PREPAID',
    commissionRate: 7.5,
    totalXrsBrl: 592.87,
    onlineDueBrl: 409.27,
    counterDueBrl: 183.60,
    cieloPaidBrl: 511.59,
    noMarkupItemsBrl: noMarkupBrl,
    adminMarkupPercent: 25,
    couponDiscountBrl: 0,
  });

  assert.equal(audit.markupBaseBrl, 409.27);
  assert.equal(audit.markupRealBrl, 102.32);
  assert.equal(audit.markupRealPercent, 25.00);
  assert.equal(audit.auditStatus, 'MATCH');
  assert.equal(audit.divergenceReasonCode, 'NONE');
});

test('Auditoria Markup Real — Explica divergência ONLINE_ONLY_MARKUP na reserva real 1209860939', () => {
  // BA Online = 730,19; Balcão = 183,60; Cielo = 912,74; Markup Real = 182,55 (25% exato sobre 730,19)
  const audit = computeRealMarkupAudit({
    isPoa: false,
    tipoPagamento: 'CREDIT_CARD',
    status: 'CONFIRMED_PREPAID',
    commissionRate: 7.5,
    totalXrsBrl: 913.79,
    onlineDueBrl: 730.19,
    counterDueBrl: 183.60,
    cieloPaidBrl: 912.74,
    noMarkupItemsBrl: 0,
    adminMarkupPercent: 25,
    couponDiscountBrl: 0,
  });

  assert.equal(audit.markupRealBrl, 182.55);
  assert.equal(audit.markupRealPercent, 19.98);
  assert.equal(audit.auditStatus, 'DIVERGENT');
  assert.equal(audit.divergenceReasonCode, 'ONLINE_ONLY_MARKUP');
  assert.ok(audit.divergenceShortLabel?.includes('Online'));
  assert.ok(audit.divergenceExplanation?.includes('730,19'));
});

test('Auditoria Markup Real — Explica divergência EXTRAS_OR_SNOW_ZERO e HIGHER_THAN_SET_MARKUP', () => {
  const lowerWithExtras = computeRealMarkupAudit({
    isPoa: false,
    tipoPagamento: 'CREDIT_CARD',
    status: 'CONFIRMED_PREPAID',
    commissionRate: 7.5,
    totalXrsBrl: 2607.74,
    onlineDueBrl: 1983.22,
    counterDueBrl: 624.52,
    cieloPaidBrl: 2127.11,
    noMarkupItemsBrl: 603.75,
    adminMarkupPercent: 30,
    couponDiscountBrl: 0,
  });
  assert.equal(lowerWithExtras.auditStatus, 'DIVERGENT');
  assert.equal(lowerWithExtras.divergenceReasonCode, 'EXTRAS_OR_SNOW_ZERO');

  const higher = computeRealMarkupAudit({
    isPoa: false,
    tipoPagamento: 'CREDIT_CARD',
    status: 'CONFIRMED_PREPAID',
    commissionRate: 7.5,
    totalXrsBrl: 1000.00,
    onlineDueBrl: 1000.00,
    counterDueBrl: 0,
    cieloPaidBrl: 1300.00,
    noMarkupItemsBrl: 0,
    adminMarkupPercent: 25,
    couponDiscountBrl: 0,
  });
  assert.equal(higher.auditStatus, 'DIVERGENT');
  assert.equal(higher.divergenceReasonCode, 'HIGHER_THAN_SET_MARKUP');
});

test('Comissão Europcar Brasil POA — 10% somente sobre Basic Rental (00001) na reserva real 1209972538', () => {
  const poaChargeLines = [
    { chrgTy: '00028', auxK: '', chrgTyDesc: 'VAT', chrgPct: 16, price: 81.05, priceInBookingCurrency: 521.79, payerSide: 'counter', businessAccount: null, dvrName: 'Driver' },
    { chrgTy: '00024', auxK: '', chrgTyDesc: 'Airport Surcharge', chrgPct: null, price: 66.72, priceInBookingCurrency: 425.34, payerSide: 'counter', businessAccount: null, dvrName: 'Driver' },
    { chrgTy: '00684', auxK: 'PREMIUM', chrgTyDesc: 'PREMIUM PROTECTION PACKAGE', chrgPct: null, price: 134.95, priceInBookingCurrency: 860.30, payerSide: 'counter', businessAccount: null, dvrName: 'Driver' },
    { chrgTy: '00005', auxK: '', chrgTyDesc: 'Basic Rental-Discount', chrgPct: null, price: -77.47, priceInBookingCurrency: -493.87, payerSide: 'counter', businessAccount: null, dvrName: 'Driver' },
    { chrgTy: '00048', auxK: '', chrgTyDesc: 'Basic Rental-Free Miles', chrgPct: null, price: 0, priceInBookingCurrency: 0, payerSide: 'counter', businessAccount: null, dvrName: 'Driver' },
    { chrgTy: '00001', auxK: '', chrgTyDesc: 'Basic Rental', chrgPct: null, price: 387.35, priceInBookingCurrency: 2469.35, payerSide: 'counter', businessAccount: null, dvrName: 'Driver' },
  ];

  // 1. POA Sold (S): Europcar recebe 10% de Basic Rental (EUR 387,35 / R$ 2.469,35); usuário recebe R$ 0,00
  const sold = computeEuropcarPoaCommissionFromChargeLines({
    isPoa: true,
    status: 'CONFIRMED_NON_PREPAID',
    operationalStatus: 'S',
    chargeLines: poaChargeLines,
    exchangeRate: 6.374979,
    currency: 'EUR',
  });
  assert.equal(sold.hasBasicRental, true);
  assert.equal(sold.eligibleForCommission, true);
  assert.equal(sold.basicRentalLocal, 387.35);
  assert.equal(sold.basicRentalBrl, 2469.35);
  assert.equal(sold.basicRentalDiscountBrl, -493.87);
  assert.equal(sold.europcarPoaCommissionLocal, 38.74);
  assert.equal(sold.europcarPoaCommissionBrl, 246.94);

  const userPoaAudit = computeRealMarkupAudit({
    isPoa: true,
    tipoPagamento: 'BALCAO',
    status: 'CONFIRMED_NON_PREPAID',
    commissionRate: 7.5,
    totalXrsBrl: 3782.91,
    onlineDueBrl: 0,
    counterDueBrl: 3782.91,
    cieloPaidBrl: 0,
  });
  assert.equal(userPoaAudit.comissaoBrl, 0);

  // 2. POA Cancelada (CC) ou No-Show (NS) não gera comissão
  const cancelled = computeEuropcarPoaCommissionFromChargeLines({
    isPoa: true,
    status: 'CANCELLED',
    operationalStatus: 'CC',
    chargeLines: poaChargeLines,
    exchangeRate: 6.374979,
    currency: 'EUR',
  });
  assert.equal(cancelled.eligibleForCommission, false);
  assert.equal(cancelled.europcarPoaCommissionBrl, 0);

  // 3. ETO nunca gera comissão Europcar POA
  const eto = computeEuropcarPoaCommissionFromChargeLines({
    isPoa: false,
    status: 'CONFIRMED_PREPAID',
    operationalStatus: 'S',
    chargeLines: poaChargeLines,
    exchangeRate: 6.374979,
    currency: 'EUR',
  });
  assert.equal(eto.eligibleForCommission, false);
  assert.equal(eto.europcarPoaCommissionBrl, 0);
});

test('Câmbio atual (ao vivo) recalcula ZAR e EUR sem usar câmbio congelado', async () => {
  // Reserva em ZAR originalmente emitida a 0.331, recalculada com câmbio atual 0.35
  const displayZar = computeDisplayMetricsFromDb(
    {
      netAmount: 1000,
      netCurrency: 'ZAR',
      markupAmount: 200,
      exchangeRate: 0.331,
      totalAmount: 1200,
      totalAmountBrl: 397.2,
      xrsQuoteBreakdown: {
        quoteRaw: {
          xrsBasePrice: '1000.00',
          totalRateEstimate: '1200.00',
          totalRateEstimateInBookingCurrency: '397.20',
          currency: 'ZAR',
          exchangeRate: '0.331',
        },
      },
    },
    { liveExchangeRate: 0.35 }
  );
  assert.equal(displayZar.exchangeRate, 0.35);
  assert.equal(displayZar.netBrl, 350.0);
  assert.equal(displayZar.markupBrl, 70.0);
  assert.equal(displayZar.totalBrl, 420.0);

  // Reserva real 1209163275 em EUR recalculada com câmbio atual 6.50 (sobrescrevendo 6.412)
  const extracted = await extractXrsNetFromXml(XML_1209163275, '1209163275', 'LOG_XRS');
  assert.ok(extracted);
  const displayLiveEur = computeDisplayMetricsFromDb(toPrismaXrsNetData(extracted), { liveExchangeRate: 6.5 });
  assert.equal(displayLiveEur.exchangeRate, 6.5);
  assert.equal(displayLiveEur.netBrl, 1380.54);
  assert.equal(displayLiveEur.markupBrl, 342.1);
  assert.equal(displayLiveEur.totalBrl, 1722.63);
});

test('Comissão POA 10% e itens 0% usam câmbio atual quando useLiveExchangeRate=true', () => {
  const poaChargeLinesZar = [
    {
      chrgTy: '00001',
      auxK: '',
      chrgTyDesc: 'Basic Rental',
      chrgPct: null,
      price: 2000,
      priceInBookingCurrency: 662, // valor congelado em 0.331
      payerSide: 'counter',
      businessAccount: null,
      dvrName: 'AUGUSTO',
    },
    {
      chrgTy: '00700',
      auxK: '',
      chrgTyDesc: 'Snow Chains',
      chrgPct: null,
      price: 100,
      priceInBookingCurrency: 33.1,
      payerSide: 'counter',
      businessAccount: null,
      dvrName: 'AUGUSTO',
    },
  ];

  const poaLive = computeEuropcarPoaCommissionFromChargeLines({
    isPoa: true,
    status: 'CONFIRMED_NON_PREPAID',
    operationalStatus: 'S',
    chargeLines: poaChargeLinesZar,
    exchangeRate: 0.35,
    currency: 'ZAR',
    useLiveExchangeRate: true,
  });
  // 2000 * 0.35 = 700.00 BRL -> 10% = 70.00 BRL
  assert.equal(poaLive.basicRentalBrl, 700);
  assert.equal(poaLive.europcarPoaCommissionBrl, 70);

  const noMarkupLive = computeNoMarkupItemsBrlFromChargeLines(poaChargeLinesZar, false, {
    liveExchangeRate: 0.35,
    currency: 'ZAR',
  });
  assert.equal(noMarkupLive, 35);

  assert.equal(convertLocalOrBrl(100, 33.1, 'ZAR', 0.35), 35);
  assert.equal(convertLocalOrBrl(100, 100, 'BRL', 6.5), 100);
});

test('resolveLiveRateToBrl resolve BRL=1, moedas ao vivo e fallback', () => {
  const snap = {
    baseCurrency: 'BRL',
    ratesToBrl: { BRL: 1, ZAR: 0.35, EUR: 6.5 },
    source: 'OPEN_ER_API',
    updatedAt: '2026-12-14T19:00:00.000Z',
  };
  assert.deepEqual(resolveLiveRateToBrl('BRL', snap, 1), { rate: 1, isLive: true });
  assert.deepEqual(resolveLiveRateToBrl('ZAR', snap, 0.331), { rate: 0.35, isLive: true });
  assert.deepEqual(resolveLiveRateToBrl('MXN', snap, 0.29), { rate: 0.29, isLive: false });
});

test('computeReservationMetrics não multiplica rentalPriceInBookingCurrencyAI por exchangeRate em ONEWAY ZAR', () => {
  const res = {
    status: 'CONFIRMED_NON_PREPAID',
    operationalStatus: 'S',
    amountInCents: 0,
  };
  const cd = {
    paymentMethod: 'BALCAO',
    booking: {
      pickupStation: 'CPT01',
      returnStation: 'JNB01',
      car: {
        currency: 'ZAR',
        exchangeRate: '0.331',
        totalRateEstimate: '5000.00',
        totalRateEstimateInBookingCurrency: '1655.00',
      },
      quoteInsurances: [
        {
          code: 'ONEWAY',
          descr: 'One Way Fee',
          type: 'M',
          price: '1648.61',
          rentalPriceAI: '1648.61',
          rentalPriceInBookingCurrencyAI: '545.69',
        },
      ],
    },
  };
  const m = computeReservationMetrics(res, cd);
  assert.equal(m.currencyLocal, 'ZAR');
  assert.equal(m.isOneWay, true);
  assert.equal(m.oneWayFeeBRL, 545.69);
  assert.equal(m.oneWayFeeEUR, 1648.61);
});

test('computeBasicRentalMarkupAndCommission calcula Basic Rental (00001) × % Setado e Comissão Editável (caso James Joab 1210047291)', () => {
  const poaEtoLines = [
    {
      chrgTy: '00001',
      auxK: '',
      chrgTyDesc: 'Basic Rental',
      chrgPct: null,
      price: 163.04,
      priceInBookingCurrency: 1116.71,
      payerSide: 'online',
      businessAccount: '73675595',
      dvrName: null,
    },
    {
      chrgTy: '00017',
      auxK: '00017',
      chrgTyDesc: 'One-Way Charge',
      chrgPct: null,
      price: 25.0,
      priceInBookingCurrency: 171.23,
      payerSide: 'counter',
      businessAccount: null,
      dvrName: 'James Joab',
    },
  ];

  // Basic Rental CHF 163,04 convertido pelo câmbio atual 6,6626 = R$ 1.086,27
  const poaCom = computeEuropcarPoaCommissionFromChargeLines({
    isPoa: false,
    status: 'CONFIRMED_PREPAID',
    operationalStatus: 'S',
    chargeLines: poaEtoLines,
    exchangeRate: 6.6626,
    currency: 'CHF',
    useLiveExchangeRate: true,
  });
  assert.equal(poaCom.basicRentalLocal, 163.04);
  assert.equal(poaCom.basicRentalBrl, 1086.27);

  // Regra ETO: Base = Basic Rental (1086.27), Markup Real = Basic Rental * 25% (271.57), Comissão 7.5% = 20.37
  const eto75 = computeBasicRentalMarkupAndCommission({
    isPoa: false,
    tipoPagamento: 'CREDIT_CARD',
    status: 'CONFIRMED_PREPAID',
    basicRentalBrl: poaCom.basicRentalBrl,
    adminMarkupPercent: 25,
    commissionRate: 7.5,
  });
  assert.equal(eto75.baseMarkupBrl, 1086.27);
  assert.equal(eto75.markupSetadoPercent, 25);
  assert.equal(eto75.markupRealBrl, 271.57);
  assert.equal(eto75.baseComissaoBrl, 271.57);
  assert.equal(eto75.comissaoBrl, 20.37);

  // Recálculo com percentual editado para 10% -> R$ 27,16
  const eto10 = computeBasicRentalMarkupAndCommission({
    isPoa: false,
    tipoPagamento: 'CREDIT_CARD',
    status: 'CONFIRMED_PREPAID',
    basicRentalBrl: poaCom.basicRentalBrl,
    adminMarkupPercent: 25,
    commissionRate: 10,
  });
  assert.equal(eto10.comissaoBrl, 27.16);

  // Regra POA: exibe Basic Rental (432.00), mas Markup Real = 0, % Setado = 0, Comissão ETO = 0
  const poaRes = computeBasicRentalMarkupAndCommission({
    isPoa: true,
    tipoPagamento: 'BALCAO',
    status: 'CONFIRMED_NON_PREPAID',
    basicRentalBrl: 432.0,
    adminMarkupPercent: 25,
    commissionRate: 7.5,
  });
  assert.equal(poaRes.baseMarkupBrl, 432.0);
  assert.equal(poaRes.markupSetadoPercent, 0);
  assert.equal(poaRes.markupRealBrl, 0);
  assert.equal(poaRes.comissaoBrl, 0);
});

test('resolveRowPayerSplit converte BA e Balcão pelo câmbio ao vivo (reserva real 1209740991)', () => {
  const split = resolveRowPayerSplit({
    payers: [
      { side: 'online', businessAccount: '73675595', dvrName: null, dueLocal: 859.95, dueBrl: 5368.17 },
      { side: 'counter', businessAccount: null, dvrName: 'Clarice', dueLocal: 373.95, dueBrl: 2334.35 },
    ],
    chargeLines: [],
    onlineDueLocal: 859.95,
    counterDueLocal: 373.95,
    onlineDueBrl: 5368.17,
    counterDueBrl: 2334.35,
    currency: 'EUR',
    liveExchangeRate: 6.1773,
  });

  assert.equal(split.businessAccount, '73675595');
  assert.equal(split.onlineDueLocal, 859.95);
  assert.equal(split.counterDueLocal, 373.95);
  assert.equal(split.onlineDueBrl, 5312.17);
  assert.equal(split.counterDueBrl, 2310.0);
});

test('aggregatePayerListTotals soma por moeda e por Conta Empresarial (BA)', () => {
  const { payerByCurrency, payerByBa } = aggregatePayerListTotals([
    {
      netCurrency: 'EUR',
      businessAccount: '73675595',
      onlineDueLocal: 859.95,
      onlineDueBrl: 5312.17,
      counterDueLocal: 373.95,
      counterDueBrl: 2310.0,
    },
    {
      netCurrency: 'EUR',
      businessAccount: '73804373',
      onlineDueLocal: 100.0,
      onlineDueBrl: 617.73,
      counterDueLocal: 0,
      counterDueBrl: 0,
    },
    {
      netCurrency: 'CHF',
      businessAccount: '73675595',
      onlineDueLocal: 176.25,
      onlineDueBrl: 1174.28,
      counterDueLocal: 27.03,
      counterDueBrl: 180.09,
    },
    {
      netCurrency: 'BRL',
      businessAccount: null,
      onlineDueLocal: 0,
      onlineDueBrl: 0,
      counterDueLocal: 432.0,
      counterDueBrl: 432.0,
    },
  ]);

  assert.equal(payerByCurrency.length, 3);
  const eur = payerByCurrency.find((c) => c.currency === 'EUR');
  assert.ok(eur);
  assert.equal(eur.count, 2);
  assert.equal(eur.onlineLocal, 959.95);
  assert.equal(eur.onlineBrl, 5929.9);
  assert.equal(eur.counterLocal, 373.95);
  assert.equal(eur.counterBrl, 2310.0);

  const chf = payerByCurrency.find((c) => c.currency === 'CHF');
  assert.ok(chf);
  assert.equal(chf.onlineLocal, 176.25);
  assert.equal(chf.counterLocal, 27.03);

  const brl = payerByCurrency.find((c) => c.currency === 'BRL');
  assert.ok(brl);
  assert.equal(brl.counterLocal, 432.0);
  assert.equal(brl.counterBrl, 432.0);

  assert.equal(payerByBa.length, 3);
  assert.equal(payerByBa[0].businessAccount, '73675595');
  assert.equal(payerByBa[0].currency, 'EUR');
  assert.equal(payerByBa[0].totalLocal, 859.95);
  assert.equal(payerByBa[0].totalBrl, 5312.17);
});

test('reconstructBreakdownFromPaymentSplit recupera Basic Rental NET, extras 0%, BA e Balcão em ZAR (caso 1209790765)', () => {
  // Simula paymentSplit salvo no checkout (online com 25% markup sobre pacote base + extra GPS 0%)
  const paymentSplit = {
    onlineMarkupPercent: 25,
    online: {
      payerListLocal: 3180.0,
      payerListBRL: 1052.58,
      netSubtotalLocal: 3180.0,
      netSubtotalBRL: 1052.58,
      subtotalLocal: 3930.0, // 3000 * 1.25 + 180 extra = 3930
      subtotalBRL: 1300.83, // 993 * 1.25 + 59.58 extra = 1300.83
      lines: [
        {
          chrgTy: '00001',
          auxK: '',
          originalDesc: 'Basic Rental',
          label: 'Diárias do veículo',
          mapped: true,
          side: 'online',
          priceLocal: 2500.0, // 2000 NET * 1.25
          priceBRL: 827.5, // 662 NET * 1.25
        },
        {
          chrgTy: '00028',
          auxK: '',
          originalDesc: 'VAT',
          label: 'Impostos',
          mapped: true,
          side: 'online',
          priceLocal: 1250.0, // 1000 NET * 1.25
          priceBRL: 413.75, // 331 NET * 1.25
        },
        {
          chrgTy: 'GPS',
          auxK: 'GPS',
          originalDesc: 'GPS Navigation',
          label: 'GPS',
          mapped: true,
          side: 'online',
          priceLocal: 180.0, // extra 0%
          priceBRL: 59.58, // extra 0%
        },
      ],
    },
    counter: {
      payerListLocal: 950.0,
      payerListBRL: 314.45,
      netSubtotalLocal: 950.0,
      netSubtotalBRL: 314.45,
      lines: [
        {
          chrgTy: '00017',
          auxK: '',
          originalDesc: 'One-Way Charge',
          label: 'Taxa de retorno',
          mapped: true,
          side: 'counter',
          priceLocal: 950.0,
          priceBRL: 314.45,
        },
      ],
    },
  };

  const recovered = reconstructBreakdownFromPaymentSplit({
    paymentSplit,
    contractID: '56935466',
    isZeroExcess: false,
    customerName: 'AUGUSTO TESTE',
  });

  assert.equal(recovered.onlineDueLocal, 3180.0);
  assert.equal(recovered.counterDueLocal, 950.0);
  assert.equal(recovered.payers.length, 2);
  assert.equal(recovered.payers[0].businessAccount, '73675595');
  assert.equal(recovered.payers[0].dueLocal, 3180.0);
  assert.equal(recovered.payers[1].dueLocal, 950.0);

  const basicLine = recovered.chargeLines.find((l) => l.chrgTy === '00001');
  assert.ok(basicLine);
  assert.equal(basicLine.price, 2000.0);
  assert.equal(basicLine.priceInBookingCurrency, 662.0);
  assert.equal(basicLine.businessAccount, '73675595');

  const gpsLine = recovered.chargeLines.find((l) => l.chrgTy === 'GPS');
  assert.ok(gpsLine);
  assert.equal(gpsLine.price, 180.0);
  assert.equal(gpsLine.priceInBookingCurrency, 59.58);

  const counterLine = recovered.chargeLines.find((l) => l.chrgTy === '00017');
  assert.ok(counterLine);
  assert.equal(counterLine.payerSide, 'counter');
  assert.equal(counterLine.price, 950.0);
});

test('computeClientDiffMarkupAndCommission usa Markup Real = Valor Cliente - Valor Original NET no câmbio XML (caso 1210218466)', () => {
  // Reserva real 1210218466 (Luiz Puppin, ETO, Cartão, câmbio XML 6.311222)
  const audit = computeRealMarkupAudit({
    isPoa: false,
    tipoPagamento: 'CREDIT_CARD',
    status: 'CONFIRMED_PREPAID',
    commissionRate: 7.5,
    totalXrsBrl: 451.5,
    onlineDueBrl: 381.64,
    counterDueBrl: 69.87, // 11.07 * 6.311222 (TOL + VAT no câmbio do XML)
    cieloPaidBrl: 477.04,
    adminMarkupPercent: 25,
  });

  assert.equal(audit.originalXrsBrl, 451.5);
  assert.equal(audit.clientTotalBrl, 546.91);

  const eto = computeClientDiffMarkupAndCommission({
    isPoa: false,
    tipoPagamento: 'CREDIT_CARD',
    status: 'CONFIRMED_PREPAID',
    originalXrsBrl: audit.originalXrsBrl,
    clientTotalBrl: audit.clientTotalBrl,
    basicRentalBrl: 269.8,
    adminMarkupPercent: 25,
    commissionRate: 7.5,
  });

  assert.equal(eto.markupRealBrl, 95.41); // 546.91 - 451.50
  assert.equal(eto.geraComissao, true);
  assert.equal(eto.baseComissaoBrl, 95.41);
  assert.equal(eto.comissaoBrl, 7.16); // 95.41 * 7.5%

  // POA sempre markup R$ 0,00 e comissão R$ 0,00
  const poa = computeClientDiffMarkupAndCommission({
    isPoa: true,
    tipoPagamento: 'BALCAO',
    status: 'CONFIRMED_NON_PREPAID',
    originalXrsBrl: 2230.21,
    clientTotalBrl: 2230.21,
    basicRentalBrl: 1442.08,
    adminMarkupPercent: 0,
    commissionRate: 7.5,
  });
  assert.equal(poa.markupRealBrl, 0);
  assert.equal(poa.geraComissao, false);
  assert.equal(poa.baseComissaoBrl, 0);
  assert.equal(poa.comissaoBrl, 0);

  // Diferença negativa preserva Markup Real negativo, mas comissão tem piso zero
  const neg = computeClientDiffMarkupAndCommission({
    isPoa: false,
    tipoPagamento: 'CREDIT_CARD',
    status: 'CONFIRMED_PREPAID',
    originalXrsBrl: 500.0,
    clientTotalBrl: 480.0,
    basicRentalBrl: 300.0,
    adminMarkupPercent: 25,
    commissionRate: 7.5,
  });
  assert.equal(neg.markupRealBrl, -20.0);
  assert.equal(neg.baseComissaoBrl, 0);
  assert.equal(neg.comissaoBrl, 0);
});

test('computeEuropcarPoaCommissionFromChargeLines exclui CANCELLED_GREENWAY e ON_REQUEST_REJECTED', () => {
  const chargeLines = [
    {
      chrgTy: '00001',
      chrgTyDesc: 'Basic Rental',
      price: 100,
      priceInBookingCurrency: 600,
    },
  ];

  for (const status of ['CANCELLED_GREENWAY', 'ON_REQUEST_REJECTED']) {
    const res = computeEuropcarPoaCommissionFromChargeLines({
      isPoa: true,
      status,
      operationalStatus: 'S',
      chargeLines,
      exchangeRate: 6,
      currency: 'EUR',
      useLiveExchangeRate: false,
    });
    assert.equal(res.eligibleForCommission, false, `status ${status} não deve ser elegível`);
    assert.equal(res.europcarPoaCommissionBrl, 0, `status ${status} deve ter comissão 0`);
  }
});
