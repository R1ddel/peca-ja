/**
 * Transições válidas de status de pedido.
 */
import type { OrderStatus } from '@/constants/theme';

const ALLOWED: Record<OrderStatus, OrderStatus[]> = {
  pendente: ['confirmado', 'preparando', 'cancelado'],
  confirmado: ['preparando', 'cancelado'],
  preparando: ['saiu_entrega', 'cancelado'],
  saiu_entrega: ['entregue', 'cancelado'],
  entregue: [],
  cancelado: [],
};

/** Ordem de avanço — sync remoto pode pular etapas (ex.: loja própria). */
const STATUS_RANK: Record<OrderStatus, number> = {
  pendente: 0,
  confirmado: 1,
  preparando: 2,
  saiu_entrega: 3,
  entregue: 4,
  cancelado: 4,
};

export function canTransitionOrderStatus(
  from: OrderStatus | string | undefined,
  to: OrderStatus | string | undefined
): boolean {
  if (!from || !to) return false;
  if (from === to) return true;
  const allowed = ALLOWED[from as OrderStatus];
  if (!allowed) return false;
  return allowed.includes(to as OrderStatus);
}

/**
 * Merge de status entre cópias local/remota.
 * - Não regride de terminal (entregue/cancelado).
 * - Aceita avanço por rank (evita travar `entregue` quando o remoto pulou etapa).
 * - Mantém whitelist adjacente para saltos laterais válidos.
 */
export function coerceOrderStatus(
  from: OrderStatus | string | undefined,
  to: OrderStatus | string | undefined
): OrderStatus {
  const fallback = (from || 'pendente') as OrderStatus;
  if (!to) return fallback;
  if (from === to) return to as OrderStatus;

  const fromStatus = fallback;
  const toStatus = to as OrderStatus;
  if (!(toStatus in STATUS_RANK)) return fromStatus;

  if (fromStatus === 'entregue' || fromStatus === 'cancelado') {
    return fromStatus;
  }

  if (toStatus === 'entregue' || toStatus === 'cancelado') {
    return toStatus;
  }

  if (canTransitionOrderStatus(fromStatus, toStatus)) {
    return toStatus;
  }

  if ((STATUS_RANK[toStatus] ?? -1) > (STATUS_RANK[fromStatus] ?? -1)) {
    return toStatus;
  }

  return fromStatus;
}
