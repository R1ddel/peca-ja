/**
 * Push local do cliente: saiu_entrega + entregador na porta.
 */
import { useEffect, useRef } from 'react';
import { useAuth } from '@/context/AuthContext';
import { useOrders } from '@/context/OrdersContext';
import { useDriverLivePosition } from '@/hooks/useDriverLivePosition';
import { useDeliveryTarget } from '@/hooks/useDeliveryTarget';
import { resolveDeliveryCoords } from '@/utils/orderGeo';
import { haversineKm } from '@/utils/driverRoute';
import {
  alertCustomerDriverArrived,
  alertCustomerSaiuEntrega,
} from '@/services/rolePushAlerts';
import { isDriverEnRouteToCustomer } from '@/utils/customerLiveMap';
import type { Order } from '@/types';

const ARRIVE_M = 60;

function ArriveProbe({ order }: { order: Order }) {
  const live = useDriverLivePosition(order.driverId);
  const target = useDeliveryTarget(order);
  const customer =
    target.point ?? resolveDeliveryCoords(order.address || order.city || order.id);
  const fired = useRef(false);

  useEffect(() => {
    if (fired.current || !live) return;
    if (!isDriverEnRouteToCustomer(order)) return;
    const km = haversineKm(
      { latitude: live.latitude, longitude: live.longitude },
      customer
    );
    if (km * 1000 <= ARRIVE_M) {
      fired.current = true;
      void alertCustomerDriverArrived({
        orderId: order.id,
        businessName: order.businessName,
      });
    }
  }, [
    live?.latitude,
    live?.longitude,
    live?.at,
    order.id,
    order.status,
    order.pickupVerifiedAt,
    order.businessName,
    customer.latitude,
    customer.longitude,
  ]);

  return null;
}

export function CustomerOrderPushWatcher() {
  const { user } = useAuth();
  const { myOrders } = useOrders();
  const primed = useRef(false);
  const seenSaiu = useRef<Set<string>>(new Set());

  useEffect(() => {
    primed.current = false;
    seenSaiu.current = new Set();
  }, [user?.id]);

  useEffect(() => {
    if (!user?.id) return;
    const active = myOrders.filter(
      (o) => o.status !== 'entregue' && o.status !== 'cancelado'
    );

    if (!primed.current) {
      active.forEach((o) => {
        if (isDriverEnRouteToCustomer(o)) seenSaiu.current.add(o.id);
      });
      primed.current = true;
      return;
    }

    for (const o of active) {
      if (isDriverEnRouteToCustomer(o) && !seenSaiu.current.has(o.id)) {
        seenSaiu.current.add(o.id);
        void alertCustomerSaiuEntrega({
          orderId: o.id,
          businessName: o.businessName,
        });
      }
    }
  }, [user?.id, myOrders]);

  if (!user?.id) return null;

  const enRoute = myOrders.filter(
    (o) =>
      o.status !== 'entregue' &&
      o.status !== 'cancelado' &&
      isDriverEnRouteToCustomer(o) &&
      !!o.driverId
  );

  return (
    <>
      {enRoute.map((o) => (
        <ArriveProbe key={o.id} order={o} />
      ))}
    </>
  );
}
