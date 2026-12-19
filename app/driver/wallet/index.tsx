import React, { useCallback, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  Alert,
  ActivityIndicator,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, router } from 'expo-router';
import { BackHeader } from '@/components/BackHeader';
import { Button } from '@/components/Button';
import { MobileShell } from '@/components/MobileShell';
import { useAuth } from '@/context/AuthContext';
import { useOrders } from '@/context/OrdersContext';
import { resolveDriverApplication } from '@/utils/partners';
import { driverFleetId } from '@/utils/driverOps';
import {
  DriverWallet,
  DriverWalletEntry,
  DRIVER_MIN_WITHDRAW,
  driverAvailableBalance,
  driverPendingUserWithdrawTotal,
  driverSpendableBalance,
  driverTotalEarned,
  driverTotalWithdrawn,
  driverWithdrawableBalance,
  driverWithdrawalStatusLabel,
  syncDriverWalletFromOrders,
} from '@/utils/driverWallet';
import {
  executeDriverWithdraw,
  syncDriverPendingWithdrawals,
} from '@/services/driverWithdraw';
import { requestDriverLedgerCredit } from '@/services/orderLedgerClient';
import { platformLedgerList } from '@/services/platformClient';
import { getPlatformToken } from '@/services/platformSession';
import { formatPrice } from '@/data/businesses';
import { formatOrderTime } from '@/utils/datetime';
import { theme } from '@/constants/theme';

