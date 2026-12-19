/**
 * Quem pode ver ou alterar um pedido na plataforma e na frota.
 */
import type { Order } from '@/types';
import type { PlatformState, PlatformUser } from '@/services/platformTypes';
import { applyCeoBootstrap, isStaffRole } from '@/services/platformRoles';
import { sameBusinessId } from '@/utils/orderOwnership';

export function isPlatformStaff(user: PlatformUser): boolean {
  return isStaffRole(applyCeoBootstrap(user).platformRole);
}

export function userOwnsBusiness(
  state: PlatformState,
  user: PlatformUser,
  businessId?: string | null
): boolean {
  const id = String(businessId || '').trim();
  if (!id) return false;
  if (
    (state.shops || []).some(
      (s) => sameBusinessId(s.businessId, id) && s.ownerUserId === user.id
    )
  ) {
    return true;
  }
  const email = user.email.trim().toLowerCase();
  const shop = (state.shops || []).find((s) => sameBusinessId(s.businessId, id));
  const applicationId = shop?.applicationId || (id.startsWith('partner_') ? id.slice('partner_'.length) : '');
  if (applicationId) {
    const app = (state.applications || []).find(
      (a) => a.role === 'merchant' && a.id === applicationId && a.status !== 'rejected'
    );
    if (
      app &&
      (app.ownerUserId === user.id || app.email.trim().toLowerCase() === email)
    ) {
      return true;
    }
  }
  return isPlatformStaff(user);
}

export function driverFleetIdsForUser(state: PlatformState, user: PlatformUser): string[] {
  const email = user.email.trim().toLowerCase();
  const ids = new Set<string>();
  for (const app of state.applications || []) {
    if (app.role !== 'driver' || app.status !== 'approved') continue;
    const owns =
      app.ownerUserId === user.id || app.email.trim().toLowerCase() === email;
    if (!owns) continue;
    const localId = String(
      (app.raw as { localApplicationId?: string } | undefined)?.localApplicationId || ''
    ).trim();
    for (const id of [app.id, `da_${app.id}`, localId, localId ? `da_${localId}` : '']) {
      if (id) ids.add(id);
    }
  }
  return [...ids];
}

export function userDrivesOrder(
  state: PlatformState,
  user: PlatformUser,
  order: Pick<Order, 'driverId' | 'offeredToDriverId' | 'driverPlatformUserId'>
): boolean {
  if (order.driverPlatformUserId && order.driverPlatformUserId === user.id) return true;
  const fleetIds = driverFleetIdsForUser(state, user);
  if (!fleetIds.length) return false;
  const assigned = String(order.driverId || '');
  const offered = String(order.offeredToDriverId || '');
  return fleetIds.includes(assigned) || fleetIds.includes(offered);
}

export function userMayAccessOrder(
  state: PlatformState,
  user: PlatformUser,
  order: Order
): boolean {
  if (!order?.id) return false;
  if (order.userId && order.userId === user.id) return true;
  if (userOwnsBusiness(state, user, order.businessId)) return true;
  if (userDrivesOrder(state, user, order)) return true;
  return false;
}

export function userMayCreateOrder(user: PlatformUser, order: Order): boolean {
  if (isPlatformStaff(user)) return true;
  if (!order.userId || order.userId === user.id) return true;
  return false;
}

/** Loja ainda não gravada: o dono logado pode enviar foto com o applicationId. */
export function userMayUploadShopMedia(
  state: PlatformState,
  user: PlatformUser,
  shopId?: string | null
): boolean {
  if (isPlatformStaff(user)) return true;
  const id = String(shopId || '').trim();
  const email = user.email.trim().toLowerCase();
  const shops = state.shops || [];
  const apps = (state.applications || []).filter((a) => a.role === 'merchant');

  const ownsShop = (shop: { businessId?: string; applicationId?: string; ownerUserId?: string }) =>
    shop.ownerUserId === user.id;

  if (!id) {
    return (
      shops.some((s) => ownsShop(s)) ||
      apps.some(
        (a) =>
          a.status !== 'rejected' &&
          (a.ownerUserId === user.id || a.email.trim().toLowerCase() === email)
      )
    );
  }

  if (
    shops.some(
      (s) =>
        ownsShop(s) &&
        (s.applicationId === id ||
          s.businessId === id ||
          sameBusinessId(s.businessId, id) ||
          s.businessId === `partner_${id}`)
    )
  ) {
    return true;
  }

  return apps.some(
    (a) =>
      a.status !== 'rejected' &&
      (a.id === id || `partner_${a.id}` === id) &&
      (a.ownerUserId === user.id || a.email.trim().toLowerCase() === email)
  );
}

export function userOwnsMerchantApplication(
  state: PlatformState,
  user: PlatformUser,
  applicationId: string
): boolean {
  if (isPlatformStaff(user)) return true;
  const id = String(applicationId || '').trim();
  if (!id) return false;
  const email = user.email.trim().toLowerCase();
  const shop = (state.shops || []).find((s) => s.applicationId === id);
  if (shop?.ownerUserId === user.id) return true;
  const app = (state.applications || []).find((a) => a.id === id && a.role === 'merchant');
  if (!app || app.status === 'rejected') return false;
  return app.ownerUserId === user.id || app.email.trim().toLowerCase() === email;
}
