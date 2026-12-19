import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Alert,
  InteractionManager,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, router } from 'expo-router';
import { BackHeader } from '@/components/BackHeader';
import { MobileShell } from '@/components/MobileShell';
import { useAuth } from '@/context/AuthContext';
import { useOrders } from '@/context/OrdersContext';
import { resolveOperatorMerchantContext } from '@/utils/merchantStores';
import { getStaffSession, staffCan } from '@/utils/merchantTeam';
import {
  MerchantWallet,
  WalletEntry,
  WALLET_MIN_WITHDRAW,
  WALLET_MAX_WITHDRAWS_PER_DAY,
  pendingCashFeeDebt,
  walletSignedBalance,
  withdrawableBalance,
  totalCredited,
  totalWithdrawn,
  syncWalletFromOrders,
  withdrawalsToday,
  entrySignedAmount,
  withdrawalStatusLabel,
  pixKeyTypeLabel,
  canRequestWithdraw,
  ensureWithdrawalReceipts,
  getWallet,
  peekActiveMerchantWallet,
  peekMerchantDisplayBalance,
  peekMerchantLedgerBalance,
  peekWithdrawableBalance,
  rememberMerchantDisplayBalance,
  rememberMerchantLedgerBalance,
  warmMerchantWalletCache,
} from '@/utils/merchantWallet';
import { formatPrice } from '@/data/businesses';
import { theme } from '@/constants/theme';
import { formatOrderDateTime } from '@/utils/datetime';
import { platformLedgerList } from '@/services/platformClient';
import { getPlatformToken } from '@/services/platformSession';

function maskPix(key: string | null) {
  if (!key) return 'Não cadastrada';
  if (key.length <= 6) return key;
  return `${key.slice(0, 3)}••••${key.slice(-3)}`;
}

