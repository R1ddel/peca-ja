/**
 * Acompanhamento do motoboy na web — mesmo stack do entregador:
 * OSM + polyline OSRM azul + GPS ao vivo (dentro do Peça Já).
 */
import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, ActivityIndicator, LayoutChangeEvent } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { Order } from '@/types';
import { theme } from '@/constants/theme';
import {
  isValidLatLng,
  resolveBusinessCoords,
  resolveDeliveryCoords,
  type LatLng,
} from '@/utils/orderGeo';
import { useDeliveryTarget } from '@/hooks/useDeliveryTarget';
import { deliveryTargetLabel } from '@/utils/deliveryTarget';
import { useDriverLivePosition } from '@/hooks/useDriverLivePosition';
import {
  buildDeliveryLeg,
  formatDistanceKm,
  resolveBestRouteLeg,
  routeKey,
  thinRouteCoordinates,
  type RouteLeg,
} from '@/utils/driverRoute';
import { WebTileMap, type WebMapMarker } from '@/components/WebTileMap';
import { fitMapToPoints } from '@/utils/webMapTiles';

type Props = {
  order: Order;
  viewer?: 'customer' | 'merchant';
  height?: number;
};

function shopOf(order: Order): LatLng {
  if (isValidLatLng(order.businessLatitude, order.businessLongitude)) {
    return {
      latitude: order.businessLatitude as number,
      longitude: order.businessLongitude as number,
    };
  }
  return resolveBusinessCoords(order.businessId, order.businessName);
}

export function CustomerLiveMap({ order, viewer = 'customer', height = 280 }: Props) {
  const live = useDriverLivePosition(order.driverId);
  const driverPos = live
    ? { latitude: live.latitude, longitude: live.longitude }
    : null;
  const updatedAt = live?.at ?? null;
  const [leg, setLeg] = useState<RouteLeg | null>(null);
  const [routing, setRouting] = useState(true);
  const [mapWidth, setMapWidth] = useState(360);

  const shop = useMemo(() => shopOf(order), [order]);
  const customerTarget = useDeliveryTarget(order);
  const customer = customerTarget.point ?? resolveDeliveryCoords(order.address || '');
  const toCustomer = !!order.pickupVerifiedAt || order.status === 'saiu_entrega';
  const destination = toCustomer ? customer : shop;
  const origin = driverPos || shop;
  const routeLabel = driverPos
    ? toCustomer
      ? viewer === 'merchant'
        ? 'Motoboy → Cliente'
        : 'Entregador → Você'
      : 'Entregador → Loja'
    : toCustomer
      ? 'Loja → Cliente'
      : 'Aguardando GPS do entregador';

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      void (async () => {
        if (!cancelled) setRouting(true);
        const next = await resolveBestRouteLeg(origin, destination, routeLabel);
        if (cancelled) return;
        setLeg(next);
        setRouting(false);
      })();
    }, 280);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order.id, toCustomer, routeKey(origin, destination), routeLabel]);

  const displayLeg = leg ?? buildDeliveryLeg(origin, destination, routeLabel);
  const routeForMap = useMemo(
    () => thinRouteCoordinates(displayLeg.coordinates, 80),
    [displayLeg.coordinates]
  );

  const fit = useMemo(() => {
    const points: LatLng[] = [
      ...(driverPos ? [driverPos] : []),
      shop,
      customer,
      destination,
      ...routeForMap,
    ];
    return fitMapToPoints(points, mapWidth, height, 0.22);
  }, [driverPos, shop, customer, destination, routeForMap, mapWidth, height]);

  const markers: WebMapMarker[] = useMemo(() => {
    const list: WebMapMarker[] = [
      {
        id: 'shop',
        latitude: shop.latitude,
        longitude: shop.longitude,
        kind: toCustomer ? 'shop' : 'dest',
        label: toCustomer ? 'Loja' : 'Loja · destino',
        color: '#D97706',
      },
      {
        id: 'customer',
        latitude: customer.latitude,
        longitude: customer.longitude,
        kind: toCustomer ? 'dest' : 'shop',
        label: toCustomer
          ? viewer === 'merchant'
            ? 'Cliente · destino'
            : 'Você · destino'
          : 'Cliente',
        color: '#059669',
      },
    ];
    if (driverPos) {
      list.push({
        id: 'driver',
        latitude: driverPos.latitude,
        longitude: driverPos.longitude,
        kind: 'driver',
        label: order.driverName || 'Motoboy',
        color: '#111827',
      });
    }
    return list;
  }, [shop, customer, driverPos, toCustomer, viewer, order.driverName]);

  const title =
    viewer === 'merchant'
      ? toCustomer
        ? 'Motoboy a caminho do cliente'
        : 'Motoboy a caminho da loja'
      : toCustomer
        ? 'Entregador a caminho'
        : 'Entregador indo à loja';

  function onLayout(e: LayoutChangeEvent) {
    const w = e.nativeEvent.layout.width;
    if (w > 0 && Math.abs(w - mapWidth) > 8) setMapWidth(w);
  }

  return (
    <View style={styles.wrap} onLayout={onLayout}>
      <View style={styles.head}>
        <Ionicons name="navigate" size={18} color={theme.colors.primary} />
        <Text style={styles.headTitle}>{title}</Text>
        {routing ? (
          <ActivityIndicator size="small" color={theme.colors.primary} />
        ) : (
          <Text style={styles.headMeta}>
            {formatDistanceKm(displayLeg.distanceKm)} · ~{displayLeg.minutes} min
            {displayLeg.source === 'osrm' ? ' · ruas' : ''}
          </Text>
        )}
      </View>
      {updatedAt ? (
        <Text style={styles.gpsLine}>
          GPS do entregador ·{' '}
          {new Date(updatedAt).toLocaleTimeString('pt-BR', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          })}
        </Text>
      ) : (
        <Text style={styles.gpsLine}>Aguardando posição do entregador…</Text>
      )}
      <View style={styles.pad}>
        <WebTileMap
          center={fit.center}
          zoom={fit.zoom}
          height={height}
          markers={markers}
          route={routeForMap}
          cityLabel={toCustomer ? order.address : order.businessName}
          subtitle={routeLabel}
          showHud
        />
      </View>
      {customerTarget.source ? (
        <Text style={styles.source}>{deliveryTargetLabel(customerTarget.source)}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    marginHorizontal: 16,
    marginBottom: 16,
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  headTitle: { flex: 1, fontWeight: '800', color: theme.colors.text },
  headMeta: { fontSize: 12, color: theme.colors.primary, fontWeight: '700' },
  gpsLine: {
    fontSize: 12,
    fontWeight: '600',
    color: theme.colors.textMuted,
    paddingHorizontal: 14,
    marginTop: -4,
    marginBottom: 8,
  },
  pad: { paddingHorizontal: 10, paddingBottom: 12 },
  source: {
    color: theme.colors.textMuted,
    fontSize: 12,
    fontWeight: '600',
    paddingHorizontal: 14,
    paddingBottom: 12,
  },
});