export default function DriverWalletScreen() {
  const { user } = useAuth();
  const { orders } = useOrders();
  const [wallet, setWallet] = useState<DriverWallet | null>(null);
  const [driverId, setDriverId] = useState<string | null>(null);
  const [appId, setAppId] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [ledgerBalance, setLedgerBalance] = useState<number | null>(null);
  const [accountMatches, setAccountMatches] = useState(true);

  const refresh = useCallback(async () => {
    const app = await resolveDriverApplication(user?.email);
    if (!app || app.status !== 'approved') {
      setReady(true);
      return;
    }
    const id = driverFleetId(app);
    setDriverId(id);
    setAppId(app.id);
    let w = await syncDriverWalletFromOrders(id, app.id, orders);
    const token = await getPlatformToken();
    const sameAccount =
      !!user?.email &&
      user.email.trim().toLowerCase() === app.email.trim().toLowerCase();
    setAccountMatches(sameAccount);
    if (token) {
      // Sempre tenta liquidar "em análise" se o HQ já marcou pago (mesmo se e-mail diverge).
      w = await syncDriverPendingWithdrawals(id, w);
    }
    if (token && user?.id && sameAccount) {
      // Backfill: entregas no extrato local que ainda não entraram no ledger da nuvem.
      const mine = orders.filter(
        (o) =>
          o.driverId === id &&
          o.status === 'entregue' &&
          !!o.deliveryVerifiedAt &&
          Number(o.driverAmount ?? o.deliveryFee ?? 0) >= 0.01
      );
      for (const o of mine.slice(0, 8)) {
        const stamped =
          user.id && !o.driverPlatformUserId
            ? { ...o, driverPlatformUserId: user.id }
            : o;
        const credit = await requestDriverLedgerCredit(stamped);
        if (!credit.ok && credit.code !== 'AUTH') {
          console.warn('[wallet] backfill frete', o.id, credit.code, credit.message);
        }
      }
      const led = await platformLedgerList('driver', user.id, token);
      if (led?.ok && typeof (led as any).balance === 'number') {
        setLedgerBalance((led as any).balance);
      }
    } else {
      setLedgerBalance(null);
    }
    setWallet(w);
    setReady(true);
  }, [user?.email, user?.id, orders]);

  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh])
  );

  async function withdrawAll() {
    if (!wallet || !driverId || !appId) return;
    if (!accountMatches) {
      Alert.alert(
        'Conta',
        'Esta carteira é do motoboy que entrou no painel. Saia e entre de novo com o e-mail dele para sacar.'
      );
      return;
    }
    const pending = driverPendingUserWithdrawTotal(wallet);
    if (pending >= 0.01) {
      Alert.alert(
        'Saque em análise',
        `${formatPrice(pending)} já está em análise. O saldo só some quando o Pix cair na sua chave.`
      );
      return;
    }
    const bal = driverSpendableBalance(wallet);
    if (bal < DRIVER_MIN_WITHDRAW) {
      Alert.alert(
        'Saque',
        DRIVER_MIN_WITHDRAW > 0
          ? `Mínimo ${formatPrice(DRIVER_MIN_WITHDRAW)}.`
          : 'Sem saldo liberado pra sacar.'
      );
      return;
    }
    if (!wallet.pixKey || !wallet.pixKeyType) {
      Alert.alert('Chave Pix', 'Cadastre sua chave Pix primeiro.', [
        { text: 'Cadastrar', onPress: () => router.push('/driver/wallet/pix' as any) },
        { text: 'OK', style: 'cancel' },
      ]);
      return;
    }
    if (!wallet.pixHolderName || !wallet.pixDocument) {
      Alert.alert('Chave Pix', 'Complete nome e CPF/CNPJ na chave Pix.', [
        { text: 'Completar', onPress: () => router.push('/driver/wallet/pix' as any) },
        { text: 'OK', style: 'cancel' },
      ]);
      return;
    }
    Alert.alert('Sacar', `Enviar ${formatPrice(bal)} para ${wallet.pixKey}?`, [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Sacar',
        onPress: () => {
          void (async () => {
            setBusy(true);
            try {
              const { wallet: next, api } = await executeDriverWithdraw({
                driverId,
                applicationId: appId,
                amount: bal,
                pixKey: wallet.pixKey!,
                pixKeyType: wallet.pixKeyType!,
                holderName: wallet.pixHolderName || 'Titular Pix',
                document: wallet.pixDocument || '',
              });
              setWallet(next);
              if (!api.ok) {
                Alert.alert('Saque', api.message || 'Falha ao sacar.');
              } else if (api.status === 'paid') {
                Alert.alert(
                  'Pix enviado',
                  `${formatPrice(api.amount ?? bal)} liquidado para sua chave.`
                );
              } else if (api.status === 'failed') {
                Alert.alert(
                  'Saque falhou',
                  api.message || 'O Mercado Pago recusou o Pix-out. Saldo liberado de novo.'
                );
              } else {
                Alert.alert(
                  'Saque em análise',
                  api.message ||
                    'Recebemos seu pedido. O Pix ainda está sendo processado — no extrato fica como Em análise até cair na sua chave.'
                );
              }
              void refresh();
            } catch (e: any) {
              Alert.alert('Saque', e?.message ?? 'Falha ao sacar.');
            } finally {
              setBusy(false);
            }
          })();
        },
      },
    ]);
  }

  if (!ready) {
    return (
      <MobileShell style={styles.screen}>
        <View style={styles.center}>
          <ActivityIndicator color={theme.colors.primary} />
        </View>
      </MobileShell>
    );
  }

  const localBal = driverAvailableBalance(wallet);
  const bal = driverWithdrawableBalance(wallet, ledgerBalance);
  const pendingWithdraw = driverPendingUserWithdrawTotal(wallet);
  const spendable = driverSpendableBalance(wallet);
  const earned = driverTotalEarned(wallet);
  const withdrawn = driverTotalWithdrawn(wallet);
  const cloudBehind =
    ledgerBalance != null &&
    Number.isFinite(ledgerBalance) &&
    ledgerBalance + 0.009 < localBal &&
    pendingWithdraw < 0.01;

  return (
    <MobileShell style={styles.screen}>
      <BackHeader title="Ganhos" fallbackHref="/driver" />
      <FlatList
        data={wallet?.entries ?? []}
        keyExtractor={(i) => i.id}
        contentContainerStyle={styles.list}
        ListHeaderComponent={
          <View>
            <View style={styles.hero}>
              <Text style={styles.heroLbl}>Saldo na carteira</Text>
              <Text style={styles.heroVal}>{formatPrice(bal)}</Text>
              {pendingWithdraw >= 0.01 ? (
                <Text style={[styles.heroStat, { marginTop: 8 }]}>
                  {formatPrice(pendingWithdraw)} em análise — some daqui só quando o Pix cair
                </Text>
              ) : null}
              {ledgerBalance != null && pendingWithdraw < 0.01 ? (
                <Text style={styles.heroStat}>Ledger nuvem {formatPrice(ledgerBalance)}</Text>
              ) : null}
              <View style={styles.heroStats}>
                <Text style={styles.heroStat}>Ganho {formatPrice(earned)}</Text>
                <Text style={styles.heroStat}>Sacado {formatPrice(withdrawn)}</Text>
              </View>
              {cloudBehind ? (
                <Text style={[styles.heroStat, { marginTop: 8 }]}>
                  Extrato local {formatPrice(localBal)}. A nuvem ainda não espelhou o frete — o
                  saldo usa este aparelho.
                </Text>
              ) : null}
            </View>

            <View style={styles.rowBtns}>
              <Button
                title={pendingWithdraw >= 0.01 ? 'Em análise' : 'Sacar'}
                onPress={() => void withdrawAll()}
                loading={busy}
                disabled={busy || (pendingWithdraw < 0.01 && spendable < DRIVER_MIN_WITHDRAW)}
                style={{ flex: 1 }}
              />
              <Button
                title="Chave Pix"
                variant="outline"
                onPress={() => router.push('/driver/wallet/pix' as any)}
                style={{ flex: 1 }}
              />
            </View>

            {wallet?.pixKey ? (
              <Text style={styles.pixHint}>
                Pix · {wallet.pixKeyType} {wallet.pixKey}
              </Text>
            ) : (
              <TouchableOpacity onPress={() => router.push('/driver/wallet/pix' as any)}>
                <Text style={styles.pixWarn}>Cadastre a chave Pix para sacar →</Text>
              </TouchableOpacity>
            )}

            <Text style={styles.section}>Extrato</Text>
          </View>
        }
        ListEmptyComponent={
          <Text style={styles.empty}>Entregue corridas para ver o frete creditado aqui.</Text>
        }
        renderItem={({ item }) => <EntryRow entry={item} />}
      />
    </MobileShell>
  );
}

