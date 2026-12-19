/**
 * Gate obrigatório: pedido online só pode ser gravado como pago
 * depois de o Mercado Pago confirmar o pagamento.
 */
import type { Order } from '@/types';
import {
  getMpOrder,
  isMercadoPagoConfigured,
  looksLikeMpOrderId,
  mapMpStatusToPix,
  mapOrderToPixCharge,
  mpFetch,
} from '@/services/mercadopagoServer';

export type MpChargeSnapshot = {
  id: string;
  status: ReturnType<typeof mapMpStatusToPix>;
  amount: number;
  externalReference: string | null;
  rawStatus: string;
};

export type PaidGateResult =
  | { ok: true }
  | { ok: false; code: 'NOT_PAID' | 'GATEWAY'; message: string };

type LookupFn = (paymentId: string) => Promise<MpChargeSnapshot | null>;
type SearchFn = (externalReference: string) => Promise<MpChargeSnapshot | null>;

let lookupOverride: LookupFn | null = null;
let searchOverride: SearchFn | null = null;

/** Só testes locais. Não há flag de ambiente para ligar isto em produção. */
export function setMpPaidLookupForTests(fn: LookupFn | null) {
  lookupOverride = fn;
}

export function setMpPaidSearchForTests(fn: SearchFn | null) {
  searchOverride = fn;
}

const FAKE_PAYMENT_PREFIXES = ['mock_', 'local_', 'sim_', 'testpay_'];

