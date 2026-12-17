/**
 * Testes automatizados da infraestrutura de Tracking, Conversões, LGPD,
 * Deduplicação Persistente, Meta CAPI, GA4 MP e Segurança Anti-Skimmer.
 *
 * Rodar: npm run test:tracking
 * Zero chamadas de rede reais, zero pagamentos reais, zero reservas reais.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  getOfficialGtmContainerId,
  isProtectedCheckoutRoute,
  OFFICIAL_GTM_CONTAINER_ID,
  OFFICIAL_META_PIXEL_ID,
  OFFICIAL_OPENAI_ADS_PIXEL_ID,
  shouldInjectSsrGtm,
} from '../src/lib/tracking/config.ts';
import {
  canDispatchForDestination,
  createConsentState,
  getDefaultRestrictiveConsent,
  parseConsentFromCookieHeader,
  parseConsentState,
  toGoogleConsentModeV2,
} from '../src/lib/tracking/consent.ts';
import {
  buildFbcFromFbclid,
  extractTouchFromSearchParams,
  mergeAttributionPayload,
  sanitizeUrlForAttribution,
} from '../src/lib/tracking/attribution.ts';
import {
  makeAbandonmentEventId,
  makeCheckoutEventId,
  makeOutboxDedupeKey,
  makePurchaseEventId,
  makeReservationEventId,
  signConversionToken,
  verifyConversionToken,
} from '../src/lib/tracking/eventId.ts';
import {
  BROWSER_GTM_RESERVATION_DESTINATION,
  EUROPCAR_RESERVATION_CONFIRMED_EVENT,
  evaluateEuropcarReservationConfirmed,
  makeEuropcarReservationEventId,
} from '../src/lib/tracking/reservationConfirmedEvent.ts';
import {
  evaluatePurchaseEligibility,
  hashEmailForCapi,
  hashPhoneForCapi,
  sanitizePayloadForStorage,
} from '../src/lib/tracking/validation.ts';
import { buildMetaCapiPayload, sendMetaCapiEvent } from '../src/lib/tracking/metaCapi.ts';
import { buildGa4MeasurementPayload, sendGa4MeasurementEvent } from '../src/lib/tracking/google.ts';
import { buildOpenAiAdsOrderCreatedPayload } from '../src/lib/tracking/openaiAds.ts';
import {
  dispatchCancellationOrRefund,
  dispatchReservationOutcome,
  dispatchTrackingEvent,
  processPendingOutbox,
} from '../src/lib/tracking/dispatcher.ts';

function createMemoryOutboxStore() {
  const rows = [];
  let seq = 1;
  return {
    rows,
    async findByDedupeKey(dedupeKey) {
      return rows.find((r) => r.dedupeKey === dedupeKey) || null;
    },
    async create(data) {
      if (rows.some((r) => r.dedupeKey === data.dedupeKey)) {
        const err = new Error('Unique violation');
        err.code = 'P2002';
        throw err;
      }
      const row = { id: `outbox_${seq++}`, createdAt: new Date(), ...data };
      rows.push(row);
      return row;
    },
    async update(id, data) {
      const idx = rows.findIndex((r) => r.id === id);
      if (idx >= 0) rows[idx] = { ...rows[idx], ...data };
      return rows[idx];
    },
    async findDueRetries(limit) {
      const now = Date.now();
      return rows
        .filter((r) => ['PENDING', 'FAILED'].includes(r.status) && r.nextRetryAt && r.nextRetryAt.getTime() <= now)
        .slice(0, limit);
    },
  };
}

function makeActiveTestConfig(overrides = {}) {
  return {
    trackingEnabled: true,
    dryRun: false,
    metaCapiEnabled: true,
    metaPixelId: OFFICIAL_META_PIXEL_ID,
    metaCapiAccessToken: 'test-capi-token-placeholder',
    metaGraphApiVersion: 'v22.0',
    metaTestEventCode: '',
    googleTrackingEnabled: true,
    ga4MeasurementId: 'G-TEST123456',
    ga4ApiSecret: 'test-ga4-secret',
    countCounterAsPurchase: false,
    forceSandbox: false,
    httpTimeoutMs: 5000,
    ...overrides,
  };
}

const ACCEPTED_CONSENT = createConsentState({ analytics: true, marketing: true, source: 'banner' });
const REJECTED_CONSENT = createConsentState({ analytics: false, marketing: false, source: 'banner' });

function makeMockFetch(status = 200, jsonBody = { events_received: 1 }) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init, body: init?.body ? JSON.parse(init.body) : null });
    return {
      ok: status >= 200 && status < 300,
      status,
      async text() {
        return JSON.stringify(jsonBody);
      },
    };
  };
  return { calls, fetchImpl };
}

test('1 & 2. Checkout iniciado (InitiateCheckout) dispara 1x e recarregar/repetir deduplica', async () => {
  const store = createMemoryOutboxStore();
  const { calls, fetchImpl } = makeMockFetch(200);
  const config = makeActiveTestConfig();
  const event = {
    eventName: 'InitiateCheckout',
    eventId: makeCheckoutEventId('journey_abc'),
    journeyId: 'journey_abc',
    isSandbox: false,
    consent: ACCEPTED_CONSENT,
    commerce: { value: 1200, currency: 'BRL', contentIds: ['ECMN'] },
  };

  const r1 = await dispatchTrackingEvent(event, { store, config, fetchImpl });
  const r2 = await dispatchTrackingEvent(event, { store, config, fetchImpl });

  assert.equal(r1.filter((i) => i.status === 'SENT').length, 2);
  assert.equal(r2.every((i) => i.status === 'DUPLICATE'), true);
  assert.equal(calls.length, 2); // 1 Meta + 1 GA4 apenas
});

test('3. Cartão com pagamento capturado (Status 2) dispara 1 Purchase com valor verificado', async () => {
  const store = createMemoryOutboxStore();
  const { calls, fetchImpl } = makeMockFetch(200);
  const config = makeActiveTestConfig();

  const out = await dispatchReservationOutcome(
    {
      resNumber: '1209990001',
      merchantOrderId: 'ORD1700000000001',
      paymentMethod: 'CREDIT',
      cieloPaymentStatus: 2,
      reservationStatus: 'CONFIRMED_PREPAID',
      amountInCents: 132718,
      isSandbox: false,
      consent: ACCEPTED_CONSENT,
      bookingData: { pickupStation: 'FLRT01', stationCountry: 'IT', car: { carCategoryCode: 'SGAR' } },
      customerData: { email: 'Cliente@Exemplo.com', nome: 'João', sobrenome: 'Silva' },
    },
    { store, config, fetchImpl }
  );

  assert.equal(out.eligibility.eligibleForPurchase, true);
  assert.equal(out.eligibility.attributedRevenueBRL, 1327.18);
  const sentPurchases = store.rows.filter((r) => r.eventName === 'Purchase' && r.status === 'SENT');
  assert.equal(sentPurchases.length, 2); // Meta CAPI + GA4 MP
  assert.equal(sentPurchases[0].eventId, 'purchase:ORD1700000000001');
  assert.equal(calls.length, 4); // 2 ReservationConfirmed + 2 Purchase
});

test('4 & 5. Cartão recusado (Status 3) não gera nada; cartão apenas autorizado (Status 1) NÃO gera Purchase', () => {
  const declined = evaluatePurchaseEligibility({
    paymentMethod: 'CREDIT',
    cieloPaymentStatus: 3,
    reservationStatus: 'FAILED',
    amountInCents: 50000,
    isSandbox: false,
  });
  assert.equal(declined.eligibleForPurchase, false);
  assert.equal(declined.eligibleForReservationConfirmed, false);

  const authorizedOnly = evaluatePurchaseEligibility({
    paymentMethod: 'CREDIT',
    cieloPaymentStatus: 1,
    reservationStatus: 'CONFIRMED_PREPAID',
    amountInCents: 50000,
    isSandbox: false,
  });
  assert.equal(authorizedOnly.eligibleForPurchase, false);
  assert.equal(authorizedOnly.eligibleForReservationConfirmed, true);
  assert.equal(authorizedOnly.reason, 'PAYMENT_AUTHORIZED_NOT_CAPTURED');
});

test('6, 7 & 8. PIX pendente não gera Purchase; PIX confirmado gera 1x e polling/cron concorrente deduplicam', async () => {
  const pending = evaluatePurchaseEligibility({
    paymentMethod: 'PIX',
    cieloPaymentStatus: 12,
    reservationStatus: 'PENDING_PIX',
    amountInCents: 99000,
    isSandbox: false,
  });
  assert.equal(pending.eligibleForPurchase, false);

  const store = createMemoryOutboxStore();
  const { calls, fetchImpl } = makeMockFetch(200);
  const config = makeActiveTestConfig();

  const pixConfirmedParams = {
    resNumber: '1209990002',
    merchantOrderId: 'ORD1700000000002',
    paymentMethod: 'PIX',
    cieloPaymentStatus: 2,
    reservationStatus: 'CONFIRMED_PREPAID',
    amountInCents: 99000,
    isSandbox: false,
    consent: ACCEPTED_CONSENT,
    bookingData: { pickupStation: 'GRU', stationCountry: 'BR' },
  };

  // Simula polling (/api/reservas/pix-status) + cron (/api/cron/sync-pix) + segunda consulta
  const first = await dispatchReservationOutcome(pixConfirmedParams, { store, config, fetchImpl });
  const second = await dispatchReservationOutcome(pixConfirmedParams, { store, config, fetchImpl });

  assert.equal(first.eligibility.eligibleForPurchase, true);
  assert.equal(store.rows.filter((r) => r.eventName === 'Purchase' && r.status === 'SENT').length, 2);
  assert.equal(second.dispatched.every((d) => d.status === 'DUPLICATE'), true);
  assert.equal(calls.length, 4);
});

test('9. Reserva no balcão (BALCAO) gera apenas ReservationConfirmed e zero receita antecipada por padrão', async () => {
  const store = createMemoryOutboxStore();
  const { fetchImpl } = makeMockFetch(200);
  const config = makeActiveTestConfig();

  const out = await dispatchReservationOutcome(
    {
      resNumber: '1209990003',
      merchantOrderId: 'ORD1700000000003',
      paymentMethod: 'BALCAO',
      reservationStatus: 'CONFIRMED_NON_PREPAID',
      amountInCents: 185000,
      isSandbox: false,
      consent: ACCEPTED_CONSENT,
    },
    { store, config, fetchImpl }
  );

  assert.equal(out.eligibility.eligibleForPurchase, false);
  assert.equal(out.eligibility.eligibleForReservationConfirmed, true);
  assert.equal(out.eligibility.onlinePaidBRL, 0);
  assert.equal(out.eligibility.counterDueBRL, 1850);
  assert.equal(store.rows.some((r) => r.eventName === 'Purchase'), false);
  assert.equal(store.rows.filter((r) => r.eventName === 'ReservationConfirmed' && r.status === 'SENT').length, 2);
});

test('10. Transação sandbox é excluída de Purchase e registrada como SKIPPED (SANDBOX_EXCLUDED)', async () => {
  const store = createMemoryOutboxStore();
  const { calls, fetchImpl } = makeMockFetch(200);
  const config = makeActiveTestConfig();

  const out = await dispatchReservationOutcome(
    {
      resNumber: '1209990004',
      merchantOrderId: 'ORD1700000000004',
      paymentMethod: 'CREDIT',
      cieloPaymentStatus: 2,
      reservationStatus: 'CONFIRMED_PREPAID',
      amountInCents: 50000,
      isSandbox: true,
      consent: ACCEPTED_CONSENT,
    },
    { store, config, fetchImpl }
  );

  assert.equal(out.eligibility.eligibleForPurchase, false);
  assert.equal(out.eligibility.reason, 'SANDBOX_TRANSACTION');
  assert.equal(calls.length, 0);
  assert.equal(store.rows.every((r) => r.status === 'SKIPPED' && r.skipReason === 'SANDBOX_EXCLUDED'), true);
});

test('11 & 12. URL /obrigado manipulada não verifica sem token HMAC e assinatura bloqueia adulteração', () => {
  const tk = signConversionToken({ resNumber: '1209990005', merchantOrderId: 'ORD1700000000005' });
  const ok = verifyConversionToken(tk, '1209990005');
  assert.equal(ok.valid, true);
  assert.equal(ok.merchantOrderId, 'ORD1700000000005');

  // Adulteração de número de reserva ou ausência de token
  assert.equal(verifyConversionToken(tk, '9999999999').valid, false);
  assert.equal(verifyConversionToken('', '1209990005').valid, false);
  assert.equal(verifyConversionToken('tampered.token', '1209990005').valid, false);
});

test('13 & 14 & 15. Abandono após 30 min tem ID estável por episódio e compra posterior registra Purchase normalmente', async () => {
  const store = createMemoryOutboxStore();
  const { fetchImpl } = makeMockFetch(200);
  const config = makeActiveTestConfig();

  const abId = makeAbandonmentEventId('journey_xyz', 1);
  assert.equal(abId, 'abandonment:journey_xyz:1');

  const ab1 = await dispatchTrackingEvent(
    {
      eventName: 'CheckoutAbandoned',
      eventId: abId,
      journeyId: 'journey_xyz',
      isSandbox: false,
      consent: ACCEPTED_CONSENT,
      commerce: { value: 890, currency: 'BRL', abandonedStep: 4 },
    },
    { store, config, fetchImpl }
  );
  const ab2 = await dispatchTrackingEvent(
    {
      eventName: 'CheckoutAbandoned',
      eventId: abId,
      journeyId: 'journey_xyz',
      isSandbox: false,
      consent: ACCEPTED_CONSENT,
      commerce: { value: 890, currency: 'BRL', abandonedStep: 4 },
    },
    { store, config, fetchImpl }
  );

  assert.equal(ab1.every((r) => r.status === 'SENT'), true);
  assert.equal(ab2.every((r) => r.status === 'DUPLICATE'), true);

  // Cliente reativa jornada e conclui compra depois
  const purchase = await dispatchReservationOutcome(
    {
      resNumber: '1209990006',
      merchantOrderId: 'ORD1700000000006',
      journeyId: 'journey_xyz',
      paymentMethod: 'CREDIT',
      cieloPaymentStatus: 2,
      reservationStatus: 'CONFIRMED_PREPAID',
      amountInCents: 89000,
      isSandbox: false,
      consent: ACCEPTED_CONSENT,
    },
    { store, config, fetchImpl }
  );
  assert.equal(purchase.eligibility.eligibleForPurchase, true);
  assert.equal(store.rows.filter((r) => r.eventName === 'Purchase' && r.status === 'SENT').length, 2);
});

test('16 & 17. Consentimento inicial restritivo, rejeitado ou revogado bloqueia envios Meta e GA4 e gera Consent Mode v2 denied', async () => {
  const def = getDefaultRestrictiveConsent();
  assert.equal(def.decided, false);
  assert.equal(def.analytics, false);
  assert.equal(def.marketing, false);

  const gcmDenied = toGoogleConsentModeV2(REJECTED_CONSENT);
  assert.deepEqual(gcmDenied, {
    ad_storage: 'denied',
    analytics_storage: 'denied',
    ad_user_data: 'denied',
    ad_personalization: 'denied',
    functionality_storage: 'granted',
    security_storage: 'granted',
  });

  const analyticsOnly = createConsentState({ analytics: true, marketing: false, source: 'preferences' });
  assert.equal(canDispatchForDestination(analyticsOnly, 'GA4_MP').allowed, true);
  assert.equal(canDispatchForDestination(analyticsOnly, 'META_CAPI').allowed, false);

  const parsedHeader = parseConsentFromCookieHeader('europcar_cookie_consent=rejected; other=1');
  assert.equal(parsedHeader.decided, true);
  assert.equal(parsedHeader.marketing, false);

  const store = createMemoryOutboxStore();
  const { calls, fetchImpl } = makeMockFetch(200);
  const config = makeActiveTestConfig();

  const res = await dispatchTrackingEvent(
    {
      eventName: 'Purchase',
      eventId: makePurchaseEventId('ORD_NO_CONSENT'),
      isSandbox: false,
      consent: REJECTED_CONSENT,
      commerce: { value: 1000, currency: 'BRL' },
    },
    { store, config, fetchImpl }
  );

  assert.equal(calls.length, 0);
  assert.equal(res.every((r) => r.status === 'SKIPPED'), true);
});

test('18 & 19. API Meta ou Google indisponível/500 não derruba o checkout e agenda retry com backoff', async () => {
  const store = createMemoryOutboxStore();
  const { fetchImpl: failFetch } = makeMockFetch(500, { error: { message: 'Internal Server Error' } });
  const config = makeActiveTestConfig();

  const out = await dispatchReservationOutcome(
    {
      resNumber: '1209990007',
      merchantOrderId: 'ORD1700000000007',
      paymentMethod: 'CREDIT',
      cieloPaymentStatus: 2,
      reservationStatus: 'CONFIRMED_PREPAID',
      amountInCents: 65000,
      isSandbox: false,
      consent: ACCEPTED_CONSENT,
    },
    { store, config, fetchImpl: failFetch }
  );

  // Não lançou exceção e registrou retry na outbox
  assert.equal(out.eligibility.eligibleForPurchase, true);
  const failedRows = store.rows.filter((r) => r.status === 'FAILED');
  assert.equal(failedRows.length, 4);
  assert.ok(failedRows.every((r) => r.nextRetryAt instanceof Date));

  // Simula recuperação da API no worker de retry
  for (const r of store.rows) r.nextRetryAt = new Date(Date.now() - 1000);
  const { fetchImpl: okFetch } = makeMockFetch(200, { events_received: 1 });
  const retried = await processPendingOutbox(10, { store, config, fetchImpl: okFetch });
  assert.equal(retried.processed, 4);
  assert.equal(retried.sent, 4);
});

test('20. Proteção anti-skimmer nas rotas /checkout, /pagar, /pix-retry e /painel e isolamento SPA', () => {
  assert.equal(isProtectedCheckoutRoute('/checkout'), true);
  assert.equal(isProtectedCheckoutRoute('/pagar/abc'), true);
  assert.equal(isProtectedCheckoutRoute('/pix-retry/ORD123'), true);
  assert.equal(isProtectedCheckoutRoute('/painel/tags'), true);
  assert.equal(isProtectedCheckoutRoute('/reservation/vehicles'), false);
  assert.equal(isProtectedCheckoutRoute('/obrigado'), false);

  const googleTagsSrc = fs.readFileSync(new URL('../src/components/GoogleTags.tsx', import.meta.url), 'utf8');
  assert.ok(googleTagsSrc.includes('isProtectedCheckoutRoute'));
  assert.ok(googleTagsSrc.includes('window.location.replace'));
  assert.ok(!googleTagsSrc.includes('fbq('));
});

test('21 & 22. Reserva internacional com Payment Split não duplica balcão na receita online', () => {
  const splitEval = evaluatePurchaseEligibility({
    paymentMethod: 'CREDIT',
    cieloPaymentStatus: 2,
    reservationStatus: 'CONFIRMED_PREPAID',
    amountInCents: 113311,
    paymentSplit: {
      online: { subtotalBRL: 1133.11 },
      counter: { subtotalBRL: 194.07 },
      totalPackageBRL: 1327.18,
    },
    isSandbox: false,
  });

  assert.equal(splitEval.eligibleForPurchase, true);
  assert.equal(splitEval.onlinePaidBRL, 1133.11);
  assert.equal(splitEval.counterDueBRL, 194.07);
  assert.equal(splitEval.grossReservationBRL, 1327.18);
  assert.equal(splitEval.attributedRevenueBRL, 1133.11); // nunca 1327.18 nem 2460.29!
});

test('23. Cancelamento e Reembolso disparam ReservationCancelled e RefundConfirmed com Event IDs distintos', async () => {
  const store = createMemoryOutboxStore();
  const { fetchImpl } = makeMockFetch(200);
  const config = makeActiveTestConfig();

  const cancelOut = await dispatchCancellationOrRefund(
    {
      type: 'ReservationCancelled',
      resNumber: '1209990008',
      transactionId: 'ORD1700000000008',
      valueBRL: 700,
      isSandbox: false,
      consent: ACCEPTED_CONSENT,
    },
    { store, config, fetchImpl }
  );

  const refundOut = await dispatchCancellationOrRefund(
    {
      type: 'RefundConfirmed',
      resNumber: '1209990008',
      transactionId: 'ORD1700000000008',
      paymentId: 'pay-uuid-888',
      valueBRL: 700,
      isSandbox: false,
      consent: ACCEPTED_CONSENT,
    },
    { store, config, fetchImpl }
  );

  assert.equal(cancelOut.every((r) => r.status === 'SENT'), true);
  assert.equal(refundOut.every((r) => r.status === 'SENT'), true);
  assert.notEqual(cancelOut[0].eventId, refundOut[0].eventId);
});

test('Meta CAPI SHA-256 hashing, unhashed _fbp/_fbc, sanitização de PII e preservação First-Touch Attribution', async () => {
  // Hashing Meta oficial
  assert.equal(hashEmailForCapi('  Teste@Europcar.COM.BR '), hashEmailForCapi('teste@europcar.com.br'));
  assert.equal(hashPhoneForCapi('(11) 99999-8888'), hashPhoneForCapi('+5511999998888'));

  // Payload Meta CAPI
  const capiPayload = buildMetaCapiPayload(
    {
      eventName: 'Purchase',
      eventId: 'purchase:ORD1',
      isSandbox: false,
      consent: ACCEPTED_CONSENT,
      attribution: {
        fbp: 'fb.1.1700000000.123456',
        fbc: buildFbcFromFbclid('IwAR_TEST_CLICK', 1700000000000),
      },
      userData: {
        email: 'Cliente@Europcar.com.br',
        phone: '+55 11 98765-4321',
        clientIpAddress: '200.100.50.25',
        clientUserAgent: 'Mozilla/5.0',
      },
      commerce: { value: 999.5, currency: 'BRL', transactionId: 'ORD1', contentIds: ['ECMN'] },
    },
    makeActiveTestConfig({ metaTestEventCode: 'TEST12345' })
  );

  const ev = capiPayload.data[0];
  assert.equal(ev.event_name, 'Purchase');
  assert.equal(ev.event_id, 'purchase:ORD1');
  assert.equal(ev.user_data.em[0].length, 64);
  assert.equal(ev.user_data.ph[0].length, 64);
  assert.equal(ev.user_data.fbp, 'fb.1.1700000000.123456');
  assert.ok(ev.user_data.fbc.startsWith('fb.1.'));
  assert.equal(capiPayload.test_event_code, 'TEST12345');

  // Dry-run nunca faz fetch real
  let fetched = false;
  const dryRes = await sendMetaCapiEvent(
    { eventName: 'Purchase', eventId: 'purchase:DRY', isSandbox: false, consent: ACCEPTED_CONSENT },
    { config: makeActiveTestConfig({ dryRun: true }), fetchImpl: async () => { fetched = true; throw new Error('Should not fetch'); } }
  );
  const dryGa = await sendGa4MeasurementEvent(
    { eventName: 'Purchase', eventId: 'purchase:DRY', isSandbox: false, consent: ACCEPTED_CONSENT },
    { config: makeActiveTestConfig({ dryRun: true }), fetchImpl: async () => { fetched = true; throw new Error('Should not fetch'); } }
  );
  assert.equal(fetched, false);
  assert.equal(dryRes.dryRun, true);
  assert.equal(dryGa.dryRun, true);

  // Sanitização de PII / tokens / URLs
  const redacted = sanitizePayloadForStorage({ email: 'a@b.com', cpf: '123', cvv: '999', safe: 'ok' });
  assert.equal(redacted.email, '[REDACTED]');
  assert.equal(redacted.cpf, '[REDACTED]');
  assert.equal(redacted.cvv, '[REDACTED]');
  assert.equal(redacted.safe, 'ok');

  const cleanUrl = sanitizeUrlForAttribution('https://www.europcar.com.br/obrigado?res=123&tk=secret&utm_source=google');
  assert.equal(cleanUrl, 'https://www.europcar.com.br/obrigado?utm_source=google');

  // First touch preservado contra tráfego direto
  const t1 = { utm_source: 'google', utm_campaign: 'brand', gclid: 'GCLID_1', capturedAt: '2026-12-01T10:00:00Z' };
  const t2Direct = { landing_page: 'https://www.europcar.com.br/', capturedAt: '2026-12-02T10:00:00Z' };
  const merged = mergeAttributionPayload({ firstTouch: t1, lastTouch: t1 }, t2Direct);
  assert.equal(merged.firstTouch.utm_source, 'google');
  assert.equal(merged.lastTouch.utm_source, 'google'); // tráfego direto não sobrescreveu campanha
});

test('24. Verificação Search Console via GTM SSR: presente em páginas públicas, <noscript> após <body> e bloqueado no checkout/painel', () => {
  assert.equal(getOfficialGtmContainerId(), OFFICIAL_GTM_CONTAINER_ID);
  assert.equal(shouldInjectSsrGtm('/'), true);
  assert.equal(shouldInjectSsrGtm('/frota'), true);
  assert.equal(shouldInjectSsrGtm('/obrigado'), true);
  assert.equal(shouldInjectSsrGtm('/checkout'), false);
  assert.equal(shouldInjectSsrGtm('/pagar/token123'), false);
  assert.equal(shouldInjectSsrGtm('/pix-retry/ORD123'), false);
  assert.equal(shouldInjectSsrGtm('/painel/tags'), false);
  assert.equal(shouldInjectSsrGtm('/api/reservas'), false);
  assert.equal(shouldInjectSsrGtm(''), false);
  assert.equal(shouldInjectSsrGtm('/', 'INVALID_ID'), false);

  const layoutSrc = fs.readFileSync(new URL('../src/app/layout.tsx', import.meta.url), 'utf8');
  assert.ok(layoutSrc.includes('data-europcar-consent-default="true"'));
  assert.ok(layoutSrc.includes('data-gtm-id={gtmId}'));
  const bodyIdx = layoutSrc.indexOf('<body');
  const noscriptIdx = layoutSrc.indexOf('<noscript>');
  const authIdx = layoutSrc.indexOf('<AuthProvider>');
  assert.ok(bodyIdx > -1 && noscriptIdx > bodyIdx && noscriptIdx < authIdx, '<noscript> deve ficar imediatamente após <body>');

  const googleTagsSrc = fs.readFileSync(new URL('../src/components/GoogleTags.tsx', import.meta.url), 'utf8');
  assert.ok(googleTagsSrc.includes('data-gtm-id="${gtmId}"'), 'GoogleTags deve deduplicar GTM SSR');
});

test('25. europcar_reservation_confirmed online (Cartão/PIX) envia ID estável, minor unit inteira, moeda e zero PII', () => {
  const creditOk = evaluateEuropcarReservationConfirmed({
    reservationId: '1209991111',
    paymentMethod: 'CREDIT',
    reservationStatus: 'CONFIRMED_PREPAID',
    operationalStatus: 'S',
    cieloPaymentStatus: 2,
    amountMinor: 74672,
    currency: 'brl',
    isSandbox: false,
  });

  assert.equal(creditOk.eligible, true);
  assert.equal(creditOk.reason, 'ONLINE_CONFIRMED_WITH_VALUE');
  assert.equal(creditOk.eventId, 'reserva_1209991111');
  assert.equal(makeEuropcarReservationEventId('1209991111'), 'reserva_1209991111');
  assert.deepEqual(creditOk.payload, {
    event: EUROPCAR_RESERVATION_CONFIRMED_EVENT,
    reservation_id: '1209991111',
    reservation_value_minor: 74672,
    reservation_currency: 'BRL',
  });
  assert.deepEqual(Object.keys(creditOk.payload).sort(), [
    'event',
    'reservation_currency',
    'reservation_id',
    'reservation_value_minor',
  ]);

  const pixOk = evaluateEuropcarReservationConfirmed({
    reservationId: '1209991112',
    paymentMethod: 'PIX',
    reservationStatus: 'CONFIRMED_PREPAID',
    operationalStatus: 'S',
    cieloPaymentStatus: 2,
    amountMinor: 15000,
    currency: 'EUR',
  });
  assert.equal(pixOk.eligible, true);
  assert.deepEqual(pixOk.payload, {
    event: 'europcar_reservation_confirmed',
    reservation_id: '1209991112',
    reservation_value_minor: 15000,
    reservation_currency: 'EUR',
  });
});

test('26. europcar_reservation_confirmed omite valor e moeda se faltarem ou forem inválidos', () => {
  const missingVal = evaluateEuropcarReservationConfirmed({
    reservationId: '1209991113',
    paymentMethod: 'CREDIT',
    reservationStatus: 'CONFIRMED_PREPAID',
    cieloPaymentStatus: 2,
    amountMinor: 0,
    currency: 'BRL',
  });
  assert.equal(missingVal.eligible, true);
  assert.equal(missingVal.reason, 'ONLINE_CONFIRMED_WITHOUT_TRUSTED_VALUE');
  assert.deepEqual(missingVal.payload, {
    event: 'europcar_reservation_confirmed',
    reservation_id: '1209991113',
  });

  const floatVal = evaluateEuropcarReservationConfirmed({
    reservationId: '1209991114',
    paymentMethod: 'PIX',
    reservationStatus: 'CONFIRMED_PREPAID',
    cieloPaymentStatus: 2,
    amountMinor: 746.72,
    currency: 'BRL',
  });
  assert.equal(floatVal.eligible, true);
  assert.equal('reservation_value_minor' in floatVal.payload, false);
  assert.equal('reservation_currency' in floatVal.payload, false);

  const badCurrency = evaluateEuropcarReservationConfirmed({
    reservationId: '1209991115',
    paymentMethod: 'CREDIT',
    reservationStatus: 'CONFIRMED_PREPAID',
    cieloPaymentStatus: 2,
    amountMinor: 74672,
    currency: '',
  });
  assert.equal(badCurrency.eligible, true);
  assert.equal('reservation_value_minor' in badCurrency.payload, false);
  assert.equal('reservation_currency' in badCurrency.payload, false);
});

test('27. europcar_reservation_confirmed balcão (BALCAO) omite valor/moeda (não é receita recebida)', () => {
  const balcaoOk = evaluateEuropcarReservationConfirmed({
    reservationId: '1209991116',
    paymentMethod: 'BALCAO',
    reservationStatus: 'CONFIRMED_NON_PREPAID',
    operationalStatus: 'S',
    amountMinor: 120000,
    currency: 'BRL',
  });
  assert.equal(balcaoOk.eligible, true);
  assert.equal(balcaoOk.reason, 'COUNTER_CONFIRMED_NO_RECEIVED_REVENUE');
  assert.equal(balcaoOk.eventId, 'reserva_1209991116');
  assert.deepEqual(balcaoOk.payload, {
    event: 'europcar_reservation_confirmed',
    reservation_id: '1209991116',
  });
});

test('28. europcar_reservation_confirmed bloqueia pendentes, autorizadas sem captura e canceladas', () => {
  const pendingPix = evaluateEuropcarReservationConfirmed({
    reservationId: '1209991117',
    paymentMethod: 'PIX',
    reservationStatus: 'PENDING_PIX',
    amountMinor: 50000,
    currency: 'BRL',
  });
  assert.equal(pendingPix.eligible, false);
  assert.equal(pendingPix.reason, 'RESERVATION_PENDING');

  const onReq = evaluateEuropcarReservationConfirmed({
    reservationId: '1209991118',
    paymentMethod: 'BALCAO',
    reservationStatus: 'ON_REQUEST',
    operationalStatus: 'R',
  });
  assert.equal(onReq.eligible, false);
  assert.equal(onReq.reason, 'RESERVATION_PENDING');

  const authOnly = evaluateEuropcarReservationConfirmed({
    reservationId: '1209991119',
    paymentMethod: 'CREDIT',
    reservationStatus: 'CONFIRMED_PREPAID',
    cieloPaymentStatus: 1,
    amountMinor: 50000,
    currency: 'BRL',
  });
  assert.equal(authOnly.eligible, false);
  assert.equal(authOnly.reason, 'PAYMENT_AUTHORIZED_NOT_CAPTURED');

  for (const st of ['CANCELLED', 'CANCELLED_GREENWAY', 'ON_REQUEST_REJECTED']) {
    const cancelled = evaluateEuropcarReservationConfirmed({
      reservationId: '1209991120',
      paymentMethod: 'CREDIT',
      reservationStatus: st,
      amountMinor: 50000,
      currency: 'BRL',
    });
    assert.equal(cancelled.eligible, false);
    assert.equal(cancelled.reason, 'RESERVATION_CANCELLED_OR_REJECTED');
  }

  for (const op of ['CC', 'CP', 'TD', 'NS']) {
    const cancelledOp = evaluateEuropcarReservationConfirmed({
      reservationId: '1209991121',
      paymentMethod: 'BALCAO',
      reservationStatus: 'CONFIRMED_NON_PREPAID',
      operationalStatus: op,
    });
    assert.equal(cancelledOp.eligible, false);
    assert.equal(cancelledOp.reason, 'RESERVATION_CANCELLED_OR_REJECTED');
  }

  const declined = evaluateEuropcarReservationConfirmed({
    reservationId: '1209991122',
    paymentMethod: 'CREDIT',
    reservationStatus: 'CONFIRMED_PREPAID',
    cieloPaymentStatus: 3,
    amountMinor: 50000,
    currency: 'BRL',
  });
  assert.equal(declined.eligible, false);
  assert.equal(declined.reason, 'PAYMENT_NOT_CONFIRMED');
});

test('29. Sandbox em homologação vs produção e isolamento de dedupeKey', () => {
  const prodBlocked = evaluateEuropcarReservationConfirmed({
    reservationId: '1209991123',
    paymentMethod: 'CREDIT',
    reservationStatus: 'CONFIRMED_PREPAID',
    cieloPaymentStatus: 2,
    amountMinor: 50000,
    currency: 'BRL',
    isSandbox: true,
    allowSandbox: false,
  });
  assert.equal(prodBlocked.eligible, false);
  assert.equal(prodBlocked.reason, 'SANDBOX_BLOCKED_IN_PRODUCTION');

  const homologAllowed = evaluateEuropcarReservationConfirmed({
    reservationId: '1209991123',
    paymentMethod: 'CREDIT',
    reservationStatus: 'CONFIRMED_PREPAID',
    cieloPaymentStatus: 2,
    amountMinor: 50000,
    currency: 'BRL',
    isSandbox: true,
    allowSandbox: true,
  });
  assert.equal(homologAllowed.eligible, true);

  // Tags antigas continuam bloqueando sandbox intactas
  const legacyPurchase = evaluatePurchaseEligibility({
    paymentMethod: 'CREDIT',
    cieloPaymentStatus: 2,
    reservationStatus: 'CONFIRMED_PREPAID',
    amountInCents: 50000,
    isSandbox: true,
  });
  assert.equal(legacyPurchase.eligibleForPurchase, false);
  assert.equal(legacyPurchase.reason, 'SANDBOX_TRANSACTION');

  // Chaves de deduplicação totalmente isoladas entre tags existentes e evento europcar_reservation_confirmed
  const gtmDedupe = makeOutboxDedupeKey(
    BROWSER_GTM_RESERVATION_DESTINATION,
    EUROPCAR_RESERVATION_CONFIRMED_EVENT,
    'reserva_1209991123'
  );
  const purchaseDedupe = makeOutboxDedupeKey(
    'BROWSER_VERIFIED',
    'Purchase',
    'purchase:ORD1209991123'
  );
  assert.equal(gtmDedupe, 'BROWSER_GTM_RESERVATION:europcar_reservation_confirmed:reserva_1209991123');
  assert.notEqual(gtmDedupe, purchaseDedupe);
});

test('30. buildOpenAiAdsOrderCreatedPayload gera payload oficial order_created sem PII para Online e Balcão', () => {
  const onlinePayload = buildOpenAiAdsOrderCreatedPayload({
    eventId: 'reserva_1209740991',
    timestampMs: 1718000000000,
    oppref: 'oppref_click_abc',
    amountMinor: 74672,
    currency: 'brl',
    itemId: 'EDMR',
    validateOnly: false,
  });

  assert.equal(onlinePayload.validate_only, false);
  assert.equal(onlinePayload.events.length, 1);
  assert.deepEqual(onlinePayload.events[0], {
    id: 'reserva_1209740991',
    type: 'order_created',
    timestamp_ms: 1718000000000,
    source_url: 'https://www.europcar.com.br/obrigado',
    action_source: 'web',
    oppref: 'oppref_click_abc',
    data: {
      type: 'contents',
      amount: 74672,
      currency: 'BRL',
      contents: [
        {
          id: 'EDMR',
          quantity: 1,
          item_price: 74672,
        },
      ],
    },
  });
  assert.equal('user' in onlinePayload.events[0], false);

  const counterPayload = buildOpenAiAdsOrderCreatedPayload({
    eventId: 'reserva_1209740992',
    timestampMs: 1718000000001,
    amountMinor: null,
    currency: null,
  });
  assert.deepEqual(counterPayload.events[0].data, { type: 'contents' });
});

test('31. dispatchReservationOutcome envia OPENAI_ADS_CAPI no sucesso online (e deduplica), balcão sem valor, e bloqueia pendente/sem consentimento', async () => {
  const store = createMemoryOutboxStore();
  const { calls, fetchImpl } = makeMockFetch(200, { events_received: 1 });
  const config = makeActiveTestConfig({
    metaCapiEnabled: false,
    googleTrackingEnabled: false,
    openaiAdsEnabled: true,
    openaiAdsPixelId: OFFICIAL_OPENAI_ADS_PIXEL_ID,
    openaiAdsApiKey: 'test-openai-ads-key',
    openaiAdsValidateOnly: false,
  });

  // 1) Cartão capturado -> envia POST para bzr.openai.com/v1/events?pid=HvjVQZJcYtxDj9pUCpSrLm
  const onlineRes = await dispatchReservationOutcome(
    {
      resNumber: '1209993001',
      merchantOrderId: 'ORD3001',
      paymentMethod: 'CREDIT',
      cieloPaymentStatus: 2,
      reservationStatus: 'CONFIRMED_PREPAID',
      operationalStatus: 'S',
      amountInCents: 74672,
      isSandbox: false,
      bookingData: { car: { carCategoryCode: 'ECMN' } },
      customerData: { email: 'cliente@exemplo.com', nome: 'Maria', telefone: '11999990000' },
      consent: ACCEPTED_CONSENT,
      attribution: { lastTouch: { oppref: 'oppref_xyz_1', capturedAt: '2026-12-17T10:00:00Z' } },
    },
    { store, config, fetchImpl }
  );

  const oaCall = calls.find((c) => c.url.includes('bzr.openai.com'));
  assert.ok(oaCall);
  assert.equal(oaCall.url, `https://bzr.openai.com/v1/events?pid=${OFFICIAL_OPENAI_ADS_PIXEL_ID}`);
  assert.equal(oaCall.init.headers.Authorization, 'Bearer test-openai-ads-key');
  assert.equal(oaCall.body.validate_only, false);
  assert.equal(oaCall.body.events[0].id, 'reserva_1209993001');
  assert.equal(oaCall.body.events[0].type, 'order_created');
  assert.equal(oaCall.body.events[0].oppref, 'oppref_xyz_1');
  assert.equal(oaCall.body.events[0].data.amount, 74672);
  assert.equal(oaCall.body.events[0].data.currency, 'BRL');
  assert.equal(JSON.stringify(oaCall.body).includes('cliente@exemplo.com'), false);
  assert.equal(
    onlineRes.dispatched.some((d) => d.destination === 'OPENAI_ADS_CAPI' && d.status === 'SENT'),
    true
  );

  // Deduplicação na segunda tentativa
  const dupRes = await dispatchReservationOutcome(
    {
      resNumber: '1209993001',
      merchantOrderId: 'ORD3001',
      paymentMethod: 'CREDIT',
      cieloPaymentStatus: 2,
      reservationStatus: 'CONFIRMED_PREPAID',
      operationalStatus: 'S',
      amountInCents: 74672,
      isSandbox: false,
      consent: ACCEPTED_CONSENT,
    },
    { store, config, fetchImpl }
  );
  assert.equal(calls.length, 1);
  assert.equal(
    dupRes.dispatched.some((d) => d.destination === 'OPENAI_ADS_CAPI' && d.status === 'DUPLICATE'),
    true
  );

  // 2) Balcão confirmado -> envia order_created sem amount/currency
  await dispatchReservationOutcome(
    {
      resNumber: '1209993002',
      merchantOrderId: 'ORD3002',
      paymentMethod: 'BALCAO',
      reservationStatus: 'CONFIRMED_NON_PREPAID',
      operationalStatus: 'S',
      amountInCents: 89000,
      isSandbox: false,
      consent: ACCEPTED_CONSENT,
    },
    { store, config, fetchImpl }
  );
  assert.equal(calls.length, 2);
  assert.equal(calls[1].body.events[0].id, 'reserva_1209993002');
  assert.deepEqual(calls[1].body.events[0].data, { type: 'contents' });

  // 3) Pendente (PENDING_PIX) e consentimento negado -> NÃO envia fetch
  await dispatchReservationOutcome(
    {
      resNumber: '1209993003',
      merchantOrderId: 'ORD3003',
      paymentMethod: 'PIX',
      reservationStatus: 'PENDING_PIX',
      amountInCents: 50000,
      isSandbox: false,
      consent: ACCEPTED_CONSENT,
    },
    { store, config, fetchImpl }
  );
  const deniedOut = await dispatchReservationOutcome(
    {
      resNumber: '1209993004',
      merchantOrderId: 'ORD3004',
      paymentMethod: 'CREDIT',
      cieloPaymentStatus: 2,
      reservationStatus: 'CONFIRMED_PREPAID',
      amountInCents: 50000,
      isSandbox: false,
      consent: REJECTED_CONSENT,
    },
    { store, config, fetchImpl }
  );
  assert.equal(calls.length, 2);
  assert.equal(
    deniedOut.dispatched.some((d) => d.destination === 'OPENAI_ADS_CAPI' && d.status === 'SKIPPED'),
    true
  );
});

test('32. Retry de OPENAI_ADS_CAPI via processPendingOutbox após erro 500', async () => {
  const store = createMemoryOutboxStore();
  const { fetchImpl: failFetch } = makeMockFetch(500, { error: 'Temporary failure' });
  const { calls: okCalls, fetchImpl: okFetch } = makeMockFetch(200, { ok: true });
  const config = makeActiveTestConfig({
    metaCapiEnabled: false,
    googleTrackingEnabled: false,
    openaiAdsEnabled: true,
    openaiAdsPixelId: OFFICIAL_OPENAI_ADS_PIXEL_ID,
    openaiAdsApiKey: 'test-openai-ads-key',
    openaiAdsValidateOnly: false,
  });

  const out = await dispatchReservationOutcome(
    {
      resNumber: '1209993005',
      merchantOrderId: 'ORD3005',
      paymentMethod: 'PIX',
      cieloPaymentStatus: 2,
      reservationStatus: 'CONFIRMED_PREPAID',
      operationalStatus: 'S',
      amountInCents: 61500,
      isSandbox: false,
      consent: ACCEPTED_CONSENT,
    },
    { store, config, fetchImpl: failFetch }
  );
  assert.equal(out.dispatched.some((d) => d.destination === 'OPENAI_ADS_CAPI' && d.status === 'FAILED'), true);
  const failedRow = store.rows.find((r) => r.destination === 'OPENAI_ADS_CAPI');
  assert.ok(failedRow?.nextRetryAt);
  failedRow.nextRetryAt = new Date(Date.now() - 1000);

  const retried = await processPendingOutbox(10, { store, config, fetchImpl: okFetch });
  assert.equal(retried.sent, 1);
  assert.equal(okCalls.length, 1);
  assert.equal(okCalls[0].body.events[0].id, 'reserva_1209993005');
  assert.equal(okCalls[0].body.events[0].data.amount, 61500);
});

test('33. Attribution captura oppref da URL para atribuição do ChatGPT Ads', () => {
  const touch = extractTouchFromSearchParams(
    new URLSearchParams('utm_source=chatgpt&oppref=openai_click_9988'),
    { landingPage: 'https://www.europcar.com.br/?utm_source=chatgpt&oppref=openai_click_9988' }
  );
  assert.equal(touch.oppref, 'openai_click_9988');
  assert.equal(touch.utm_source, 'chatgpt');
});
