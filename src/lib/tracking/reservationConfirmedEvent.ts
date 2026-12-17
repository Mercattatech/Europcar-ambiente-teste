export const EUROPCAR_RESERVATION_CONFIRMED_EVENT = 'europcar_reservation_confirmed' as const;
export const BROWSER_GTM_RESERVATION_DESTINATION = 'BROWSER_GTM_RESERVATION' as const;

export interface EuropcarReservationConfirmedPayload {
  event: typeof EUROPCAR_RESERVATION_CONFIRMED_EVENT;
  reservation_id: string;
  reservation_value_minor?: number;
  reservation_currency?: string;
}

export interface EvaluateEuropcarReservationConfirmedInput {
  reservationId?: string | null;
  paymentMethod?: string | null;
  reservationStatus?: string | null;
  operationalStatus?: string | null;
  cieloPaymentStatus?: number | null;
  /** Valor inteiro na unidade menor da moeda (ex.: 74672 para R$ 746,72) */
  amountMinor?: number | null;
  /** Código ISO 4217 da moeda (ex.: 'BRL', 'EUR') */
  currency?: string | null;
  isSandbox?: boolean;
  allowSandbox?: boolean;
}

export interface EvaluateEuropcarReservationConfirmedResult {
  eligible: boolean;
  reason: string;
  eventId: string | null;
  payload: EuropcarReservationConfirmedPayload | null;
}

const CANCELLED_STATUSES = new Set([
  'CANCELLED',
  'CANCELLED_GREENWAY',
  'ON_REQUEST_REJECTED',
  'REFUNDED',
  'FAILED',
  'DECLINED',
  'EXPIRED',
]);

const CANCELLED_OP_STATUSES = new Set(['CC', 'CP', 'TD', 'NS']);

const PENDING_STATUSES = new Set([
  'PENDING',
  'PENDING_PIX',
  'PENDING_PAYMENT',
  'AWAITING_PAYMENT',
  'ON_REQUEST',
]);

const CONFIRMED_STATUSES = new Set([
  'CONFIRMED',
  'CONFIRMED_PREPAID',
  'CONFIRMED_NON_PREPAID',
]);

export function makeEuropcarReservationEventId(reservationId: string): string {
  return `reserva_${String(reservationId || '').trim()}`;
}

/**
 * Avalia elegibilidade e monta o payload limpo (sem PII) para o evento GTM
 * `europcar_reservation_confirmed`.
 */
export function evaluateEuropcarReservationConfirmed(
  input: EvaluateEuropcarReservationConfirmedInput
): EvaluateEuropcarReservationConfirmedResult {
  const reservationId = String(input.reservationId || '').trim();
  if (!reservationId || reservationId.includes('@')) {
    return {
      eligible: false,
      reason: 'MISSING_RESERVATION_ID',
      eventId: null,
      payload: null,
    };
  }

  if (input.isSandbox && !input.allowSandbox) {
    return {
      eligible: false,
      reason: 'SANDBOX_BLOCKED_IN_PRODUCTION',
      eventId: null,
      payload: null,
    };
  }

  const resStatus = String(input.reservationStatus || '').trim().toUpperCase();
  const opStatus = String(input.operationalStatus || '').trim().toUpperCase();

  if (CANCELLED_STATUSES.has(resStatus) || CANCELLED_OP_STATUSES.has(opStatus)) {
    return {
      eligible: false,
      reason: 'RESERVATION_CANCELLED_OR_REJECTED',
      eventId: null,
      payload: null,
    };
  }

  if (PENDING_STATUSES.has(resStatus) || opStatus === 'R') {
    return {
      eligible: false,
      reason: 'RESERVATION_PENDING',
      eventId: null,
      payload: null,
    };
  }

  if (!CONFIRMED_STATUSES.has(resStatus)) {
    return {
      eligible: false,
      reason: 'RESERVATION_NOT_CONFIRMED',
      eventId: null,
      payload: null,
    };
  }

  const method = String(input.paymentMethod || '').trim().toUpperCase();
  const eventId = makeEuropcarReservationEventId(reservationId);

  // Balcão (POA): valor no destino não é receita recebida — nunca enviar valor/moeda.
  if (method === 'BALCAO') {
    return {
      eligible: true,
      reason: 'COUNTER_CONFIRMED_NO_RECEIVED_REVENUE',
      eventId,
      payload: {
        event: EUROPCAR_RESERVATION_CONFIRMED_EVENT,
        reservation_id: reservationId,
      },
    };
  }

  if (method === 'CREDIT' || method === 'PIX') {
    const cieloStatus = input.cieloPaymentStatus;
    if (cieloStatus !== undefined && cieloStatus !== null && cieloStatus !== 2) {
      return {
        eligible: false,
        reason: cieloStatus === 1 ? 'PAYMENT_AUTHORIZED_NOT_CAPTURED' : 'PAYMENT_NOT_CONFIRMED',
        eventId: null,
        payload: null,
      };
    }

    const cleanCurrency = String(input.currency || '').trim().toUpperCase();
    const hasValidCurrency = /^[A-Z]{3}$/.test(cleanCurrency);
    const hasValidAmount =
      typeof input.amountMinor === 'number' &&
      Number.isSafeInteger(input.amountMinor) &&
      input.amountMinor > 0;

    const payload: EuropcarReservationConfirmedPayload = {
      event: EUROPCAR_RESERVATION_CONFIRMED_EVENT,
      reservation_id: reservationId,
    };

    if (hasValidAmount && hasValidCurrency) {
      payload.reservation_value_minor = input.amountMinor!;
      payload.reservation_currency = cleanCurrency;
    }

    return {
      eligible: true,
      reason:
        hasValidAmount && hasValidCurrency
          ? 'ONLINE_CONFIRMED_WITH_VALUE'
          : 'ONLINE_CONFIRMED_WITHOUT_TRUSTED_VALUE',
      eventId,
      payload,
    };
  }

  return {
    eligible: false,
    reason: 'UNSUPPORTED_PAYMENT_METHOD',
    eventId: null,
    payload: null,
  };
}
