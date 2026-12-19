/**
 * Cenário mínimo para VER a rota no mapa (loja → cliente).
 * Abra: /driver/route-demo
 * Origem = GPS real do dispositivo. Mock de posição só se GPS falhar (avisado na tela)
 * ou via ?simLat=&simLng= / botão QA explícito.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Platform } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { BackHeader } from '@/components/BackHeader';
import { MobileShell } from '@/components/MobileShell';
import { DriverRouteMap } from '@/components/DriverRouteMap';
import type { Order } from '@/types';
import { theme } from '@/constants/theme';
import type { LatLng } from '@/utils/orderGeo';
import { requestLocationAccess } from '@/utils/requestLocationAccess';

const SHOP = { latitude: -13.0072, longitude: -41.3695 };
const CUSTOMER = { latitude: -13.0038, longitude: -41.3689 };
/** São Paulo — só QA explícito (não é padrão). */
const FAR_GPS: LatLng = { latitude: -23.5505, longitude: -46.6333 };

function buildDemoOrder(phase: 'to_shop' | 'to_customer'): Order {
  const now = new Date().toISOString();
  return {
    id: 'demo_route_gps_iago',
    userId: 'demo_customer',
    businessId: 'demo_fair_pizza',
    businessName: 'Demo Pizzaria · Jalapão',
    businessImage: '',
    businessLatitude: SHOP.latitude,
    businessLongitude: SHOP.longitude,
    items: [],
    subtotal: 29.9,
    deliveryFee: 5,
    total: 34.9,
    status: phase === 'to_customer' ? 'saiu_entrega' : 'preparando',
    createdAt: now,
    updatedAt: now,
    estimatedDelivery: '30-40 min',
    address: 'Rua das Flores, 120 — Mucugê',
    city: 'Mucugê',
    paymentMethod: 'pix',
    deliveryLatitude: CUSTOMER.latitude,
    deliveryLongitude: CUSTOMER.longitude,
    kitchenReadyAt: now,
    pickupCode: '4821',
    deliveryCode: '7390',
    pickupVerifiedAt: phase === 'to_customer' ? now : undefined,
    driverId: 'demo_fleet',
    driverName: 'Iago (demo)',
  };
}

function parseCoord(raw: unknown): number | null {
  const n = Number(Array.isArray(raw) ? raw[0] : raw);
  return Number.isFinite(n) ? n : null;
}

