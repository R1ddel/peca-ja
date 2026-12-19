/**
 * Detecta desvio da polyline e pede recálculo (OSRM) sem ação do entregador.
 * Debounce evita spam de fetch a cada tick do GPS.
 */
import { useEffect, useRef } from 'react';
import type { LatLng } from '@/utils/orderGeo';
import {
  OFF_ROUTE_THRESHOLD_M,
  isOffRoute,
} from '@/utils/driverRoute';

type Opts = {
  enabled: boolean;
  driverPos: LatLng | null;
  routeCoords: LatLng[];
  /** Dispara novo cálculo da posição atual → destino. */
  onRecalc: () => void;
  /** Aviso ao detectar desvio (antes do debounce fechar). */
  onOffRoute?: () => void;
  /** Aviso ao disparar o recálculo. */
  onRecalcStart?: () => void;
  thresholdM?: number;
  /** Espera estável fora da rota antes de recalcular (ms). */
  debounceMs?: number;
  /** Cooldown mínimo entre recalculos (ms). */
  cooldownMs?: number;
};

export function useOffRouteRecalc({
  enabled,
  driverPos,
  routeCoords,
  onRecalc,
  onOffRoute,
  onRecalcStart,
  thresholdM = OFF_ROUTE_THRESHOLD_M,
  debounceMs = 2200,
  cooldownMs = 8000,
}: Opts) {
  const lastRecalcAt = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onRecalcRef = useRef(onRecalc);
  onRecalcRef.current = onRecalc;
  const onOffRouteRef = useRef(onOffRoute);
  onOffRouteRef.current = onOffRoute;
  const onRecalcStartRef = useRef(onRecalcStart);
  onRecalcStartRef.current = onRecalcStart;
  const warnedOff = useRef(false);

  useEffect(() => {
    if (!enabled || !driverPos || routeCoords.length < 2) {
      if (timer.current) {
        clearTimeout(timer.current);
        timer.current = null;
      }
      warnedOff.current = false;
      return;
    }

    if (!isOffRoute(driverPos, routeCoords, thresholdM)) {
      if (timer.current) {
        clearTimeout(timer.current);
        timer.current = null;
      }
      warnedOff.current = false;
      return;
    }

    if (!warnedOff.current) {
      warnedOff.current = true;
      onOffRouteRef.current?.();
    }

    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const now = Date.now();
      if (now - lastRecalcAt.current < cooldownMs) return;
      lastRecalcAt.current = now;
      onRecalcStartRef.current?.();
      onRecalcRef.current();
    }, debounceMs);

    return () => {
      if (timer.current) {
        clearTimeout(timer.current);
        timer.current = null;
      }
    };
  }, [
    enabled,
    driverPos?.latitude,
    driverPos?.longitude,
    routeCoords,
    thresholdM,
    debounceMs,
    cooldownMs,
  ]);
}
