/**
 * Publica GPS do entregador na frota (cliente/comércio veem a rota).
 * Sem permissão ou sem leitura, não envia posição vazia — isso apagava o ponto no mapa.
 *
 * No web, a 1ª solicitação pode falhar (gesto do usuário / permissão do browser).
 * `retry()` reabre o pedido — o banner GPS chama isso no toque.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import * as Location from 'expo-location';
import { fleetHeartbeat } from '@/services/fleetClient';
import { requestLocationAccess } from '@/utils/requestLocationAccess';

type Presence = {
  fleetId: string;
  applicationId: string;
  name: string;
  phone: string;
  city?: string;
};

export type DriverGpsStatus = 'idle' | 'ok' | 'denied' | 'unavailable';

export type DriverGpsPublish = {
  status: DriverGpsStatus;
  /** Re-pede permissão + relê GPS (obrigatório no web após negar ou bloquear). */
  retry: () => void;
};

type RetryListener = () => void;
const retryListeners = new Set<RetryListener>();

/** Outros mapas (ex.: DriverRouteMap web) reagem ao toque “permitir GPS”. */
export function subscribeDriverGpsRetry(listener: RetryListener): () => void {
  retryListeners.add(listener);
  return () => {
    retryListeners.delete(listener);
  };
}

/** Dispara remount/relê de mapas que escutam o retry (DriverRouteMap etc.). */
export function requestDriverGpsRetry() {
  retryListeners.forEach((listener) => {
    try {
      listener();
    } catch {
      /* ignore */
    }
  });
}

export function usePublishDriverLocation(
  presence: Presence | null,
  enabled: boolean
): DriverGpsPublish {
  const presenceRef = useRef(presence);
  presenceRef.current = presence;
  const [status, setStatus] = useState<DriverGpsStatus>('idle');
  const [attempt, setAttempt] = useState(0);

  const retry = useCallback(() => {
    requestDriverGpsRetry();
    setAttempt((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!enabled || !presence) {
      setStatus('idle');
      return;
    }
    let alive = true;
    let sub: Location.LocationSubscription | null = null;

    const push = async (latitude: number, longitude: number, heading?: number) => {
      const p = presenceRef.current;
      if (!p || !alive) return;
      await fleetHeartbeat({
        fleetId: p.fleetId,
        applicationId: p.applicationId,
        name: p.name,
        phone: p.phone,
        online: true,
        latitude,
        longitude,
        heading,
        city: p.city,
      });
    };

    let beat: ReturnType<typeof setInterval> | null = null;

    void (async () => {
      try {
        const access = await requestLocationAccess();
        if (!alive) return;
        if (!access.ok || !access.coords) {
          setStatus(access.status === 'unavailable' ? 'unavailable' : 'denied');
          return;
        }
        const current = access.coords;
        await push(
          current.latitude,
          current.longitude,
          typeof current.heading === 'number' ? current.heading : undefined
        );
        if (!alive) return;
        setStatus('ok');

        sub = await Location.watchPositionAsync(
          {
            accuracy: Location.Accuracy.Balanced,
            distanceInterval: 25,
            timeInterval: 4000,
          },
          (pos) => {
            if (!alive) return;
            setStatus('ok');
            void push(
              pos.coords.latitude,
              pos.coords.longitude,
              typeof pos.coords.heading === 'number' && pos.coords.heading >= 0
                ? pos.coords.heading
                : undefined
            );
          }
        );

        beat = setInterval(() => {
          void (async () => {
            if (!alive) return;
            try {
              const again = await requestLocationAccess();
              if (!again.ok || !again.coords) {
                if (alive) setStatus('unavailable');
                return;
              }
              await push(
                again.coords.latitude,
                again.coords.longitude,
                typeof again.coords.heading === 'number'
                  ? again.coords.heading
                  : undefined
              );
              if (alive) setStatus('ok');
            } catch {
              if (alive) setStatus('unavailable');
            }
          })();
        }, 12_000);
        if (!alive) {
          clearInterval(beat);
          beat = null;
        }
      } catch {
        if (alive) setStatus('unavailable');
      }
    })();

    return () => {
      alive = false;
      sub?.remove();
      if (beat) clearInterval(beat);
    };
  }, [enabled, presence?.fleetId, presence?.applicationId, attempt]);

  return { status, retry };
}
