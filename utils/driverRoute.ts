/**
 * Rota do entregador — melhor caminho por ruas (OSRM) + fallback local.
 */
import type { LatLng } from '@/utils/orderGeo';
import type { Order } from '@/types';

const EARTH_KM = 6371;
const OSRM_BASE = 'https://router.project-osrm.org/route/v1/driving';

/**
 * Destino da rota amarrado nos códigos:
 * - aceitou / preparando → to_shop (entregador → comércio)
 * - código de retirada OK (pickupVerifiedAt / saiu_entrega) → to_customer
 * - código do cliente OK (entregue) → done (encerra rota)
 */
export type DriverRoutePhase = 'to_shop' | 'to_customer' | 'done';

export function driverRoutePhase(
  order: Pick<Order, 'status' | 'pickupVerifiedAt' | 'deliveryVerifiedAt'>
): DriverRoutePhase {
  if (
    order.status === 'entregue' ||
    order.status === 'cancelado' ||
    !!order.deliveryVerifiedAt
  ) {
    return 'done';
  }
  if (order.pickupVerifiedAt || order.status === 'saiu_entrega') {
    return 'to_customer';
  }
  return 'to_shop';
}

export function haversineKm(a: LatLng, b: LatLng): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.latitude - a.latitude);
  const dLng = toRad(b.longitude - a.longitude);
  const lat1 = toRad(a.latitude);
  const lat2 = toRad(b.latitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return EARTH_KM * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export function formatDistanceKm(km: number): string {
  if (!Number.isFinite(km) || km < 0) return '—';
  if (km < 1) return `${Math.round(km * 1000)} m`;
  return `${km.toFixed(1).replace('.', ',')} km`;
}

/** ETA em moto urbana (~22 km/h) + 2 min de margem. */
export function estimateMinutes(km: number): number {
  if (!Number.isFinite(km) || km <= 0) return 1;
  return Math.max(1, Math.round((km / 22) * 60) + 2);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Arredonda coords p/ evitar refetch a cada metro do GPS. */
export function routeKey(a: LatLng, b: LatLng): string {
  const r = (n: number) => n.toFixed(4);
  return `${r(a.latitude)},${r(a.longitude)}>${r(b.latitude)},${r(b.longitude)}`;
}

/**
 * Fallback offline: curva estável A→B (nunca falha).
 */
export function buildRouteCoordinates(
  from: LatLng,
  to: LatLng,
  steps = 28
): LatLng[] {
  const n = Math.max(8, Math.min(60, steps));
  const midLat = (from.latitude + to.latitude) / 2;
  const midLng = (from.longitude + to.longitude) / 2;
  const dLat = to.latitude - from.latitude;
  const dLng = to.longitude - from.longitude;
  const dist = Math.sqrt(dLat * dLat + dLng * dLng) || 0.001;
  const bend = Math.min(0.0045, dist * 0.22);
  const seed =
    Math.abs(from.latitude * 1000) +
    Math.abs(to.longitude * 1000) +
    Math.abs(dLat * 500);
  const sign = seed % 2 === 0 ? 1 : -1;
  const ctrl: LatLng = {
    latitude: midLat + sign * (-dLng / dist) * bend,
    longitude: midLng + sign * (dLat / dist) * bend,
  };

  const out: LatLng[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const lat =
      (1 - t) * (1 - t) * from.latitude +
      2 * (1 - t) * t * ctrl.latitude +
      t * t * to.latitude;
    const lng =
      (1 - t) * (1 - t) * from.longitude +
      2 * (1 - t) * t * ctrl.longitude +
      t * t * to.longitude;
    out.push({
      latitude: Math.round(lat * 1e6) / 1e6,
      longitude: Math.round(lng * 1e6) / 1e6,
    });
  }
  return out;
}

export type RouteSource = 'osrm' | 'local';

export type RouteLeg = {
  from: LatLng;
  to: LatLng;
  coordinates: LatLng[];
  distanceKm: number;
  minutes: number;
  label: string;
  source: RouteSource;
};

export function buildDeliveryLeg(
  from: LatLng,
  to: LatLng,
  label: string
): RouteLeg {
  const coordinates = buildRouteCoordinates(from, to);
  const distanceKm = haversineKm(from, to);
  return {
    from,
    to,
    coordinates,
    distanceKm,
    minutes: estimateMinutes(distanceKm),
    label,
    source: 'local',
  };
}

type OsrmRoute = {
  distance: number;
  duration: number;
  geometry?: { coordinates?: [number, number][] };
};

/**
 * Melhor rota por ruas (OSRM público) com retry.
 * Escolhe a alternativa com menor distância. Em falha → fallback local (nunca quebra a tela).
 */
export async function resolveBestRouteLeg(
  from: LatLng,
  to: LatLng,
  label: string
): Promise<RouteLeg> {
  const fallback = buildDeliveryLeg(from, to, label);
  const url =
    `${OSRM_BASE}/` +
    `${from.longitude},${from.latitude};${to.longitude},${to.latitude}` +
    `?overview=full&geometries=geojson&alternatives=true&steps=false`;

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      const response = await fetch(url, { signal: controller.signal });
      clearTimeout(timer);

      if (!response.ok) {
        if (attempt < 2 && (response.status >= 500 || response.status === 429)) {
          await new Promise((r) => setTimeout(r, 280 * (attempt + 1)));
          continue;
        }
        return fallback;
      }

      const data = (await response.json()) as {
        code?: string;
        routes?: OsrmRoute[];
      };

      if (data.code !== 'Ok' || !data.routes?.length) return fallback;

      const best = data.routes.reduce((a, b) =>
        a.distance <= b.distance ? a : b
      );
      const raw = best.geometry?.coordinates;
      if (!raw?.length) return fallback;

      const coordinates: LatLng[] = raw.map(([lng, lat]) => ({
        latitude: lat,
        longitude: lng,
      }));

      const distanceKm = best.distance / 1000;
      const minutes = Math.max(1, Math.round(best.duration / 60));

      return {
        from,
        to,
        coordinates,
        distanceKm,
        minutes,
        label,
        source: 'osrm',
      };
    } catch {
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 280 * (attempt + 1)));
        continue;
      }
      return fallback;
    }
  }
  return fallback;
}

