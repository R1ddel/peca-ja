import React, { useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { DriverGpsStatus } from '@/hooks/usePublishDriverLocation';
import { ActivateGpsButton } from '@/components/ActivateGpsButton';
import { requestLocationAccess } from '@/utils/requestLocationAccess';
import { theme } from '@/constants/theme';

type Props = {
  status: DriverGpsStatus;
  /** Após GPS ok: reinicia o watch/heartbeat da frota. */
  onRetry?: () => void;
};

export function DriverGpsBanner({ status, onRetry }: Props) {
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  if (status !== 'denied' && status !== 'unavailable') return null;

  const denied = status === 'denied';

  return (
    <View style={styles.banner}>
      <View style={styles.row}>
        <Ionicons name="location-outline" size={22} color="#B45309" />
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>{denied ? 'GPS desligado' : 'GPS sem sinal'}</Text>
          <Text style={styles.body}>
            {denied
              ? 'O cliente não vê você no mapa. Toque em Ativar GPS para o app pedir a localização de novo.'
              : 'Não deu para ler sua posição. O cliente não vê o ponto no mapa até o GPS voltar.'}
          </Text>
        </View>
      </View>
      <ActivateGpsButton
        busy={busy}
        canAskAgain
        message={
          feedback ||
          (denied && Platform.OS === 'web'
            ? 'Se o browser já bloqueou, permita no cadeado e toque de novo.'
            : null)
        }
        onActivate={async () => {
          // Chamar requestLocationAccess AQUI (gesto do usuário) — não só no useEffect.
          setBusy(true);
          setFeedback('Pedindo localização ao browser…');
          try {
            const access = await requestLocationAccess();
            if (access.ok) {
              setFeedback('GPS ativo — retomando posição…');
              onRetry?.();
              return;
            }
            setFeedback(access.message);
            // Mesmo negado, tenta reiniciar o fluxo (status fica denied/unavailable).
            onRetry?.();
          } catch {
            setFeedback('Falha ao pedir GPS. Toque de novo.');
          } finally {
            setBusy(false);
          }
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    marginTop: 12,
    padding: 14,
    borderRadius: 16,
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#FCD34D',
    gap: 4,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  title: {
    fontSize: 15,
    fontWeight: '700',
    color: theme.colors.text,
  },
  body: {
    marginTop: 2,
    fontSize: 13,
    lineHeight: 18,
    color: theme.colors.textSecondary,
  },
});