export default function MerchantWalletScreen() {
  const { user } = useAuth();
  const { orders } = useOrders();
  const ordersRef = useRef(orders);
  ordersRef.current = orders;

  const seededWallet = peekActiveMerchantWallet();
  const [wallet, setWallet] = useState<MerchantWallet | null>(() => seededWallet);
  const [shopName, setShopName] = useState('');
  const [canWithdraw, setCanWithdraw] = useState(false);
  const [ledgerBalance, setLedgerBalance] = useState<number | null>(() =>
    peekMerchantLedgerBalance(seededWallet?.businessId)
  );
  // Frame zero: nunca calcular R$ 0 por wallet null — usa último saldo pintado.
  const [paintedBalance, setPaintedBalance] = useState(() => peekWithdrawableBalance());
  /** Só true após probe real falhar — nunca no boot com ledger ainda null. */
  const [cloudOffline, setCloudOffline] = useState(false);

  const paintBalance = useCallback(
    (businessId: string, nextWallet: MerchantWallet | null, ledger: number | null | undefined) => {
      const live = withdrawableBalance(nextWallet, ledger);
      const remembered = peekMerchantDisplayBalance(businessId);
      const hasPaidWithdraw = (nextWallet?.entries || []).some(
        (e) => e.type === 'withdrawal' && e.status === 'paid'
      );
      // Evita flash 0→1 enquanto sync de pedidos ainda não creditou.
      // Não segura saldo positivo depois que o HQ já marcou o Pix como pago.
      if (
        !hasPaidWithdraw &&
        live < 0.01 &&
        remembered >= 0.01 &&
        (!nextWallet || (nextWallet.entries?.length ?? 0) === 0)
      ) {
        setPaintedBalance(remembered);
        return;
      }
      setPaintedBalance(live);
      rememberMerchantDisplayBalance(businessId, live);
    },
    []
  );

  const applyCachedWallet = useCallback(() => {
    const seeded = peekActiveMerchantWallet();
    const bal = peekWithdrawableBalance(seeded?.businessId);
    setPaintedBalance(bal);
    if (!seeded) return;
    setWallet(seeded);
    setLedgerBalance(peekMerchantLedgerBalance(seeded.businessId));
  }, []);

  const refresh = useCallback(async () => {
    // 1) Só síncrono — zero await antes da paint do saldo em cache.
    applyCachedWallet();

    const [sess, ctx] = await Promise.all([
      getStaffSession(),
      resolveOperatorMerchantContext(user?.email),
    ]);
    setCanWithdraw(!sess || staffCan(sess.role, 'withdraw'));

    const { app, shop } = ctx;
    if (!app || !shop) return;
    setShopName(shop.name);

    // 2) Storage local — ainda sem sync/nuvem.
    await warmMerchantWalletCache(shop.businessId);
    const local = peekActiveMerchantWallet() ?? (await getWallet(shop.businessId));
    const ledgerHint = peekMerchantLedgerBalance(shop.businessId);
    if (local) {
      setWallet(local);
      setLedgerBalance(ledgerHint);
      paintBalance(shop.businessId, local, ledgerHint);
    }

    // 3) Pesado depois da paint (não bloqueia o R$ em tela).
    await new Promise<void>((resolve) => {
      InteractionManager.runAfterInteractions(() => resolve());
    });

    const mine = ordersRef.current.filter((o) => o.businessId === shop.businessId);
    let next = await syncWalletFromOrders(shop.businessId, app.id, mine);
    next = (await ensureWithdrawalReceipts(shop.businessId)) ?? next;
    setWallet(next);
    paintBalance(shop.businessId, next, peekMerchantLedgerBalance(shop.businessId));

    try {
      const token = await getPlatformToken();
      if (!token) {
        // Sessão ausente ≠ API fora; banner “sem nuvem” só se já há saldo local pra sacar.
        setCloudOffline(true);
        return;
      }

      const { syncMerchantPendingWithdrawals } = await import('@/services/merchantWithdraw');
      next = await syncMerchantPendingWithdrawals(shop.businessId, next);
      setWallet(next);
      // Após HQ marcar pago: status Pago + saldo (pode ir a negativo) na hora.
      paintBalance(shop.businessId, next, peekMerchantLedgerBalance(shop.businessId));

      const led = await platformLedgerList('merchant', shop.businessId, token);
      if (!led) {
        setCloudOffline(true);
        return;
      }
      if (led.ok && typeof (led as any).balance === 'number') {
        const cloud = Number((led as any).balance);
        rememberMerchantLedgerBalance(shop.businessId, cloud);
        setLedgerBalance(cloud);
        setCloudOffline(false);
        paintBalance(shop.businessId, next, cloud);
        return;
      }
      // API respondeu (ex.: auth/erro de negócio) — não é “sem conexão”.
      setCloudOffline(false);
      paintBalance(shop.businessId, next, peekMerchantLedgerBalance(shop.businessId));
    } catch {
      setCloudOffline(true);
    }
  }, [user?.email, applyCachedWallet, paintBalance]);

  useFocusEffect(
    useCallback(() => {
      applyCachedWallet();
      void refresh();
    }, [refresh, applyCachedWallet])
  );

  useEffect(() => {
    if (!wallet?.businessId) return;
    rememberMerchantDisplayBalance(
      wallet.businessId,
      withdrawableBalance(wallet, ledgerBalance)
    );
  }, [wallet, ledgerBalance]);

  const localSigned = walletSignedBalance(wallet);
  const localAvailable = Math.max(0, localSigned);
  const displayBalance = paintedBalance;
  const cloudShort =
    ledgerBalance != null && ledgerBalance + 0.009 < localAvailable;
  const pendingCloud = orders.filter(
    (o) => o.businessId === wallet?.businessId && o.merchantLedgerCredit === 'pending'
  ).length;
  const splitHeld = orders.filter((o) => {
    if (o.businessId !== wallet?.businessId) return false;
    const status = o.gatewaySplit?.merchantStatus;
    return status === 'failed' || status === 'missing_key';
  }).length;
  const cashDebt = pendingCashFeeDebt(wallet);
  const credited = totalCredited(wallet);
  const withdrawn = totalWithdrawn(wallet);
  const todayCount = withdrawalsToday(wallet);
  const withdrawGate = canRequestWithdraw(
    wallet,
    Math.min(displayBalance, Math.max(WALLET_MIN_WITHDRAW, displayBalance)),
    { available: displayBalance }
  );

  const entries = useMemo(() => wallet?.entries ?? [], [wallet]);

  async function onWithdraw() {
    if (!canWithdraw) {
      Alert.alert('Saque', 'Só dono ou gerente podem pedir saque.');
      return;
    }
    // Relê do storage — evita falso "cadastre a chave" com estado stale/null.
    const { shop } = await resolveOperatorMerchantContext(user?.email);
    const fresh = shop ? await getWallet(shop.businessId) : wallet;
    if (fresh?.pixKey && fresh.pixKeyType) {
      setWallet(fresh);
    } else if (!fresh?.pixKey) {
      Alert.alert('Chave Pix', 'Cadastre sua chave Pix antes de sacar.', [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Cadastrar',
          onPress: () => router.push('/merchant/wallet/pix' as any),
        },
      ]);
      return;
    }
    if (displayBalance < WALLET_MIN_WITHDRAW) {
      Alert.alert(
        'Saldo baixo',
        `Saque mínimo de ${formatPrice(WALLET_MIN_WITHDRAW)}. Seu saldo é ${formatPrice(displayBalance)}.`
      );
      return;
    }
    if (todayCount >= WALLET_MAX_WITHDRAWS_PER_DAY) {
      Alert.alert('Limite diário', 'Você já fez o saque de hoje. Tente novamente amanhã.');
      return;
    }
    const w = fresh ?? wallet;
    router.push({
      pathname: '/merchant/wallet/withdraw' as any,
      params: {
        businessId: shop?.businessId || w?.businessId || '',
        applicationId: w?.applicationId || '',
        pixKey: w?.pixKey || '',
        pixKeyType: w?.pixKeyType || '',
        pixHolderName: w?.pixHolderName || '',
        pixDocument: w?.pixDocument || '',
        balanceHint: String(displayBalance),
      },
    });
  }

  return (
    <MobileShell style={styles.screen}>
      <BackHeader title="Saldo e saque" fallbackHref="/merchant" />

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.hero}>
          <Text style={styles.heroLabel}>Saldo para saque</Text>
          <Text style={styles.heroValue}>{formatPrice(displayBalance)}</Text>
          <Text style={styles.heroSub}>Disponível para saque</Text>
          <Text style={styles.heroShop}>{shopName || 'Sua loja'}</Text>
          {cloudShort ||
          pendingCloud > 0 ||
          splitHeld > 0 ||
          (cloudOffline && localAvailable >= 0.01) ? (
            <View style={styles.debtBanner}>
              <Ionicons name="cloud-offline" size={18} color="#92400E" />
              <View style={{ flex: 1 }}>
                <Text style={styles.debtTitle}>
                  {splitHeld > 0
                    ? 'Repasse pendente'
                    : cloudShort
                      ? 'Saldo limitado pela nuvem'
                      : pendingCloud > 0
                        ? 'Aguardando crédito na nuvem'
                        : 'Sem conexão com a nuvem'}
                </Text>
                <Text style={styles.debtText}>
                  {splitHeld > 0
                    ? 'Confira a chave Pix da loja e tente de novo no próximo pedido.'
                    : cloudShort
                      ? `Saque limitado a ${formatPrice(Math.max(0, ledgerBalance ?? 0))}.`
                      : pendingCloud > 0
                      ? 'Alguns pedidos ainda não entraram no saldo da nuvem.'
                      : 'Entre na conta para sacar pela nuvem.'}
                </Text>
              </View>
            </View>
          ) : null}
          {cashDebt >= 0.01 ? (
            <View style={styles.debtBanner}>
              <Ionicons name="alert-circle" size={18} color="#92400E" />
              <View style={{ flex: 1 }}>
                <Text style={styles.debtTitle}>Débito pendente · {formatPrice(cashDebt)}</Text>
                <Text style={styles.debtText}>
                  Taxa de pedidos em dinheiro. No próximo Pix ou cartão entregue, esse valor
                  sai da parte da loja (não do frete do motoboy).
                </Text>
              </View>
            </View>
          ) : null}
          <View style={styles.heroStats}>
            <View style={styles.heroStat}>
              <Text style={styles.heroStatVal}>{formatPrice(credited)}</Text>
              <Text style={styles.heroStatLbl}>Creditado</Text>
            </View>
            <View style={styles.heroStatDiv} />
            <View style={styles.heroStat}>
              <Text style={styles.heroStatVal}>{formatPrice(withdrawn)}</Text>
              <Text style={styles.heroStatLbl}>Já sacado</Text>
            </View>
          </View>
        </View>

        {canWithdraw ? (
          <>
            <TouchableOpacity
              style={[styles.withdrawBtn, displayBalance < WALLET_MIN_WITHDRAW && styles.withdrawBtnOff]}
              onPress={() => void onWithdraw()}
              activeOpacity={0.85}
            >
              <Ionicons name="arrow-up-circle" size={22} color="#fff" />
              <Text style={styles.withdrawBtnText}>Pedir saque</Text>
            </TouchableOpacity>
            {!withdrawGate.ok && displayBalance >= WALLET_MIN_WITHDRAW ? (
              <Text style={styles.withdrawHint}>{withdrawGate.error}</Text>
            ) : (
              <Text style={styles.withdrawHint}>
                Saque a qualquer momento · mínimo {formatPrice(WALLET_MIN_WITHDRAW)} ·{' '}
                {WALLET_MAX_WITHDRAWS_PER_DAY}x por dia
              </Text>
            )}
          </>
        ) : (
          <View style={styles.lockBox}>
            <Ionicons name="lock-closed" size={18} color="#92400E" />
            <Text style={styles.lockText}>
              Saque liberado só para dono ou gerente. Você pode ver o saldo.
            </Text>
          </View>
        )}

        {canWithdraw ? (
          <TouchableOpacity
            style={styles.pixCard}
            onPress={() => router.push('/merchant/wallet/pix' as any)}
            activeOpacity={0.85}
          >
            <View style={styles.pixIcon}>
              <Ionicons name="qr-code-outline" size={22} color={theme.colors.primary} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.pixTitle}>Chave Pix</Text>
              <Text style={styles.pixValue}>
                {wallet?.pixKeyType
                  ? `${pixKeyTypeLabel(wallet.pixKeyType)} · ${maskPix(wallet.pixKey)}`
                  : 'Cadastre para receber saques'}
              </Text>
              {wallet?.pixHolderName ? (
                <Text style={styles.pixHolder}>{wallet.pixHolderName}</Text>
              ) : null}
            </View>
            <Ionicons name="chevron-forward" size={18} color={theme.colors.textMuted} />
          </TouchableOpacity>
        ) : (
          <View style={styles.pixCard}>
            <View style={styles.pixIcon}>
              <Ionicons name="qr-code-outline" size={22} color={theme.colors.primary} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.pixTitle}>Chave Pix</Text>
              <Text style={styles.pixValue}>
                {wallet?.pixKeyType
                  ? `${pixKeyTypeLabel(wallet.pixKeyType)} · ${maskPix(wallet.pixKey)}`
                  : 'Não cadastrada'}
              </Text>
            </View>
          </View>
        )}

        <View style={styles.rules}>
          <Text style={styles.rulesTitle}>Como funciona</Text>
          <Rule
            icon="checkmark-circle-outline"
            text="Após a entrega, o valor da loja vai para a chave Pix cadastrada."
          />
          <Rule
            icon="wallet-outline"
            text={`Saque mínimo ${formatPrice(WALLET_MIN_WITHDRAW)} · até ${WALLET_MAX_WITHDRAWS_PER_DAY} por dia.`}
          />
          <Rule icon="key-outline" text="Cadastre a chave Pix uma vez antes de sacar." />
        </View>

        <Text style={styles.sectionTitle}>Extrato</Text>
        {entries.length === 0 ? (
          <View style={styles.empty}>
            <Ionicons name="wallet-outline" size={36} color={theme.colors.textMuted} />
            <Text style={styles.emptyTitle}>Nenhum lançamento ainda</Text>
            <Text style={styles.emptyText}>
              Quando um pedido for entregue, o valor da loja aparece aqui.
            </Text>
          </View>
        ) : (
          entries.map((item) => <EntryRow key={item.id} entry={item} />)
        )}
      </ScrollView>
    </MobileShell>
  );
}