/**
 * Reduz pontos da polyline p/ desenho (SVG / MapView).
 * Mantém início e fim; amostragem uniforme no meio.
 */
export function thinRouteCoordinates(coords: LatLng[], maxPoints = 72): LatLng[] {
  if (!coords.length) return [];
  if (coords.length <= maxPoints) return coords;
  const out: LatLng[] = [];
  const last = coords.length - 1;
  const step = last / (maxPoints - 1);
  for (let i = 0; i < maxPoints; i++) {
    const idx = Math.min(last, Math.round(i * step));
    out.push(coords[idx]);
  }
  return out;
}

/**
 * Polyline limpa estilo Uber/99: menos vértices, sem “pontilhado” visual.
 * Douglas–Peucker aproximado em graus (tolerância ~8–15 m em latitude).
 */
export function smoothRouteForDisplay(coords: LatLng[], maxPoints = 48): LatLng[] {
  if (coords.length <= 2) return coords;
  const tol = 0.00008; // ~9 m
  const keep = new Array(coords.length).fill(false);
  keep[0] = true;
  keep[coords.length - 1] = true;

  function perpDist(p: LatLng, a: LatLng, b: LatLng): number {
    const dx = b.longitude - a.longitude;
    const dy = b.latitude - a.latitude;
    if (dx === 0 && dy === 0) {
      return Math.hypot(p.latitude - a.latitude, p.longitude - a.longitude);
    }
    const t = Math.max(
      0,
      Math.min(
        1,
        ((p.longitude - a.longitude) * dx + (p.latitude - a.latitude) * dy) /
          (dx * dx + dy * dy)
      )
    );
    const projLat = a.latitude + t * dy;
    const projLng = a.longitude + t * dx;
    return Math.hypot(p.latitude - projLat, p.longitude - projLng);
  }

  function simplify(i0: number, i1: number) {
    if (i1 <= i0 + 1) return;
    let maxD = 0;
    let maxI = i0;
    const a = coords[i0];
    const b = coords[i1];
    for (let i = i0 + 1; i < i1; i++) {
      const d = perpDist(coords[i], a, b);
      if (d > maxD) {
        maxD = d;
        maxI = i;
      }
    }
    if (maxD > tol) {
      keep[maxI] = true;
      simplify(i0, maxI);
      simplify(maxI, i1);
    }
  }

  simplify(0, coords.length - 1);
  const simplified = coords.filter((_, i) => keep[i]);
  return thinRouteCoordinates(simplified, maxPoints);
}