export default function DriverRouteDemoScreen() {
  const params = useLocalSearchParams<{ simLat?: string; simLng?: string }>();
  const [phase, setPhase] = useState<'to_shop' | 'to_customer'>('to_shop');
  const [forceFar, setForceFar] = useState(false);
  const [gpsOk, setGpsOk] = useState<boolean | null>(null);
  const order = useMemo(() => buildDemoOrder(phase), [phase]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const access = await requestLocationAccess();
      if (cancelled) return;
      setGpsOk(!!(access.ok && access.coords));
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const urlOverride = useMemo(() => {
    const lat = parseCoord(params.simLat);
    const lng = parseCoord(params.simLng);
    if (lat == null || lng == null) return null;
    if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
    return { latitude: lat, longitude: lng } as LatLng;
  }, [params.simLat, params.simLng]);

  // GPS real tem prioridade. Override só com QA explícito (URL ou botão).
  const overrideDriverPos = urlOverride ?? (forceFar ? FAR_GPS : null);

  return (
    <MobileShell style={styles.screen}>
      <BackHeader title="Demo rota GPS" fallbackHref="/driver" />
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title}>Veja a rota no mapa</Text>
        <Text style={styles.sub}>
          Destinos do pedido (loja/cliente) são mock em Mucugê. A sua posição no mapa vem do
          GPS real do aparelho — sem forçar cidade.
        </Text>

        {gpsOk === false && !overrideDriverPos ? (
          <Text style={styles.warn}>
            GPS indisponível. Ative a localização no browser ou use o botão QA abaixo só para
            teste.
          </Text>
        ) : null}
        {overrideDriverPos ? (
          <Text style={styles.warn}>
            Origem simulada ativa (QA). Desligue o botão / tire ?simLat da URL para voltar ao GPS
            real.
          </Text>
        ) : gpsOk ? (
          <Text style={styles.ok}>GPS real ativo — origem = sua posição.</Text>
        ) : null}

        <View style={styles.tabs}>
          <TouchableOpacity
            style={[styles.tab, phase === 'to_shop' && styles.tabOn]}
            onPress={() => setPhase('to_shop')}
          >
            <Text style={[styles.tabText, phase === 'to_shop' && styles.tabTextOn]}>
              1 · Até a loja
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.tab, phase === 'to_customer' && styles.tabOn]}
            onPress={() => setPhase('to_customer')}
          >
            <Text style={[styles.tabText, phase === 'to_customer' && styles.tabTextOn]}>
              2 · Até o cliente
            </Text>
          </TouchableOpacity>
        </View>

        {Platform.OS === 'web' ? (
          <TouchableOpacity
            style={[styles.farBtn, forceFar && styles.farBtnOn]}
            onPress={() => setForceFar((v) => !v)}
          >
            <Text style={[styles.farBtnText, forceFar && styles.farBtnTextOn]}>
              {forceFar
                ? 'QA: origem São Paulo · toque p/ GPS real'
                : 'QA opcional: simular GPS em São Paulo'}
            </Text>
          </TouchableOpacity>
        ) : null}

        <Text style={styles.phaseHint}>
          {phase === 'to_shop'
            ? 'Destino: comércio (retirada). Código 4821 no balcão.'
            : 'Destino: cliente (saiu_entrega + pickupVerifiedAt). Código cliente 7390.'}
        </Text>

        <DriverRouteMap
          order={order}
          trackDriver
          featured
          overrideDriverPos={overrideDriverPos}
        />

        <View style={styles.coords}>
          <Text style={styles.coordsTitle}>Destinos mock do pedido</Text>
          <Text style={styles.coordsLine}>
            Loja: {SHOP.latitude.toFixed(5)}, {SHOP.longitude.toFixed(5)}
          </Text>
          <Text style={styles.coordsLine}>
            Cliente: {CUSTOMER.latitude.toFixed(5)}, {CUSTOMER.longitude.toFixed(5)}
          </Text>
          <Text style={[styles.coordsLine, { marginTop: 6 }]}>
            Entregador: GPS do dispositivo (não Mucugê).
          </Text>
        </View>
      </ScrollView>
    </MobileShell>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.colors.background },
  content: { padding: 16, paddingBottom: 48, gap: 12 },
  title: { fontSize: 20, fontWeight: '800', color: theme.colors.text },
  sub: { fontSize: 14, lineHeight: 20, color: theme.colors.textSecondary },
  warn: {
    fontSize: 13,
    fontWeight: '700',
    color: '#B45309',
    backgroundColor: '#FFFBEB',
    padding: 12,
    borderRadius: 12,
  },
  ok: {
    fontSize: 13,
    fontWeight: '700',
    color: '#047857',
    backgroundColor: '#ECFDF5',
    padding: 12,
    borderRadius: 12,
  },
  tabs: { flexDirection: 'row', gap: 8 },
  tab: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.border,
    alignItems: 'center',
  },
  tabOn: { backgroundColor: '#EDE9FE', borderColor: '#7C3AED' },
  tabText: { fontWeight: '700', color: theme.colors.textMuted },
  tabTextOn: { color: '#5B21B6' },
  farBtn: {
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#93C5FD',
  },
  farBtnOn: { backgroundColor: '#DBEAFE', borderColor: '#2563EB' },
  farBtnText: { fontWeight: '700', color: '#1D4ED8', textAlign: 'center' },
  farBtnTextOn: { color: '#1E3A8A' },
  phaseHint: {
    fontSize: 13,
    fontWeight: '600',
    color: '#5B21B6',
    backgroundColor: '#F5F3FF',
    padding: 12,
    borderRadius: 12,
  },
  coords: {
    marginTop: 4,
    padding: 12,
    borderRadius: 12,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.border,
    gap: 4,
  },
  coordsTitle: { fontWeight: '800', color: theme.colors.text, marginBottom: 4 },
  coordsLine: { fontSize: 12, color: theme.colors.textSecondary, fontFamily: 'monospace' },
});
