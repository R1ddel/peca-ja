/**
 * Push local do entregador: pedido pronto, saiu_entrega, chegada na porta.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import * as Location from 'expo-location';
import { useAuth } from '@/context/AuthContext';
import { useOrders } from '@/context/OrdersContext';
import { resolveDriverApplication } from '@/utils/partners';
import { driverFleetId, listDriverActive } from '@/utils/driverOps';
import { resolveDeliveryCoords } from '@/utils/orderGeo';
import { useDeliveryTarget } from '@/hooks/useDeliveryTarget';
import {
  alertDriverArrivedCustomer,
  alertDriverKitchenReady,
  alertDriverSaiuEntrega,
} from '@/services/rolePushAlerts';
import { driverRoutePhase, haversineKm } from '@/utils/driverRoute';
import type { Order } from '@/types';

const ARRIVE_M = 55;

function DeliveryArriveProbe({
  order,
  fleetId,
}: {
  order: Order;
  fleetId: string;
}) {
  const target = useDeliveryTarget(order);
  const customer =
    target.point ?? resolveDeliveryCoords(order.address || order.city || order.id);
  const fired = useRef(false);

  useEffect(() => {
    if (fired.current) return;
    if (driverRoutePhase(order) !== 'to_customer') return;
    if (order.driverId !== fleetId) return;

    let cancelled = false;
    const tick = async () => {
      try {
        const pos = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
        });
        if (cancelled || fired.current) return;
        const km = haversineKm(
          { latitude: pos.coords.latitude, longitude: pos.coords.longitude },
          customer
        );
        if (km * 1000 <= ARRIVE_M) {
          fired.current = true;
          void alertDriverArrivedCustomer({ orderId: order.id });
        }
      } catch {
        /* sem GPS */
      }
    };

    void tick();
    const id = setInterval(() => void tick(), 8000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [
    order.id,
    order.status,
    order.pickupVerifiedAt,
    order.driverId,
    fleetId,
    customer.latitude,
    customer.longitude,
  ]);

  return null;
}

export function DriverStatusWatcher() {
  const { user } = useAuth();
  const { orders } = useOrders();
  const [fleetId, setFleetId] = useState<string | null>(null);
  const primed = useRef(false);
  const seenReady = useRef<Set<string>>(new Set());
  const seenSaiu = useRef<Set<string>>(new Set());

  useEffect(() => {
    let cancelled = false;
    primed.current = false;
    seenReady.current = new Set();
    seenSaiu.current = new Set();
    (async () => {
      const app = await resolveDriverApplication(user?.email);
      if (cancelled) return;
      setFleetId(app?.status === 'approved' ? driverFleetId(app) : null);
    })();
    return () => {
      cancelled = true;
    };
  }, [user?.email]);

  const active = useCallback(() => {
    if (!fleetId) return [] as Order[];
    return listDriverActive(orders, fleetId);
  }, [orders, fleetId]);

  useEffect(() => {
    if (!fleetId) return;
    const list = active();

    if (!primed.current) {
      list.forEach((o) => {
        if (o.kitchenReadyAt) seenReady.current.add(o.id);
        if (o.pickupVerifiedAt || o.status === 'saiu_entrega') {
          seenSaiu.current.add(o.id);
        }
      });
      primed.current = true;
      return;
    }

    for (const o of list) {
      if (o.kitchenReadyAt && !seenReady.current.has(o.id)) {
        seenReady.current.add(o.id);
        void alertDriverKitchenReady({
          orderId: o.id,
          businessName: o.businessName,
        });
      }
      if (
        (o.pickupVerifiedAt || o.status === 'saiu_entrega') &&
        !seenSaiu.current.has(o.id)
      ) {
        seenSaiu.current.add(o.id);
        void alertDriverSaiuEntrega({
          orderId: o.id,
          businessName: o.businessName,
        });
      }
    }
  }, [fleetId, active, orders]);

  if (!fleetId) return null;

  const enRoute = active().filter(
    (o) => driverRoutePhase(o) === 'to_customer'
  );

  return (
    <>
      {enRoute.map((o) => (
        <DeliveryArriveProbe key={o.id} order={o} fleetId={fleetId} />
      ))}
    </>
  );
}