type RouteProjection = {
  point: LatLng;
  /** Índice do segmento A→B (coords[i] → coords[i+1]). */
  segmentIndex: number;
  meters: number;
};

/** Projeta o GPS no ponto mais próximo da polyline. */
export function closestPointOnRoute(
  point: LatLng,
  coords: LatLng[]
): RouteProjection | null {
  if (!coords.length) return null;
  if (coords.length === 1) {
    return {
      point: coords[0],
      segmentIndex: 0,
      meters: haversineKm(point, coords[0]) * 1000,
    };
  }

  let best: RouteProjection | null = null;
  for (let i = 0; i < coords.length - 1; i++) {
    const a = coords[i];
    const b = coords[i + 1];
    const dx = b.longitude - a.longitude;
    const dy = b.latitude - a.latitude;
    let t = 0;
    if (dx !== 0 || dy !== 0) {
      t = Math.max(
        0,
        Math.min(
          1,
          ((point.longitude - a.longitude) * dx + (point.latitude - a.latitude) * dy) /
            (dx * dx + dy * dy)
        )
      );
    }
    const proj: LatLng = {
      latitude: a.latitude + t * dy,
      longitude: a.longitude + t * dx,
    };
    const m = haversineKm(point, proj) * 1000;
    if (!best || m < best.meters) {
      best = { point: proj, segmentIndex: i, meters: m };
    }
  }
  return best;
}

/** Distância mínima (metros) do ponto até a polyline da rota. */
export function distanceToRouteMeters(point: LatLng, coords: LatLng[]): number {
  const hit = closestPointOnRoute(point, coords);
  return hit ? hit.meters : Number.POSITIVE_INFINITY;
}

/**
 * Progresso na rota: trecho já passado (cinza) + restante (azul).
 * Corta no ponto projetado do GPS sobre a polyline.
 */
export function splitRouteProgress(
  coords: LatLng[],
  driverPos: LatLng | null | undefined
): { past: LatLng[]; remaining: LatLng[] } {
  if (!coords.length) return { past: [], remaining: [] };
  if (!driverPos || coords.length < 2) {
    return { past: [], remaining: coords };
  }

  const hit = closestPointOnRoute(driverPos, coords);
  if (!hit) return { past: [], remaining: coords };

  const i = hit.segmentIndex;
  const past = [...coords.slice(0, i + 1), hit.point];
  const remaining = [hit.point, ...coords.slice(i + 1)];

  // Evita polyline de 1 ponto
  return {
    past: past.length >= 2 ? past : [],
    remaining: remaining.length >= 2 ? remaining : coords.slice(-2),
  };
}

/** Limiar típico de desvio urbano (~45 m) antes de recalcular. */
export const OFF_ROUTE_THRESHOLD_M = 45;

export function isOffRoute(
  point: LatLng,
  coords: LatLng[],
  thresholdM = OFF_ROUTE_THRESHOLD_M
): boolean {
  if (coords.length < 2) return false;
  return distanceToRouteMeters(point, coords) > thresholdM;
}

/** Interpola um ponto ao longo da polyline (0..1). */
export function pointAlongRoute(coords: LatLng[], t: number): LatLng {
  if (!coords.length) return { latitude: 0, longitude: 0 };
  if (coords.length === 1) return coords[0];
  const clamped = Math.max(0, Math.min(1, t));
  const f = clamped * (coords.length - 1);
  const i = Math.floor(f);
  const frac = f - i;
  const a = coords[i];
  const b = coords[Math.min(i + 1, coords.length - 1)];
  return {
    latitude: lerp(a.latitude, b.latitude, frac),
    longitude: lerp(a.longitude, b.longitude, frac),
  };
}
