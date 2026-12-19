import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  StyleSheet,
  ActivityIndicator,
  Text,
  TouchableOpacity,
  Platform,
} from 'react-native';
import { Stack, useFocusEffect, usePathname, router } from 'expo-router';
import { theme } from '@/constants/theme';
import { DriverChatWatcher } from '@/components/DriverChatWatcher';
import { DriverStatusWatcher } from '@/components/DriverStatusWatcher';
import { getDriverSession } from '@/utils/driverSession';
import { registerExpoPushToken } from '@/services/expoPushToken';

function isPublicDriverPath(pathname?: string | null) {
  const path = pathname || '';
  return (
    path.includes('/driver/login') ||
    path.includes('/driver/register') ||
    path.includes('/driver/terms') ||
    path.includes('/driver/route-demo')
  );
}

const stackScreenOptions = {
  headerShown: false as const,
  // slide_from_right no web costuma deixar tela preta/vazia (sem Reanimated).
  animation: (Platform.OS === 'web' ? 'none' : 'slide_from_right') as 'none' | 'slide_from_right',
  contentStyle: {
    flex: 1,
    backgroundColor: theme.colors.background,
  },
};

/**
 * Layout do painel do entregador — exige sessão (exceto login/cadastro/termos).
 */
export default function DriverLayout() {
  const pathname = usePathname();
  const publicPath = isPublicDriverPath(pathname);
  const [ready, setReady] = useState(false);
  const [authed, setAuthed] = useState(false);

  useEffect(() => {
    if (publicPath) return;
    void registerExpoPushToken();
  }, [publicPath]);

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      // Evita flash de "Faça login" / Stack vazio enquanto a sessão ainda não foi lida.
      setReady(false);

      (async () => {
        try {
          if (isPublicDriverPath(pathname)) {
            if (!cancelled) {
              setAuthed(true);
              setReady(true);
            }
            return;
          }

          const session = await Promise.race([
            getDriverSession(),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), 4000)),
          ]);
          if (cancelled) return;
          setAuthed(!!session);
          setReady(true);
        } catch {
          if (!cancelled) {
            setAuthed(false);
            setReady(true);
          }
        }
      })();

      return () => {
        cancelled = true;
      };
    }, [pathname])
  );

  if (!ready) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={theme.colors.primary} />
        <Text style={styles.sub}>Abrindo painel…</Text>
      </View>
    );
  }

  if (!publicPath && !authed) {
    return (
      <View style={styles.center}>
        <Text style={styles.title}>Painel do entregador</Text>
        <Text style={styles.sub}>Faça login para continuar.</Text>
        <TouchableOpacity
          style={styles.btn}
          onPress={() => router.replace('/driver/login' as any)}
        >
          <Text style={styles.btnText}>Entrar</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => router.replace('/(tabs)/profile' as any)}>
          <Text style={styles.link}>Voltar ao perfil</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      {!publicPath ? (
        <>
          <DriverChatWatcher />
          <DriverStatusWatcher />
        </>
      ) : null}
      <Stack screenOptions={stackScreenOptions} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: theme.colors.background },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    backgroundColor: theme.colors.background,
    gap: 10,
  },
  title: {
    fontSize: 20,
    fontWeight: theme.fontWeight.bold,
    color: theme.colors.text,
  },
  sub: { fontSize: 14, color: theme.colors.textSecondary, textAlign: 'center' },
  btn: {
    marginTop: 8,
    backgroundColor: theme.colors.primary,
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 12,
  },
  btnText: { color: '#fff', fontWeight: theme.fontWeight.bold },
  link: { marginTop: 12, color: theme.colors.primary, fontWeight: '600' },
});
