/**
 * Rota do motoboy na web — tiles OSM + polyline OSRM (azul).
 * Usa GPS real do browser como origem; encaixa a viewport mesmo em rotas longas.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ActivityIndicator,
  Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import * as Location from 'expo-location';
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
import {
  buildDeliveryLeg,
  driverRoutePhase,
  formatDistanceKm,
  resolveBestRouteLeg,
  smoothRouteForDisplay,
  splitRouteProgress,
  type RouteLeg,
} from '@/utils/driverRoute';
import { useOffRouteRecalc } from '@/hooks/useOffRouteRecalc';
import {
  alertDriverOffRoute,
  alertDriverRouteRecalc,
} from '@/services/rolePushAlerts';
import { WebTileMap, type WebMapMarker } from '@/components/WebTileMap';
import { ActivateGpsButton } from '@/components/ActivateGpsButton';
import { fitMapToPoints } from '@/utils/webMapTiles';
import { requestLocationAccess } from '@/utils/requestLocationAccess';
import {
  requestDriverGpsRetry,
  subscribeDriverGpsRetry,
} from '@/hooks/usePublishDriverLocation';

type Props = {
  order: Order;
  trackDriver?: boolean;
  compact?: boolean;
  featured?: boolean;
  fullscreen?: boolean;
  /** Força origem (ex.: demo QA com GPS longe). Tem prioridade sobre o GPS do browser. */
  overrideDriverPos?: LatLng | null;
};

function orderShop(order: Order): LatLng {
  if (isValidLatLng(order.businessLatitude, order.businessLongitude)) {
    return {
      latitude: order.businessLatitude as number,
      longitude: order.businessLongitude as number,
    };
  }
  return resolveBusinessCoords(order.businessId, order.businessName);
}

