/**
 * Estado + ação “Ativar GPS” para qualquer painel (cliente, entregador, lojista).
 * Se conceder, retoma sem reiniciar o app — só atualiza coords/status.
 */
import { useCallback, useEffect, useState } from 'react';
import {
  requestLocationAccess,
  type LocationAccessStatus,
  type LocationCoords,
} from '@/utils/requestLocationAccess';

export type ActivateGpsState = {
  status: LocationAccessStatus | 'idle' | 'ok';
  canAskAgain: boolean;
  busy: boolean;
  coords: LocationCoords | null;
  message: string | null;
  /** True quando o botão “Ativar GPS” deve aparecer. */
  needsActivation: boolean;
  activate: () => Promise<boolean>;
  /** Reavalia permissão atual sem forçar prompt (útil no mount). */
  refresh: () => Promise<void>;
};

type Options = {
  /** Se true, tenta ler GPS ao montar (sem bloquear a tela). */
  auto?: boolean;
  onGranted?: (coords: LocationCoords) => void;
};

export function useActivateGps(options: Options = {}): ActivateGpsState {
  const { auto = false, onGranted } = options;
  const [status, setStatus] = useState<ActivateGpsState['status']>('idle');
  const [canAskAgain, setCanAskAgain] = useState(true);
  const [busy, setBusy] = useState(false);
  const [coords, setCoords] = useState<LocationCoords | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const applyResult = useCallback(
    (result: Awaited<ReturnType<typeof requestLocationAccess>>) => {
      setCanAskAgain(result.canAskAgain);
      setMessage(result.ok ? null : result.message);
      if (result.ok && result.coords) {
        setCoords(result.coords);
        setStatus('ok');
        onGranted?.(result.coords);
        return true;
      }
      setStatus(result.status);
      return false;
    },
    [onGranted]
  );

  const activate = useCallback(async () => {
    // Sem await antes de requestLocationAccess — preserva o gesto no web.
    setBusy(true);
    setMessage('Pedindo localização…');
    try {
      const result = await requestLocationAccess();
      return applyResult(result);
    } finally {
      setBusy(false);
    }
  }, [applyResult]);

  const refresh = useCallback(async () => {
    setBusy(true);
    try {
      const result = await requestLocationAccess();
      applyResult(result);
    } finally {
      setBusy(false);
    }
  }, [applyResult]);

  useEffect(() => {
    if (!auto) return;
    void refresh();
    // só no mount / quando auto liga
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto]);

  const needsActivation =
    status === 'denied' ||
    status === 'unavailable' ||
    (status === 'idle' && !coords);

  return {
    status,
    canAskAgain,
    busy,
    coords,
    message,
    needsActivation,
    activate,
    refresh,
  };
}
