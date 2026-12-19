/**
 * Pedido unificado de GPS — web (navigator.geolocation) + nativo (expo-location).
 *
 * WEB CRÍTICO: getCurrentPosition deve ser chamado no mesmo tick do toque do usuário.
 * Qualquer `await` antes (ex.: permissions.query) consome o user-activation do Chrome
 * e o prompt de localização NÃO abre — parece que o botão “não faz nada”.
 */
import { Platform } from 'react-native';
import * as Location from 'expo-location';

export type LocationAccessStatus = 'granted' | 'denied' | 'unavailable';

export type LocationCoords = {
  latitude: number;
  longitude: number;
  accuracy?: number | null;
  heading?: number | null;
};

export type LocationAccessResult = {
  ok: boolean;
  status: LocationAccessStatus;
  canAskAgain: boolean;
  coords?: LocationCoords;
  message: string;
};

function deniedResult(canAskAgain: boolean, message: string): LocationAccessResult {
  return { ok: false, status: 'denied', canAskAgain, message };
}

function unavailableResult(message: string): LocationAccessResult {
  return { ok: false, status: 'unavailable', canAskAgain: true, message };
}

/**
 * Web: dispara getCurrentPosition imediatamente (sem await prévio).
 * permissions.query só depois, só para enriquecer a mensagem de erro.
 */
function requestWebAccess(): Promise<LocationAccessResult> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return Promise.resolve(
      unavailableResult(
        'Este browser não tem geolocalização. Use Chrome/Edge ou o app no celular.'
      )
    );
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = (result: LocationAccessResult) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        finish({
          ok: true,
          status: 'granted',
          canAskAgain: true,
          coords: {
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
            accuracy: pos.coords.accuracy,
            heading:
              typeof pos.coords.heading === 'number' && pos.coords.heading >= 0
                ? pos.coords.heading
                : null,
          },
          message: 'GPS ativo',
        });
      },
      (err) => {
        // Enriquecer mensagem sem bloquear o gesto (query em paralelo pós-erro).
        const code = err?.code;
        const apply = (queryState: PermissionState | 'unsupported') => {
          const permanentlyBlocked = queryState === 'denied';
          if (code === 1 || permanentlyBlocked) {
            finish(
              deniedResult(
                !permanentlyBlocked,
                permanentlyBlocked
                  ? 'Localização bloqueada neste site. No cadeado da barra, mude para Permitir e toque em Ativar GPS de novo.'
                  : 'Você negou a localização. Toque em Ativar GPS para tentar de novo.'
              )
            );
            return;
          }
          if (code === 3) {
            finish(
              unavailableResult(
                'GPS demorou demais. Confira se a localização do aparelho está ligada e toque de novo.'
              )
            );
            return;
          }
          finish(
            unavailableResult(
              'Não deu para ler o GPS agora (sem sinal). Toque em Ativar GPS de novo.'
            )
          );
        };

        if (navigator.permissions?.query) {
          void navigator.permissions
            .query({ name: 'geolocation' })
            .then((r) => apply(r.state))
            .catch(() => apply('unsupported'));
        } else {
          apply('unsupported');
        }
      },
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 }
    );
  });
}

async function requestNativeAccess(): Promise<LocationAccessResult> {
  try {
    let perm = await Location.getForegroundPermissionsAsync();
    if (!perm.granted) {
      perm = await Location.requestForegroundPermissionsAsync();
    }
    if (!perm.granted) {
      return deniedResult(
        perm.canAskAgain !== false,
        perm.canAskAgain === false
          ? 'Localização bloqueada. Abra os ajustes do celular e permita o Peça Já.'
          : 'Permissão negada. Toque em Ativar GPS para tentar de novo.'
      );
    }

    if (Platform.OS === 'android') {
      const servicesOn = await Location.hasServicesEnabledAsync().catch(() => true);
      if (!servicesOn) {
        await Location.enableNetworkProviderAsync().catch(() => {});
      }
    }

    const pos = await Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.Balanced,
    });
    return {
      ok: true,
      status: 'granted',
      canAskAgain: true,
      coords: {
        latitude: pos.coords.latitude,
        longitude: pos.coords.longitude,
        accuracy: pos.coords.accuracy,
        heading:
          typeof pos.coords.heading === 'number' && pos.coords.heading >= 0
            ? pos.coords.heading
            : null,
      },
      message: 'GPS ativo',
    };
  } catch {
    return unavailableResult(
      'Não deu para ler o GPS. Ative a localização do aparelho e toque em Ativar GPS.'
    );
  }
}

/** Pede permissão + lê uma posição. Chamar DIRETO no onPress (sem await antes). */
export async function requestLocationAccess(): Promise<LocationAccessResult> {
  if (Platform.OS === 'web') return requestWebAccess();
  return requestNativeAccess();
}
