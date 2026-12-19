import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ActivityIndicator,
  Platform,
} from 'react-native';
import MapView, { Marker, Polyline } from 'react-native-maps';
import * as Location from 'expo-location';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import type { Order } from '@/types';
import { theme } from '@/constants/theme';
import {
  isValidLatLng,
  regionFitting,
  resolveBusinessCoords,
  resolveDeliveryCoords,
  type LatLng,
} from '@/utils/orderGeo';
import { useDeliveryTarget } from '@/hooks/useDeliveryTarget';
import { deliveryTargetLabel, deliveryTargetShort } from '@/utils/deliveryTarget';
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
import { ActivateGpsButton } from '@/components/ActivateGpsButton';
import { requestLocationAccess } from '@/utils/requestLocationAccess';

type Props = {
  order: Order;
  /** Se true, acompanha GPS ao vivo do motoboy. */
  trackDriver?: boolean;
  /** Versão menor pro painel principal. */
  compact?: boolean;
  /** Destaque no painel: mapa maior + borda forte. */
  featured?: boolean;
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

/**
 * Mapa da corrida: melhor rota por ruas (OSRM) + GPS do motoboy.
 */
export function DriverRouteMap({
  order,
  trackDriver = true,
  compact = false,
  featured = false,
}: Props) {
  const mapRef = useRef<MapView>(null);
  const [driverPos, setDriverPos] = useState<LatLng | null>(null);
  const [gpsReady, setGpsReady] = useState(false);
  const [gpsDenied, setGpsDenied] = useState(false);
  const [gpsBusy, setGpsBusy] = useState(false);
  const [gpsAttempt, setGpsAttempt] = useState(0);
  const [gpsMessage, setGpsMessage] = useState<string | null>(null);
  const [leg, setLeg] = useState<RouteLeg | null>(null);
  const [routing, setRouting] = useState(false);
  const [routeVersion, setRouteVersion] = useState(0);

  const shop = useMemo(() => orderShop(order), [order]);
  const customerTarget = useDeliveryTarget(order);
  const customer = customerTarget.point ?? resolveDeliveryCoords(order.address || '');

  const phase = driverRoutePhase(order);

  const destination = phase === 'to_shop' ? shop : customer;
  /** Com GPS: Você → destino da fase. Sem GPS + to_shop: sem polyline falsa loja→cliente. */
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
  const destKey = `${target.latitude.toFixed(5)},${target.longitude.toFixed(5)}`;
  const bumpRoute = useCallback(() => setRouteVersion((v) => v + 1), []);

  const region = useMemo(
    () =>
      regionFitting(
        [
          shop,
          ...(phase === 'to_customer' || !driverPos ? [customer] : []),
          ...(driverPos ? [driverPos] : []),
          destination,
        ],
        1.45
      ),
    [shop, customer, driverPos, destination, phase]
  );

  const displayLeg = drawRoute
    ? leg ?? buildDeliveryLeg(origin, target, routeLabel)
    : buildDeliveryLeg(destination, destination, routeLabel);

  const fullRoute = useMemo(() => {
    const coords = leg?.coordinates;
    if (coords && coords.length >= 2) return smoothRouteForDisplay(coords, 56);
    if (!drawRoute) return [];
    return smoothRouteForDisplay(
      buildDeliveryLeg(origin, target, routeLabel).coordinates,
      56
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

  const { past: routePast, remaining: routeCoords } = useMemo(
    () => splitRouteProgress(fullRoute, driverPos),
    [fullRoute, driverPos]
  );

  useEffect(() => {
    setLeg(null);
  }, [phase, order.id]);

  // Melhor rota por ruas — só em fase/destino/GPS ou desvio (routeVersion)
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
        if (next.coordinates.length > 1) {
          mapRef.current?.fitToCoordinates(next.coordinates, {
            edgePadding: { top: 40, right: 28, bottom: 40, left: 28 },
            animated: true,
          });
        }
      })();
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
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

  useEffect(() => {
    if (!gpsReady || leg) return;
    mapRef.current?.fitToCoordinates(
      [shop, customer, ...(driverPos ? [driverPos] : [])],
      {
        edgePadding: { top: 48, right: 36, bottom: 48, left: 36 },
        animated: true,
      }
    );
  }, [gpsReady, order.id, shop, customer, driverPos, leg]);

  useEffect(() => {
    let cancelled = false;
    let sub: Location.LocationSubscription | null = null;

    void (async () => {
      if (!trackDriver) {
        if (!cancelled) setGpsReady(true);
        return;
      }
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
        setDriverPos({
          latitude: access.coords.latitude,
          longitude: access.coords.longitude,
        });
        setGpsReady(true);

        sub = await Location.watchPositionAsync(
          {
            accuracy: Location.Accuracy.Balanced,
            distanceInterval: 40,
            timeInterval: 5000,
          },
          (pos) => {
            if (cancelled) return;
            setDriverPos({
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
  }, [trackDriver, gpsAttempt]);

  async function openNav() {
    router.push({
      pathname: '/driver/nav/[id]' as any,
      params: { id: order.id },
    });
  }

  function openFullscreen() {
    router.push({
      pathname: '/driver/nav/[id]' as any,
      params: { id: order.id },
    });
  }

  return (
    <View
      style={[
        styles.wrap,
        compact && styles.wrapCompact,
        featured && styles.wrapFeatured,
      ]}
    >
      <View style={styles.header}>
        <Ionicons
          name="navigate-circle"
          size={featured ? 22 : 18}
          color="#7C3AED"
        />
        <Text style={[styles.headerTitle, featured && styles.headerTitleFeatured]}>
          {featured
            ? phase === 'done'
              ? 'Rota · entrega concluída'
              : phase === 'to_shop'
                ? 'Rota atual · indo à loja'
                : 'Rota atual · indo ao cliente'
            : compact
              ? 'GPS · corrida ativa'
              : 'Rota da entrega'}
        </Text>
        <Text
          style={[
            styles.badge,
            drawRoute && displayLeg.source === 'osrm' && styles.badgeBest,
          ]}
        >
          {phase === 'done'
            ? 'Concluída'
            : routing
              ? 'Calculando…'
              : !drawRoute
                ? 'Ative o GPS'
                : displayLeg.source === 'osrm'
                  ? 'Melhor rota'
                  : displayLeg.label}
        </Text>
      </View>

      <TouchableOpacity
        style={[
          styles.mapBox,
          compact && !featured && styles.mapBoxCompact,
          featured && styles.mapBoxFeatured,
        ]}
        activeOpacity={0.92}
        onPress={openFullscreen}
      >
        {!gpsReady ? (
          <View style={styles.loading}>
            <ActivityIndicator color="#7C3AED" />
            <Text style={styles.loadingText}>Preparando mapa…</Text>
          </View>
        ) : (
          <MapView
            ref={mapRef}
            style={styles.map}
            initialRegion={region}
            showsUserLocation={!!driverPos && Platform.OS !== 'web'}
            showsMyLocationButton={false}
            toolbarEnabled={false}
            pitchEnabled={false}
            scrollEnabled={false}
            zoomEnabled={false}
            pointerEvents="none"
          >
            {routePast.length > 1 ? (
              <Polyline
                coordinates={routePast}
                strokeColor="#9CA3AF"
                strokeWidth={featured ? 5 : compact ? 3.5 : 4}
                lineCap="round"
                lineJoin="round"
              />
            ) : null}
            {routeCoords.length > 1 ? (
              <>
                <Polyline
                  coordinates={routeCoords}
                  strokeColor="#FFFFFF"
                  strokeWidth={featured ? 10 : compact ? 8 : 9}
                  lineCap="round"
                  lineJoin="round"
                />
                <Polyline
                  coordinates={routeCoords}
                  strokeColor="#2563EB"
                  strokeWidth={featured ? 6 : compact ? 4 : 5}
                  lineCap="round"
                  lineJoin="round"
                />
              </>
            ) : null}
            <Marker
              coordinate={shop}
              title={
                phase === 'to_shop' ? `${order.businessName} · destino` : order.businessName
              }
              description="Retirada"
              pinColor="#D97706"
            />
            <Marker
              coordinate={customer}
              title={phase === 'to_customer' ? 'Cliente · destino' : 'Cliente'}
              description={
                customerTarget.source
                  ? deliveryTargetLabel(customerTarget.source)
                  : order.address
              }
              pinColor="#059669"
            />
            {driverPos ? (
              <Marker
                coordinate={driverPos}
                title="Você"
                description="Sua posição"
                pinColor="#2563EB"
              />
            ) : null}
          </MapView>
        )}
        <View style={styles.mapOverlay}>
          <Ionicons name="expand" size={16} color="#fff" />
          <Text style={styles.mapOverlayText}>
            {featured ? 'Toque · navegação tela cheia' : 'Toque para tela cheia · estilo Waze'}
          </Text>
        </View>
      </TouchableOpacity>

      <View style={styles.stats}>
        <View style={styles.stat}>
          <Text style={styles.statVal}>
            {drawRoute ? formatDistanceKm(displayLeg.distanceKm) : '—'}
          </Text>
          <Text style={styles.statLbl}>distância</Text>
        </View>
        <View style={styles.divider} />
        <View style={styles.stat}>
          <Text style={styles.statVal}>
            {drawRoute ? `~${displayLeg.minutes} min` : 'GPS'}
          </Text>
          <Text style={styles.statLbl}>estimativa</Text>
        </View>
        <View style={styles.divider} />
        <View style={styles.stat}>
          <Text style={styles.statVal}>
            {phase === 'to_shop' ? 'Loja' : 'Cliente'}
          </Text>
          <Text style={styles.statLbl}>
            {phase === 'to_customer' && customerTarget.source
              ? deliveryTargetShort(customerTarget.source)
              : 'destino'}
          </Text>
        </View>
      </View>

      {!featured ? (
        !compact ? (
          <>
            {gpsDenied ? (
              <View style={{ gap: 4 }}>
                <Text style={styles.hint}>
                  GPS sem permissão — mostrando rota loja → cliente. Ative para
                  traçar a partir de você.
                </Text>
                <ActivateGpsButton
                  busy={gpsBusy}
                  message={gpsMessage}
                  compact
                  onActivate={async () => {
                    setGpsBusy(true);
                    try {
                      const access = await requestLocationAccess();
                      if (access.ok && access.coords) {
                        setGpsDenied(false);
                        setGpsMessage(null);
                        setDriverPos({
                          latitude: access.coords.latitude,
                          longitude: access.coords.longitude,
                        });
                        setGpsAttempt((n) => n + 1);
                      } else {
                        setGpsMessage(access.message);
                      }
                    } finally {
                      setGpsBusy(false);
                    }
                  }}
                />
              </View>
            ) : (
              <Text style={styles.hint} numberOfLines={2}>
                {displayLeg.source === 'osrm'
                  ? 'Rota otimizada pelas ruas até o destino do pedido.'
                  : order.address}
              </Text>
            )}

            <TouchableOpacity
              style={styles.navBtn}
              onPress={openFullscreen}
              activeOpacity={0.85}
            >
              <Ionicons name="navigate" size={18} color="#fff" />
              <Text style={styles.navBtnText}>
                Navegação tela cheia
              </Text>
            </TouchableOpacity>
          </>
        ) : (
          <TouchableOpacity
            style={styles.navBtn}
            onPress={openFullscreen}
            activeOpacity={0.85}
          >
            <Ionicons name="navigate" size={18} color="#fff" />
            <Text style={styles.navBtnText}>
              Abrir navegação no Peça Já
            </Text>
          </TouchableOpacity>
        )
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    backgroundColor: theme.colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.colors.border,
    padding: 12,
    marginBottom: 14,
    gap: 10,
  },
  wrapCompact: {
    marginBottom: 12,
  },
  wrapFeatured: {
    borderWidth: 2,
    borderColor: '#7C3AED',
    backgroundColor: '#F5F3FF',
    padding: 14,
    marginBottom: 0,
    shadowColor: '#7C3AED',
    shadowOpacity: 0.18,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 6,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  headerTitle: {
    flex: 1,
    fontWeight: '800',
    fontSize: 15,
    color: theme.colors.text,
  },
  headerTitleFeatured: {
    fontSize: 16,
    color: '#4C1D95',
  },
  badge: {
    fontSize: 11,
    fontWeight: '700',
    color: '#6D28D9',
    backgroundColor: '#EDE9FE',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    overflow: 'hidden',
  },
  badgeBest: {
    color: '#065F46',
    backgroundColor: '#D1FAE5',
  },
  mapBox: {
    height: 220,
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: '#EDE9FE',
    position: 'relative',
  },
  mapBoxCompact: {
    height: 200,
  },
  mapBoxFeatured: {
    height: 260,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#C4B5FD',
  },
  map: { width: '100%', height: '100%' },
  mapOverlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingVertical: 8,
    paddingHorizontal: 12,
    backgroundColor: 'rgba(30, 27, 75, 0.78)',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  mapOverlayText: {
    color: '#fff',
    fontSize: 12,
    fontWeight: '700',
  },
  loading: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  loadingText: { color: theme.colors.textMuted, fontSize: 13 },
  stats: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F5F3FF',
    borderRadius: 12,
    paddingVertical: 10,
  },
  stat: { flex: 1, alignItems: 'center' },
  statVal: { fontWeight: '800', fontSize: 15, color: '#4C1D95' },
  statLbl: { fontSize: 11, color: theme.colors.textMuted, marginTop: 2 },
  divider: { width: 1, height: 28, backgroundColor: '#DDD6FE' },
  hint: {
    fontSize: 12,
    color: theme.colors.textMuted,
    lineHeight: 17,
  },
  navBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#7C3AED',
    borderRadius: 12,
    paddingVertical: 12,
  },
  navBtnText: { color: '#fff', fontWeight: '800', fontSize: 14 },
});