function Rule({ icon, text }: { icon: keyof typeof Ionicons.glyphMap; text: string }) {
  return (
    <View style={styles.ruleRow}>
      <Ionicons name={icon} size={18} color={theme.colors.primary} />
      <Text style={styles.ruleText}>{text}</Text>
    </View>
  );
}

function EntryRow({ entry }: { entry: WalletEntry }) {
  const signed = entrySignedAmount(entry);
  const positive = signed > 0;
  const zero = signed === 0;
  const tone =
    entry.type === 'withdrawal'
      ? entry.status === 'failed'
        ? theme.colors.textMuted
        : '#DC2626'
      : entry.type === 'cash_fee' || entry.type === 'reversal'
        ? '#DC2626'
        : entry.type === 'cash_fee_recovery'
          ? theme.colors.primary
          : '#059669';
  const hasReceipt = entry.type === 'withdrawal' && entry.status === 'paid' && !!entry.receipt;

  return (
    <View style={styles.entry}>
      <View
        style={[
          styles.entryIcon,
          {
            backgroundColor:
              entry.type === 'credit' || entry.type === 'cash_fee_recovery'
                ? '#05966918'
                : entry.type === 'cash_fee'
                  ? '#B4530918'
                  : entry.type === 'withdrawal'
                    ? '#3B82F618'
                    : '#DC262618',
          },
        ]}
      >
        <Ionicons
          name={
            entry.type === 'credit' || entry.type === 'cash_fee_recovery'
              ? 'arrow-down'
              : entry.type === 'cash_fee'
                ? 'swap-horizontal'
                : entry.type === 'withdrawal'
                  ? 'arrow-up'
                  : 'return-down-back'
          }
          size={18}
          color={
            entry.type === 'credit' || entry.type === 'cash_fee_recovery'
              ? '#059669'
              : entry.type === 'cash_fee'
                ? '#B45309'
                : entry.type === 'withdrawal'
                  ? '#3B82F6'
                  : '#DC2626'
          }
        />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={styles.entryTitle}>{entry.description}</Text>
        <Text style={styles.entryWhen}>{formatOrderDateTime(entry.createdAt)}</Text>
        {entry.type === 'withdrawal' && entry.status ? (
          <Text
            style={[
              styles.entryStatus,
              entry.status === 'paid' && { color: '#059669' },
              entry.status === 'failed' && { color: '#DC2626' },
              entry.status === 'pending' && { color: '#D97706' },
            ]}
          >
            {withdrawalStatusLabel(entry.status)}
            {entry.receipt ? ` · ${entry.receipt.receiptId}` : ''}
          </Text>
        ) : null}
        {hasReceipt ? (
          <TouchableOpacity
            style={styles.receiptBtn}
            onPress={() =>
              router.push({
                pathname: '/merchant/wallet/receipt' as any,
                params: { entryId: entry.id },
              })
            }
            activeOpacity={0.85}
          >
            <Ionicons name="document-text-outline" size={14} color={theme.colors.primary} />
            <Text style={styles.receiptBtnText}>Ver comprovante</Text>
          </TouchableOpacity>
        ) : null}
      </View>
      <Text style={[styles.entryAmount, { color: zero ? theme.colors.textMuted : tone }]}>
        {zero ? formatPrice(0) : `${positive ? '+' : '−'}${formatPrice(Math.abs(signed))}`}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.colors.background },
  content: { padding: 16, paddingBottom: 40, gap: 12 },
  hero: {
    backgroundColor: theme.colors.primary,
    borderRadius: 16,
    padding: 20,
    gap: 4,
  },
  heroLabel: { color: 'rgba(255,255,255,0.8)', fontSize: theme.fontSize.sm },
  heroValue: {
    color: '#fff',
    fontSize: 32,
    fontWeight: '800',
    letterSpacing: -0.5,
  },
  heroSub: { color: 'rgba(255,255,255,0.7)', fontSize: 11, marginTop: 4 },
  heroShop: { color: 'rgba(255,255,255,0.75)', fontSize: theme.fontSize.sm, marginBottom: 8 },
  debtBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    backgroundColor: '#FEF3C7',
    borderRadius: 12,
    padding: 12,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#F59E0B',
  },
  debtTitle: {
    color: '#92400E',
    fontWeight: '800',
    fontSize: 13,
    marginBottom: 2,
  },
  debtText: {
    color: '#78350F',
    fontSize: 12,
    lineHeight: 17,
  },
  heroStats: {
    flexDirection: 'row',
    marginTop: 8,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(255,255,255,0.25)',
  },
  heroStat: { flex: 1, gap: 2 },
  heroStatDiv: { width: 1, backgroundColor: 'rgba(255,255,255,0.25)', marginHorizontal: 12 },
  heroStatVal: { color: '#fff', fontWeight: '700', fontSize: theme.fontSize.md },
  heroStatLbl: { color: 'rgba(255,255,255,0.7)', fontSize: 11 },
  withdrawBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#059669',
    borderRadius: 12,
    paddingVertical: 14,
  },
  withdrawBtnOff: { opacity: 0.55 },
  withdrawBtnText: { color: '#fff', fontWeight: '700', fontSize: theme.fontSize.md },
  withdrawHint: {
    textAlign: 'center',
    color: theme.colors.textMuted,
    fontSize: theme.fontSize.xs,
    marginTop: -4,
  },
  lockBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#FFF7ED',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#FED7AA',
  },
  lockText: {
    flex: 1,
    color: '#92400E',
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
  },
  pixCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: theme.colors.surface,
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  pixIcon: {
    width: 40,
    height: 40,
    borderRadius: 10,
    backgroundColor: theme.colors.primary + '18',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pixTitle: { fontWeight: '700', color: theme.colors.text, fontSize: theme.fontSize.sm },
  pixValue: { color: theme.colors.textMuted, fontSize: theme.fontSize.xs, marginTop: 2 },
  pixHolder: { color: theme.colors.text, fontSize: theme.fontSize.xs, marginTop: 2 },
  rules: {
    backgroundColor: theme.colors.surface,
    borderRadius: 12,
    padding: 14,
    gap: 10,
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  rulesTitle: {
    fontWeight: '700',
    color: theme.colors.text,
    fontSize: theme.fontSize.md,
    marginBottom: 2,
  },
  ruleRow: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  ruleText: { flex: 1, color: theme.colors.textMuted, fontSize: theme.fontSize.sm, lineHeight: 20 },
  sectionTitle: {
    fontWeight: '700',
    color: theme.colors.text,
    fontSize: theme.fontSize.md,
    marginTop: 4,
  },
  empty: { alignItems: 'center', paddingVertical: 28, gap: 8 },
  emptyTitle: { fontWeight: '700', color: theme.colors.text },
  emptyText: {
    color: theme.colors.textMuted,
    textAlign: 'center',
    fontSize: theme.fontSize.sm,
    paddingHorizontal: 24,
  },
  entry: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: theme.colors.surface,
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  entryIcon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  entryTitle: { fontWeight: '600', color: theme.colors.text, fontSize: theme.fontSize.sm },
  entryWhen: { color: theme.colors.textMuted, fontSize: 11, marginTop: 2 },
  entryStatus: { fontSize: 11, fontWeight: '700', marginTop: 2 },
  entryAmount: { fontWeight: '700', fontSize: theme.fontSize.sm },
  receiptBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 4,
    marginTop: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: theme.colors.primary + '14',
  },
  receiptBtnText: {
    color: theme.colors.primary,
    fontWeight: '700',
    fontSize: 11,
  },
});
