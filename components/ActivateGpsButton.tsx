/**
 * Botão visível “Ativar GPS” — cliente, entregador e comerciante.
 * No toque: pede permissão de novo (web/nativo) e retoma o fluxo sem reiniciar.
 *
 * Web: usa Pressable + onPress síncrono (sem await interno) para preservar o gesto
 * que libera o prompt de geolocalização do browser.
 */
import React, { useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { theme } from '@/constants/theme';

type Props = {
  /** Chamado no toque — deve chamar requestLocationAccess() direto (sem await antes). */
  onActivate: () => void | Promise<void>;
  busy?: boolean;
  /** Se false, no nativo o botão abre ajustes do sistema. */
  canAskAgain?: boolean;
  /** Mensagem clara quando negou / falhou. */
  message?: string | null;
  /** Título curto. Default: Ativar GPS */
  title?: string;
  compact?: boolean;
};

export function ActivateGpsButton({
  onActivate,
  busy: busyProp = false,
  canAskAgain = true,
  message,
  title = 'Ativar GPS',
  compact = false,
}: Props) {
  const [localBusy, setLocalBusy] = useState(false);
  const busy = busyProp || localBusy;
  const openSettingsFallback = !canAskAgain && Platform.OS !== 'web';
  const actionLabel = openSettingsFallback
    ? 'Abrir ajustes do celular'
    : busy
      ? 'Ativando GPS…'
      : title;

  function handlePress() {
    if (busy) return;
    if (openSettingsFallback) {
      void Linking.openSettings();
      return;
    }
    // Não await aqui — dispara no mesmo tick do clique (user activation).
    const maybePromise = onActivate();
    if (maybePromise && typeof (maybePromise as Promise<void>).then === 'function') {
      setLocalBusy(true);
      void (maybePromise as Promise<void>).finally(() => setLocalBusy(false));
    }
  }

  return (
    <View style={[styles.wrap, compact && styles.wrapCompact]}>
      <Pressable
        style={({ pressed }) => [styles.btn, busy && styles.btnBusy, pressed && styles.btnPressed]}
        disabled={busy}
        accessibilityRole="button"
        accessibilityLabel={actionLabel}
        accessibilityState={{ busy, disabled: busy }}
        onPress={handlePress}
      >
        {busy ? (
          <ActivityIndicator color="#fff" />
        ) : (
          <Ionicons name="locate" size={18} color="#fff" />
        )}
        <Text style={styles.btnText}>{actionLabel}</Text>
      </Pressable>
      {message ? <Text style={styles.hint}>{message}</Text> : null}
      {!message && openSettingsFallback ? (
        <Text style={styles.hint}>
          Localização bloqueada. Libere o Peça Já nos ajustes e volte aqui.
        </Text>
      ) : null}
      {!message && !openSettingsFallback && Platform.OS === 'web' ? (
        <Text style={styles.hint}>
          Toque para o browser pedir localização. Se já bloqueou, permita no cadeado e toque de
          novo.
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: 8,
    marginVertical: 8,
  },
  wrapCompact: {
    marginVertical: 4,
  },
  btn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#2563EB',
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 16,
    cursor: 'pointer' as unknown as undefined,
  },
  btnBusy: { opacity: 0.75 },
  btnPressed: { opacity: 0.88 },
  btnText: {
    color: '#fff',
    fontWeight: '800',
    fontSize: 15,
  },
  hint: {
    fontSize: 12,
    lineHeight: 17,
    color: theme.colors.textSecondary,
    fontWeight: '600',
  },
});