function money(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function isOfflineCash(order: Order): boolean {
  const provider = String(order.paymentProvider || '').toLowerCase();
  if (provider === 'offline') return true;
  const method = String(order.paymentMethod || '').toLowerCase();
  return (
    method.includes('dinheiro') ||
    method.includes('cash') ||
    method.includes('na entrega')
  );
}

function isFakePaymentId(paymentId: string): boolean {
  const id = paymentId.trim().toLowerCase();
  return !id || FAKE_PAYMENT_PREFIXES.some((p) => id.startsWith(p));
}

/** Pedido online marcado como pago precisa passar pelo Mercado Pago. */
export function orderNeedsMercadoPagoPaidGate(order: Order): boolean {
  if (!order?.paymentConfirmed) return false;
  if (isOfflineCash(order)) return false;
  return true;
}

function alreadyPaidOnServer(incoming: Order, existing?: Order | null): boolean {
  if (!existing?.paymentConfirmed) return false;
  const prevId = String(existing.paymentId || '').trim();
  const nextId = String(incoming.paymentId || existing.paymentId || '').trim();
  return !!prevId && prevId === nextId;
}

function snapshotFromPayment(payment: any): MpChargeSnapshot {
  return {
    id: String(payment?.id || ''),
    status: mapMpStatusToPix(payment?.status),
    amount: money(payment?.transaction_amount ?? payment?.amount ?? 0),
    externalReference:
      payment?.external_reference != null ? String(payment.external_reference) : null,
    rawStatus: String(payment?.status || ''),
  };
}

async function lookupChargeLive(paymentId: string): Promise<MpChargeSnapshot | null> {
  const id = String(paymentId || '').trim();
  if (!id) return null;

  if (looksLikeMpOrderId(id)) {
    const order = await getMpOrder(id);
    const mapped = mapOrderToPixCharge(order);
    return {
      id: mapped.id,
      status: mapped.status,
      amount: money(mapped.amount),
      externalReference:
        order?.external_reference != null ? String(order.external_reference) : null,
      rawStatus: mapped.rawStatus,
    };
  }

  try {
    const payment = await mpFetch(`/v1/payments/${encodeURIComponent(id)}`, {
      method: 'GET',
    });
    return snapshotFromPayment(payment);
  } catch (err: any) {
    if (err?.status === 404) {
      try {
        const order = await getMpOrder(id);
        const mapped = mapOrderToPixCharge(order);
        return {
          id: mapped.id,
          status: mapped.status,
          amount: money(mapped.amount),
          externalReference:
            order?.external_reference != null ? String(order.external_reference) : null,
          rawStatus: mapped.rawStatus,
        };
      } catch {
        return null;
      }
    }
    throw err;
  }
}

async function searchChargeByExternalReferenceLive(
  externalReference: string
): Promise<MpChargeSnapshot | null> {
  const ref = String(externalReference || '').trim();
  if (!ref) return null;
  const search = await mpFetch(
    `/v1/payments/search?sort=date_created&criteria=desc&external_reference=${encodeURIComponent(ref)}`,
    { method: 'GET' }
  );
  const results = Array.isArray(search?.results) ? search.results : [];
  const paid = results.find((p: any) => mapMpStatusToPix(p?.status) === 'paid');
  const hit = paid || results[0];
  return hit ? snapshotFromPayment(hit) : null;
}

async function lookupCharge(paymentId: string): Promise<MpChargeSnapshot | null> {
  if (lookupOverride) return lookupOverride(paymentId);
  return lookupChargeLive(paymentId);
}

async function searchChargeByExternalReference(
  externalReference: string
): Promise<MpChargeSnapshot | null> {
  if (searchOverride) return searchOverride(externalReference);
  return searchChargeByExternalReferenceLive(externalReference);
}

function referenceMatchesOrder(externalReference: string | null, order: Order): boolean {
  const ref = String(externalReference || '').trim();
  if (!ref) return true;
  if (ref === order.id) return true;
  // Checkout cobra com orderDraftId `draft_*` antes de existir o id PJ.
  if (ref.startsWith('draft_')) return true;
  return false;
}

function paymentAlreadyUsed(orders: Order[], paymentId: string, orderId: string): boolean {
  const id = paymentId.trim();
  if (!id) return false;
  return orders.some(
    (o) =>
      o.id !== orderId &&
      o.paymentConfirmed &&
      String(o.paymentId || '').trim() === id
  );
}

/**
 * Consulta o Mercado Pago e só libera se o pagamento estiver pago,
 * com valor compatível e ainda não usado em outro pedido.
 */
export async function assertOrderPaidOnMercadoPago(
  order: Order,
  opts?: { existing?: Order | null; knownOrders?: Order[] }
): Promise<PaidGateResult> {
  if (!orderNeedsMercadoPagoPaidGate(order)) return { ok: true };
  if (alreadyPaidOnServer(order, opts?.existing)) return { ok: true };

  if (!lookupOverride && !isMercadoPagoConfigured()) {
    return {
      ok: false,
      code: 'GATEWAY',
      message: 'Mercado Pago não configurado. Pedido não pode ser marcado como pago.',
    };
  }

  const paymentId = String(order.paymentId || '').trim();
  if (paymentId && isFakePaymentId(paymentId)) {
    return {
      ok: false,
      code: 'NOT_PAID',
      message: 'Pagamento não confirmado no Mercado Pago.',
    };
  }

  let charge: MpChargeSnapshot | null = null;
  try {
    if (paymentId) {
      charge = await lookupCharge(paymentId);
    }
    if (!charge) {
      charge = await searchChargeByExternalReference(order.id);
    }
  } catch (err: any) {
    console.error('[mp-paid-gate] consulta MP falhou', order.id, err?.message || err);
    return {
      ok: false,
      code: 'GATEWAY',
      message: 'Não foi possível confirmar o pagamento no Mercado Pago.',
    };
  }

  if (!charge || charge.status !== 'paid') {
    return {
      ok: false,
      code: 'NOT_PAID',
      message: 'Mercado Pago ainda não confirmou este pagamento.',
    };
  }

  if (!referenceMatchesOrder(charge.externalReference, order)) {
    return {
      ok: false,
      code: 'NOT_PAID',
      message: 'Pagamento do Mercado Pago não pertence a este pedido.',
    };
  }

  const expected = money(order.total);
  const paidAmount = money(charge.amount);
  if (expected >= 0.5 && Math.abs(paidAmount - expected) > 0.05) {
    return {
      ok: false,
      code: 'NOT_PAID',
      message: 'Valor pago no Mercado Pago não confere com o pedido.',
    };
  }

  const usedId = String(charge.id || paymentId).trim();
  if (opts?.knownOrders && paymentAlreadyUsed(opts.knownOrders, usedId, order.id)) {
    return {
      ok: false,
      code: 'NOT_PAID',
      message: 'Este pagamento já foi usado em outro pedido.',
    };
  }
  if (
    opts?.knownOrders &&
    paymentId &&
    paymentId !== usedId &&
    paymentAlreadyUsed(opts.knownOrders, paymentId, order.id)
  ) {
    return {
      ok: false,
      code: 'NOT_PAID',
      message: 'Este pagamento já foi usado em outro pedido.',
    };
  }

  return { ok: true };
}