function EntryRow({ entry }: { entry: DriverWalletEntry }) {
  const withdrawStatus: DriverWalletEntry['status'] =
    entry.type === 'withdrawal'
      ? entry.status ||
        (/^Saque Pix/i.test(entry.description || '') ? 'pending' : entry.status)
      : entry.status;
  const isPendingWithdraw = entry.type === 'withdrawal' && withdrawStatus === 'pending';
  const isFailedWithdraw = entry.type === 'withdrawal' && withdrawStatus === 'failed';
  const sign = entry.type === 'credit' ? '+' : isFailedWithdraw ? '' : '−';
  const color =
    entry.type === 'credit'
      ? '#059669'
      : isFailedWithdraw
        ? theme.colors.textMuted
        : isPendingWithdraw
          ? '#D97706'
          : '#DC2626';
  const title = isPendingWithdraw ? 'Saque Pix em análise' : entry.description;
  const statusLabel =
    entry.type === 'withdrawal' ? driverWithdrawalStatusLabel(withdrawStatus) : '';
  return (
    <View
      style={[
        styles.entry,
        isPendingWithdraw && { borderColor: '#FBBF24', backgroundColor: '#FFFBEB' },
      ]}
    >
      <View style={{ flex: 1 }}>
        <Text style={styles.entryTitle}>{title}</Text>
        <Text style={styles.entryMeta}>{formatOrderTime(entry.createdAt)}</Text>
        {statusLabel ? (
          <Text
            style={[
              styles.entryStatus,
              withdrawStatus === 'paid' && { color: '#059669' },
              withdrawStatus === 'failed' && { color: '#DC2626' },
              withdrawStatus === 'pending' && { color: '#D97706' },
            ]}
          >
            {statusLabel}
            {isPendingWithdraw ? ' · saldo ainda na carteira' : ''}
          </Text>
        ) : null}
      </View>
      <Text style={[styles.entryAmt, { color }]}>
        {sign}
        {formatPrice(entry.amount)}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.colors.background },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  list: { padding: 16, paddingBottom: 40 },
  hero: {
    backgroundColor: '#0F766E',
    borderRadius: 18,
    padding: 18,
    marginBottom: 12,
  },
  heroLbl: { color: 'rgba(255,255,255,0.8)', fontSize: 12 },
  heroVal: { color: '#fff', fontSize: 32, fontWeight: '800', marginTop: 4 },
  heroStats: { flexDirection: 'row', gap: 16, marginTop: 12 },
  heroStat: { color: 'rgba(255,255,255,0.85)', fontSize: 12 },
  rowBtns: { flexDirection: 'row', gap: 10, marginBottom: 8 },
  pixHint: { color: theme.colors.textMuted, fontSize: 12, marginBottom: 12 },
  pixWarn: { color: '#B45309', fontWeight: '600', marginBottom: 12 },
  section: { fontWeight: '800', color: theme.colors.text, marginBottom: 8, marginTop: 4 },
  empty: { color: theme.colors.textMuted, textAlign: 'center', marginTop: 20 },
  entry: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.colors.surface,
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: theme.colors.border,
    marginBottom: 8,
  },
  entryTitle: { fontWeight: '600', color: theme.colors.text, fontSize: 13 },
  entryMeta: { fontSize: 11, color: theme.colors.textMuted, marginTop: 2 },
  entryStatus: { fontSize: 11, fontWeight: '700', marginTop: 4, color: theme.colors.textMuted },
  entryAmt: { fontWeight: '800', fontSize: 14 },
});
