import React, { useCallback, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  Image,
  Alert,
  Switch,
  InteractionManager,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect, router } from 'expo-router';
import { BackHeader } from '@/components/BackHeader';
import { Button } from '@/components/Button';
import { MobileShell } from '@/components/MobileShell';
import { useAuth } from '@/context/AuthContext';
import { resolveOperatorMerchantContext } from '@/utils/merchantStores';
import {
  MerchantShop,
  getShopByApplicationId,
  peekActiveMerchantShop,
  peekMerchantShopByApplicationId,
  removeMenuItem,
  upsertMenuItem,
  warmMerchantShopCache,
} from '@/utils/merchantShop';
import {
  isSeededMenuItem,
  removeSeededMerchantContent,
} from '@/utils/seedPizzaMerchant';
import {
  PLATFORM_FEE_MERCHANT_NOTICE_FOOTER,
} from '@/constants/pricing';
import { formatPrice } from '@/data/businesses';
import { categoryConfig, theme } from '@/constants/theme';
import { MenuItem } from '@/types';

export default function MerchantMenuScreen() {
  const { user } = useAuth();
  const seeded = peekActiveMerchantShop();
  const [appId, setAppId] = useState<string | null>(() => seeded?.applicationId ?? null);
  const [shop, setShop] = useState<MerchantShop | null>(() => seeded);

  const applyCachedShop = useCallback((applicationId?: string | null) => {
    const hit = applicationId
      ? peekMerchantShopByApplicationId(applicationId)
      : peekActiveMerchantShop();
    if (!hit) return;
    setAppId(hit.applicationId);
    setShop(hit);
  }, []);

  const refresh = useCallback(async () => {
    // 1) Cache síncrono — cardápio da loja ativa na 1ª paint (qualquer businessId).
    applyCachedShop(appId);

    const { app, shop: foundShop } = await resolveOperatorMerchantContext(user?.email);
    if (!app) return;
    setAppId(app.id);

    // 2) Storage local (já quente pelo layout) — sem esperar nuvem.
    await warmMerchantShopCache(foundShop?.businessId);
    const local =
      peekMerchantShopByApplicationId(app.id) ??
      foundShop ??
      (await getShopByApplicationId(app.id));
    if (local) setShop(local);

    // 3) Limpeza de seed + I/O pesado depois da paint (não some itens reais).
    await new Promise<void>((resolve) => {
      InteractionManager.runAfterInteractions(() => resolve());
    });

    const hasSeed = (local?.menu || []).some(isSeededMenuItem);
    if (hasSeed) {
      const cleaned = await removeSeededMerchantContent(app.id);
      if (cleaned) setShop(cleaned);
    }
  }, [user?.email, appId, applyCachedShop]);

  useFocusEffect(
    useCallback(() => {
      applyCachedShop();
      void refresh();
    }, [refresh, applyCachedShop])
  );

  async function toggleAvailable(item: MenuItem, value: boolean) {
    if (!appId) return;
    const updated = await upsertMenuItem(appId, { ...item, available: value });
    if (updated) setShop(updated);
  }

  async function toggleConvenience(item: MenuItem, value: boolean) {
    if (!appId) return;
    const updated = await upsertMenuItem(appId, {
      ...item,
      convenience: value,
    });
    if (updated) setShop(updated);
  }

  function removeItem(item: MenuItem) {
    if (!appId) return;
    Alert.alert('Remover item?', item.name, [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Remover',
        style: 'destructive',
        onPress: () => {
          void (async () => {
            const updated = await removeMenuItem(appId, item.id);
            if (updated) setShop(updated);
          })();
        },
      },
    ]);
  }

  const activeCount = shop?.menu.filter((m) => m.available !== false).length ?? 0;
  const pausedCount = (shop?.menu.length ?? 0) - activeCount;

  return (
    <MobileShell style={styles.screen}>
      <BackHeader title="Cardápio" fallbackHref="/merchant" />

      <LinearGradient colors={[theme.colors.primaryLight, theme.colors.background]} style={styles.hero}>
        <Text style={styles.heroTitle}>Vitrine da loja</Text>
        <Text style={styles.heroSub}>
          {activeCount} à venda
          {pausedCount > 0 ? ` · ${pausedCount} pausado${pausedCount > 1 ? 's' : ''}` : ''}
        </Text>
        <View style={styles.heroActions}>
          <Button
            title="Adicionar item"
            onPress={() => router.push('/merchant/menu/form' as any)}
            size="md"
          />
        </View>
      </LinearGradient>

      <FlatList
        data={shop?.menu ?? []}
        keyExtractor={(i) => i.id}
        contentContainerStyle={styles.list}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Ionicons name="camera-outline" size={40} color={theme.colors.primary} />
            <Text style={styles.emptyTitle}>Cardápio vazio</Text>
            <Text style={styles.emptyText}>
              Adicione pratos com foto — é o que mais converte pedido no app.
            </Text>
          </View>
        }
        renderItem={({ item }) => {
          const on = item.available !== false;
          return (
            <View style={[styles.card, !on && styles.cardOff]}>
              <Image source={{ uri: item.image }} style={styles.thumb} />
              <View style={{ flex: 1 }}>
                <Text style={styles.name} numberOfLines={1}>
                  {item.name}
                </Text>
                <Text style={styles.price}>
                  {item.promo != null ? (
                    <>
                      <Text style={styles.promoPrice}>{formatPrice(item.promo)}</Text>
                      <Text style={styles.oldPrice}> {formatPrice(item.price)}</Text>
                    </>
                  ) : (
                    formatPrice(item.price)
                  )}
                </Text>
                <View style={styles.tags}>
                  <Text style={styles.cat}>{item.category}</Text>
                  {item.popular && (
                    <View style={styles.pop}>
                      <Text style={styles.popText}>Popular</Text>
                    </View>
                  )}
                  {!!item.convenience && (
                    <View style={styles.conv}>
                      <Text style={styles.convText}>Conveniência</Text>
                    </View>
                  )}
                  {!on && (
                    <View style={styles.pause}>
                      <Text style={styles.pauseText}>Pausado</Text>
                    </View>
                  )}
                </View>
                <View style={styles.switchRow}>
                  <Text style={styles.switchLabel}>{on ? 'À venda' : 'Pausado'}</Text>
                  <Switch
                    value={on}
                    onValueChange={(v) => void toggleAvailable(item, v)}
                    trackColor={{ false: theme.colors.border, true: theme.colors.primaryMuted }}
                    thumbColor={on ? theme.colors.primary : '#f4f4f4'}
                  />
                </View>
                <View style={styles.switchRow}>
                  <Text style={styles.switchLabel}>Conveniência</Text>
                  <Switch
                    value={!!item.convenience}
                    onValueChange={(v) => void toggleConvenience(item, v)}
                    trackColor={{
                      false: theme.colors.border,
                      true: 'rgba(20,184,166,0.35)',
                    }}
                    thumbColor={
                      item.convenience ? categoryConfig.conveniencia.color : '#f4f4f4'
                    }
                  />
                </View>
              </View>
              <View>
                <TouchableOpacity
                  style={styles.iconBtn}
                  onPress={() =>
                    router.push({
                      pathname: '/merchant/menu/form' as any,
                      params: { itemId: item.id },
                    })
                  }
                >
                  <Ionicons name="create-outline" size={20} color={theme.colors.primary} />
                </TouchableOpacity>
                <TouchableOpacity style={styles.iconBtn} onPress={() => removeItem(item)}>
                  <Ionicons name="trash-outline" size={20} color={theme.colors.error} />
                </TouchableOpacity>
              </View>
            </View>
          );
        }}
        ListFooterComponent={
          <Text style={styles.feeNote}>{PLATFORM_FEE_MERCHANT_NOTICE_FOOTER}</Text>
        }
      />
    </MobileShell>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.colors.background },
  hero: {
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 20,
    gap: 8,
  },
  heroTitle: {
    fontSize: theme.fontSize.xl,
    fontWeight: theme.fontWeight.extrabold,
    color: theme.colors.text,
  },
  heroSub: { fontSize: theme.fontSize.sm, color: theme.colors.textSecondary },
  heroActions: { marginTop: 8 },
  list: { padding: 16, paddingBottom: 40, gap: 12 },
  empty: {
    alignItems: 'center',
    paddingVertical: 48,
    paddingHorizontal: 24,
    gap: 10,
  },
  emptyTitle: {
    fontSize: theme.fontSize.lg,
    fontWeight: theme.fontWeight.bold,
    color: theme.colors.text,
  },
  emptyText: {
    fontSize: theme.fontSize.sm,
    color: theme.colors.textMuted,
    textAlign: 'center',
    lineHeight: 20,
  },
  card: {
    flexDirection: 'row',
    gap: 12,
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.lg,
    padding: 12,
    borderWidth: 1,
    borderColor: theme.colors.border,
    ...theme.shadow.soft,
  },
  cardOff: { opacity: 0.72 },
  thumb: { width: 72, height: 72, borderRadius: theme.radius.md, backgroundColor: '#eee' },
  name: {
    fontSize: theme.fontSize.md,
    fontWeight: theme.fontWeight.bold,
    color: theme.colors.text,
  },
  price: { marginTop: 2, fontSize: theme.fontSize.sm, color: theme.colors.text },
  promoPrice: { color: theme.colors.primary, fontWeight: theme.fontWeight.bold },
  oldPrice: {
    color: theme.colors.textMuted,
    textDecorationLine: 'line-through',
    fontSize: theme.fontSize.xs,
  },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 },
  cat: { fontSize: 11, color: theme.colors.textMuted },
  pop: {
    backgroundColor: theme.colors.primaryMuted,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  popText: { fontSize: 10, color: theme.colors.primary, fontWeight: theme.fontWeight.bold },
  conv: {
    backgroundColor: 'rgba(20,184,166,0.15)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  convText: { fontSize: 10, color: '#0F766E', fontWeight: theme.fontWeight.bold },
  pause: {
    backgroundColor: '#FEE2E2',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  pauseText: { fontSize: 10, color: '#B91C1C', fontWeight: theme.fontWeight.bold },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 6,
  },
  switchLabel: { fontSize: 12, color: theme.colors.textSecondary },
  iconBtn: { padding: 8 },
  feeNote: {
    marginTop: 16,
    fontSize: 11,
    color: theme.colors.textMuted,
    lineHeight: 16,
    textAlign: 'center',
  },
});
