/**
 * Vínculo de pedidos ao cliente logado (userId + aliases de loja).
 */
import type { Order } from '@/types';

const KNOWN_USER_IDS_KEY = '@pecaja_known_user_ids';

export function knownUserIdsStorageKey() {
  return KNOWN_USER_IDS_KEY;
}

export function normalizePhoneDigits(phone?: string | null): string {
  return String(phone || '').replace(/\D/g, '').slice(-11);
}

export function normalizeShopNameKey(name?: string | null): string {
  return String(name || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/** partner_abc ↔ abc e igualdade direta. */
export function sameBusinessId(a?: string | null, b?: string | null): boolean {
  const left = String(a || '').trim();
  const right = String(b || '').trim();
  if (!left || !right) return false;
  if (left === right) return true;
  const strip = (id: string) => (id.startsWith('partner_') ? id.slice('partner_'.length) : id);
  return strip(left) === strip(right);
}

export function orderBelongsToShop(
  order: Pick<Order, 'businessId' | 'businessName'>,
  businessId: string,
  businessName?: string
): boolean {
  if (sameBusinessId(order.businessId, businessId)) return true;
  if (!businessName) return false;
  const orderKey = normalizeShopNameKey(order.businessName);
  const shopKey = normalizeShopNameKey(businessName);
  return !!orderKey && !!shopKey && orderKey === shopKey;
}

export function orderBelongsToUser(
  order: Pick<Order, 'userId' | 'customerPhone'>,
  user: { id: string; phone?: string | null },
  previousUserIds: string[] = []
): boolean {
  if (!user?.id) return false;
  if (order.userId === user.id) return true;
  if (previousUserIds.includes(order.userId)) return true;
  const orderPhone = normalizePhoneDigits(order.customerPhone);
  const userPhone = normalizePhoneDigits(user.phone);
  return !!orderPhone && !!userPhone && orderPhone === userPhone;
}

/** Reatribui pedidos órfãos (login local→nuvem / troca de id) ao user atual. */
export function claimOrdersForUser(
  orders: Order[],
  user: { id: string; phone?: string | null },
  previousUserIds: string[] = []
): { orders: Order[]; changed: boolean; claimedIds: string[] } {
  if (!user?.id) return { orders, changed: false, claimedIds: [] };
  const claimedIds: string[] = [];
  const next = orders.map((order) => {
    if (order.userId === user.id) return order;
    if (!orderBelongsToUser(order, user, previousUserIds)) return order;
    claimedIds.push(order.id);
    return {
      ...order,
      userId: user.id,
      updatedAt: new Date().toISOString(),
    };
  });
  return { orders: next, changed: claimedIds.length > 0, claimedIds };
}
