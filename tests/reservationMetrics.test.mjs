import test from 'node:test';
import assert from 'node:assert/strict';
import { computeReservationMetrics } from '../src/lib/europcar/reservationMetrics.ts';

test('reserva de cartão cancelada preserva isPrepaid e onlinePaidBRL (não vira balcão)', () => {
  const res = {
    resNumber: '1210239250',
    status: 'CANCELLED',
    operationalStatus: 'S',
    amountInCents: 306656,
    paymentMethod: 'CREDIT',
    customerData: JSON.stringify({
      paymentMethod: 'CREDIT',
      cardLastFour: '**** **** **** 7158',
      cieloPaymentId: 'pay_123',
      booking: {
        pickupStation: 'OPOT01',
        returnStation: 'OPOT01',
        duration: 9,
        car: {
          carCategoryCode: 'CDMR',
          totalRateEstimate: '490.06',
          totalRateEstimateInBookingCurrency: '3066.56',
          currency: 'EUR',
          exchangeRate: '6.2575',
        },
        paymentSplit: {
          hasSplit: false,
          currencyLocal: 'EUR',
          totalBRL: 3066.56,
          totalLocal: 490.06,
          online: { subtotalBRL: 3066.56, subtotalLocal: 490.06, items: [] },
          counter: { subtotalBRL: 0, subtotalLocal: 0, items: [] },
        },
      },
    }),
  };

  const m = computeReservationMetrics(res);
  assert.equal(m.isCancelled, true);
  assert.equal(m.isActive, false);
  assert.equal(m.paymentMethod, 'CREDIT');
  assert.equal(m.isCreditCard, false);
  assert.equal(m.isPrepaid, true);
  assert.equal(m.onlinePaidBRL, 3066.56);
  assert.equal(m.counterDueBRL, 0);
  assert.equal(m.totalGeralBRL, 3066.56);
});

test('reserva POA/Balcão cancelada continua com isPrepaid false e valor no balcão', () => {
  const res = {
    resNumber: '1210999999',
    status: 'CANCELLED',
    operationalStatus: 'CC',
    amountInCents: 0,
    customerData: JSON.stringify({
      paymentMethod: 'BALCAO',
      booking: {
        pickupStation: 'SAOT01',
        returnStation: 'SAOT01',
        duration: 5,
        car: {
          carCategoryCode: 'ECMR',
          totalRateEstimate: '1000.00',
          totalRateEstimateInBookingCurrency: '1000.00',
          currency: 'BRL',
          exchangeRate: '1',
        },
      },
    }),
  };

  const m = computeReservationMetrics(res);
  assert.equal(m.isCancelled, true);
  assert.equal(m.isActive, false);
  assert.equal(m.paymentMethod, 'BALCAO');
  assert.equal(m.isCounter, false);
  assert.equal(m.isPrepaid, false);
  assert.equal(m.onlinePaidBRL, 0);
  assert.equal(m.counterDueBRL, 1000);
});

test('reserva de cartão ativa e reserva POA ativa não sofrem regressão', () => {
  const activeCard = computeReservationMetrics({
    resNumber: '1210000001',
    status: 'CONFIRMED_PREPAID',
    operationalStatus: 'S',
    amountInCents: 150000,
    customerData: JSON.stringify({
      paymentMethod: 'CREDIT',
      cardLastFour: '1234',
      booking: {
        pickupStation: 'FRAT01',
        returnStation: 'FRAT01',
        duration: 4,
        car: {
          totalRateEstimate: '250.00',
          totalRateEstimateInBookingCurrency: '1500.00',
          currency: 'EUR',
          exchangeRate: '6.0',
        },
      },
    }),
  });

  assert.equal(activeCard.isActive, true);
  assert.equal(activeCard.isCancelled, false);
  assert.equal(activeCard.isCreditCard, true);
  assert.equal(activeCard.isPrepaid, true);
  assert.equal(activeCard.onlinePaidBRL, 1500);
  assert.equal(activeCard.counterDueBRL, 0);

  const activePoa = computeReservationMetrics({
    resNumber: '1210000002',
    status: 'CONFIRMED_NON_PREPAID',
    operationalStatus: 'S',
    amountInCents: 0,
    customerData: JSON.stringify({
      paymentMethod: 'BALCAO',
      booking: {
        pickupStation: 'MIAT01',
        returnStation: 'MIAT01',
        duration: 3,
        car: {
          totalRateEstimate: '200.00',
          totalRateEstimateInBookingCurrency: '1200.00',
          currency: 'USD',
          exchangeRate: '6.0',
        },
      },
    }),
  });

  assert.equal(activePoa.isActive, true);
  assert.equal(activePoa.isCancelled, false);
  assert.equal(activePoa.isCounter, true);
  assert.equal(activePoa.isPrepaid, false);
  assert.equal(activePoa.onlinePaidBRL, 0);
  assert.equal(activePoa.counterDueBRL, 1200);
});
