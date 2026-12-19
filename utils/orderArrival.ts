/**
 * Chegada do entregador (loja / cliente) — timestamps + rótulos de painel.
 */
import type { Order } from '@/types';
import { orderStatusConfig } from '@/constants/theme';
import { statusLabelPt } from '@/utils/driverOps';

export type ArrivalTarget = 'shop' | 'customer';

export function orderDisplayStatusLabel(order: Pick<
  Order,
  | 'status'
  | 'driverArrivedShopAt'
  | 'driverArrivedCustomerAt'
  | 'pickupVerifiedAt'
  | 'kitchenReadyAt'
  | 'deliveryVerifiedAt'
>): string {
  if (order.status === 'entregue' || order.deliveryVerifiedAt) {
    return orderStatusConfig.entregue.label;
  }
  if (order.status === 'cancelado') return orderStatusConfig.cancelado.label;

  if (
    (order.status === 'saiu_entrega' || order.pickupVerifiedAt) &&
    order.driverArrivedCustomerAt
  ) {
    return 'Entregador chegou no cliente';
  }
  if (order.status === 'saiu_entrega' || order.pickupVerifiedAt) {
    return orderStatusConfig.saiu_entrega.label;
  }
  if (order.driverArrivedShopAt && order.status === 'preparando') {
    return 'Entregador chegou na loja';
  }
  if (order.kitchenReadyAt && order.status === 'preparando') {
    return 'Pronto para retirada';
  }
  return orderStatusConfig[order.status as keyof typeof orderStatusConfig]?.label
    || statusLabelPt(order.status);
}

export function canMarkArrivedShop(order: Order, fleetId: string | null | undefined): boolean {
  if (!fleetId || order.driverId !== fleetId) return false;
  if (order.status === 'cancelado' || order.status === 'entregue') return false;
  if (order.pickupVerifiedAt || order.status === 'saiu_entrega') return false;
  if (order.driverArrivedShopAt) return false;
  return order.status === 'preparando' || order.status === 'confirmado';
}

export function canMarkArrivedCustomer(order: Order, fleetId: string | null | undefined): boolean {
  if (!fleetId || order.driverId !== fleetId) return false;
  if (order.status === 'cancelado' || order.status === 'entregue') return false;
  if (order.deliveryVerifiedAt) return false;
  if (order.driverArrivedCustomerAt) return false;
  return order.status === 'saiu_entrega' || !!order.pickupVerifiedAt;
}