export function DriverRouteMap({
  order,
  trackDriver = true,
  compact = false,
  featured = false,
  fullscreen = false,
  overrideDriverPos = null,
}: Props) {
  const [liveDriverPos, setLiveDriverPos] = useState<LatLng | null>(null);
  const [gpsDenied, setGpsDenied] = useState(false);
  const [gpsReady, setGpsReady] = useState(false);
  const [gpsBusy, setGpsBusy] = useState(false);
  const [gpsMessage, setGpsMessage] = useState<string | null>(null);
  const [routing, setRouting] = useState(true);
  const [leg, setLeg] = useState<RouteLeg | null>(null);
  const [gpsAttempt, setGpsAttempt] = useState(0);
  const [routeVersion, setRouteVersion] = useState(0);
  const [mapWidth, setMapWidth] = useState(360);

  const driverPos = overrideDriverPos ?? liveDriverPos;
  const shop = useMemo(() => orderShop(order), [order]);
  const customerTarget = useDeliveryTarget(order);
  const customer = customerTarget.point ?? resolveDeliveryCoords(order.address || '');
  const phase = driverRoutePhase(order);
  const destination = phase === 'to_shop' ? shop : customer;
  /**
   * Encadeamento da corrida (automático via códigos):
   * - Aceitou: Você → Loja
   * - Código de retirada (pickupVerifiedAt / saiu_entrega): Você → Cliente
   * - Código do cliente (entregue): rota encerrada
   */
  const origin: LatLng = driverPos ?? shop;
  const target: LatLng = destination;
  const drawRoute =
    phase !== 'done' && (!!driverPos || phase === 'to_customer');
  const routeLabel =
    phase === 'done'
      ? 'Entrega concluída'
      : driverPos
        ? phase === 'to_shop'
          ? 'Você → Loja'
          : 'Você → Cliente'
        : phase === 'to_shop'
          ? 'Loja (aguarde GPS)'
          : 'Loja → Cliente';

  const mapHeight = compact ? 220 : fullscreen ? 480 : featured ? 320 : 280;

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    return subscribeDriverGpsRetry(() => setGpsAttempt((n) => n + 1));
  }, []);

  useEffect(() => {
    let cancelled = false;
    let sub: Location.LocationSubscription | null = null;
    if (!trackDriver || overrideDriverPos) {
      setGpsReady(true);
      return;
    }
    void (async () => {
      try {
        const access = await requestLocationAccess();
        if (cancelled) return;
        if (!access.ok || !access.coords) {
          setGpsDenied(true);
          setGpsMessage(access.message);
          setGpsReady(true);
          return;
        }
        setGpsDenied(false);
        setGpsMessage(null);
        setLiveDriverPos({
          latitude: access.coords.latitude,
          longitude: access.coords.longitude,
        });
        setGpsReady(true);
        sub = await Location.watchPositionAsync(
          { accuracy: Location.Accuracy.Balanced, distanceInterval: 40, timeInterval: 5000 },
          (pos) => {
            if (cancelled) return;
            setLiveDriverPos({
              latitude: pos.coords.latitude,
              longitude: pos.coords.longitude,
            });
          }
        );
      } catch {
        if (!cancelled) {
          setGpsDenied(true);
          setGpsMessage('Não deu para ler o GPS. Toque em Ativar GPS.');
          setGpsReady(true);
        }
      }
    })();
    return () => {
      cancelled = true;
      sub?.remove();
    };
  }, [trackDriver, gpsAttempt, overrideDriverPos]);

  async function handleActivateGps() {
    // requestLocationAccess no 1º await do handler = gesto do usuário intacto no web.
    setGpsBusy(true);
    setGpsMessage('Pedindo localização ao browser…');
    try {
      const access = await requestLocationAccess();
      if (access.ok && access.coords) {
        setGpsDenied(false);
        setGpsMessage(null);
        setLiveDriverPos({
          latitude: access.coords.latitude,
          longitude: access.coords.longitude,
        });
        setGpsReady(true);
        requestDriverGpsRetry();
        setGpsAttempt((n) => n + 1);
        return;
      }
      setGpsDenied(true);
      setGpsMessage(access.message);
    } finally {
      setGpsBusy(false);
    }
  }

  const destKey = `${target.latitude.toFixed(5)},${target.longitude.toFixed(5)}`;
  const bumpRoute = useCallback(() => setRouteVersion((v) => v + 1), []);

  // Troca de fase (código retirada/entrega) limpa a perna antiga na hora.
  useEffect(() => {
    setLeg(null);
  }, [phase, order.id]);

  // Fase/destino/GPS: calcula. Desvio da rota: bumpRoute via watcher.
  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      void (async () => {
        if (phase === 'done' || !drawRoute) {
          if (!cancelled) {
            setLeg(null);
            setRouting(false);
          }
          return;
        }
        if (!cancelled) setRouting(true);
        const next = await resolveBestRouteLeg(origin, target, routeLabel);
        if (cancelled) return;
        setLeg(next);
        setRouting(false);
      })();
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // origin = GPS atual no tick (incl. após código de retirada / desvio)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order.id, phase, drawRoute, destKey, routeLabel, routeVersion]);

  useOffRouteRecalc({
    enabled:
      phase !== 'done' &&
      !!driverPos &&
      drawRoute &&
      !!leg &&
      leg.coordinates.length >= 2,
    driverPos,
    routeCoords: leg?.coordinates ?? [],
    onRecalc: bumpRoute,
    onOffRoute: () => {
      void alertDriverOffRoute({ orderId: order.id });
    },
    onRecalcStart: () => {
      void alertDriverRouteRecalc({ orderId: order.id });
    },
  });

  const displayLeg = drawRoute
    ? leg ?? buildDeliveryLeg(origin, target, routeLabel)
    : null;
  const fullRoute = useMemo(() => {
    const coords = leg?.coordinates;
    if (coords && coords.length >= 2) return smoothRouteForDisplay(coords, 48);
    if (!drawRoute) return [];
    return smoothRouteForDisplay(
      buildDeliveryLeg(origin, target, routeLabel).coordinates,
      48
    );
  }, [
    leg,
    drawRoute,
    origin.latitude,
    origin.longitude,
    target.latitude,
    target.longitude,
    routeLabel,
  ]);

  const { past: routePast, remaining: routeForMap } = useMemo(
    () => splitRouteProgress(fullRoute, driverPos),
    [fullRoute, driverPos]
  );

  const fit = useMemo(() => {
    const points: LatLng[] = [
      ...(driverPos ? [driverPos] : []),
      shop,
      ...(phase === 'to_customer' || !driverPos ? [customer] : []),
      ...routeForMap,
      ...routePast,
      destination,
    ];
    return fitMapToPoints(points, mapWidth, mapHeight, 0.22);
  }, [
    destination,
    routeForMap,
    routePast,
    driverPos,
    shop,
    customer,
    phase,
    mapWidth,
    mapHeight,
  ]);

  const markers: WebMapMarker[] = useMemo(() => {
    const list: WebMapMarker[] = [
      {
        id: 'shop',
        latitude: shop.latitude,
        longitude: shop.longitude,
        kind: phase === 'to_shop' ? 'dest' : 'shop',
        label: phase === 'to_shop' ? 'Loja · destino' : 'Loja',
        color: '#D97706',
      },
      {
        id: 'customer',
        latitude: customer.latitude,
        longitude: customer.longitude,
        kind: phase === 'to_customer' ? 'dest' : 'shop',
        label: phase === 'to_customer' ? 'Cliente · destino' : 'Cliente',
        color: '#059669',
      },
    ];
    if (driverPos) {
      list.push({
        id: 'you',
        latitude: driverPos.latitude,
        longitude: driverPos.longitude,
        kind: 'you',
        label: 'Você',
        color: '#2563EB',
      });
    }
    return list;
  }, [shop, customer, driverPos, phase]);

  function openFullscreen() {
    router.push({
      pathname: '/driver/nav/[id]' as any,
      params: { id: order.id },
    });
  }

  return (
    <View style={[styles.box, featured && styles.boxFeatured, fullscreen && styles.boxFull]}>
      <View style={styles.head}>
        <Text style={styles.title}>
          {fullscreen
            ? routeLabel
            : phase === 'done'
              ? 'Rota · concluída'
              : phase === 'to_shop'
                ? 'Rota · indo à loja'
                : 'Rota · indo ao cliente'}
        </Text>
        {phase === 'done' ? (
          <Text style={styles.meta}>Código do cliente OK</Text>
        ) : routing ? (
          <ActivityIndicator color={theme.colors.primary} />
        ) : displayLeg ? (
          <Text style={styles.meta}>
            {formatDistanceKm(displayLeg.distanceKm)} · ~{displayLeg.minutes} min
            {displayLeg.source === 'osrm' ? ' · ruas' : ' · reta'}
          </Text>
        ) : (
          <Text style={styles.meta}>Ative o GPS</Text>
        )}
      </View>
      {customerTarget.source ? (
        <Text style={styles.source}>{deliveryTargetLabel(customerTarget.source)}</Text>
      ) : null}
      {overrideDriverPos ? (
        <Text style={styles.gpsOk}>
          Origem forçada (QA) · {overrideDriverPos.latitude.toFixed(4)},{' '}
          {overrideDriverPos.longitude.toFixed(4)}
        </Text>
      ) : gpsDenied ? (
        <View style={styles.gpsAction}>
          <Text style={styles.gpsWarn}>
            {phase === 'to_shop'
              ? 'GPS desligado — mostrando a loja. Ative para traçar Você → Loja pelas ruas.'
              : 'GPS desligado — mostrando Loja → Cliente. Ative para traçar a partir de você.'}
          </Text>
          <ActivateGpsButton
            onActivate={handleActivateGps}
            busy={gpsBusy}
            message={gpsMessage}
            compact
          />
        </View>
      ) : driverPos ? (
        <Text style={styles.gpsOk}>
          GPS real · {driverPos.latitude.toFixed(4)}, {driverPos.longitude.toFixed(4)}
        </Text>
      ) : !gpsReady ? (
        <Text style={styles.source}>Aguardando GPS do browser…</Text>
      ) : null}

      <View
        style={styles.pad}
        onLayout={(e) => {
          const w = e.nativeEvent.layout.width;
          if (w > 0 && Math.abs(w - mapWidth) > 8) setMapWidth(w);
        }}
      >
        <WebTileMap
          center={fit.center}
          zoom={fit.zoom}
          height={mapHeight}
          markers={markers}
          route={routeForMap}
          routePast={routePast}
          cityLabel={phase === 'to_shop' ? order.businessName : order.address}
          subtitle={
            routing
              ? 'Calculando rota…'
              : displayLeg
                ? `${routeLabel} · ${formatDistanceKm(displayLeg.distanceKm)}`
                : routeLabel
          }
          showHud
          onPress={fullscreen ? undefined : openFullscreen}
        />
      </View>

      {!fullscreen ? (
        <TouchableOpacity style={styles.btn} onPress={openFullscreen}>
          <Ionicons name="expand" size={16} color={theme.colors.primary} />
          <Text style={styles.btnTextAlt}>Abrir mapa em tela cheia</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    backgroundColor: theme.colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.colors.border,
    marginBottom: 14,
    overflow: 'hidden',
  },
  boxFeatured: {
    borderWidth: 2,
    borderColor: theme.colors.primary,
    backgroundColor: theme.colors.primaryLight,
    marginBottom: 0,
  },
  boxFull: {
    flex: 1,
    marginBottom: 0,
    borderRadius: 0,
    borderWidth: 0,
  },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  title: { fontWeight: '800', color: theme.colors.text, flex: 1 },
  meta: { color: theme.colors.primary, fontWeight: '700', fontSize: 12 },
  source: {
    color: theme.colors.textMuted,
    fontSize: 12,
    fontWeight: '600',
    paddingHorizontal: 14,
    marginTop: -4,
    marginBottom: 8,
  },
  gpsOk: {
    color: '#1D4ED8',
    fontSize: 12,
    fontWeight: '700',
    paddingHorizontal: 14,
    marginTop: -4,
    marginBottom: 8,
  },
  gpsAction: {
    paddingHorizontal: 14,
    marginTop: -4,
    marginBottom: 8,
    gap: 4,
  },
  gpsWarn: {
    color: '#B45309',
    fontSize: 12,
    fontWeight: '600',
  },
  pad: { paddingHorizontal: 10 },
  btn: {
    margin: 12,
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.primaryLight,
    borderRadius: 10,
    paddingVertical: 10,
  },
  btnTextAlt: { color: theme.colors.primary, fontWeight: '800' },
});
