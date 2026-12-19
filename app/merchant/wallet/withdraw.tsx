import React, { useCallback, useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  Alert,
  ActivityIndicator,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, router, useLocalSearchParams } from 'expo-router';
import { BackHeader } from '@/components/BackHeader';
import { KeyboardScreen } from '@/components/KeyboardScreen';
import { MobileShell } from '@/components/MobileShell';
import { useAuth } from '@/context/AuthContext';
import { resolveOperatorMerchantContext } from '@/utils/merchantStores';
import { getStaffSession, staffCan } from '@/utils/merchantTeam';
import {
  MerchantWallet,
  PixKeyType,
  WALLET_MIN_WITHDRAW,
  canRequestWithdraw,
  getWallet,
  peekMerchantWallet,
  rememberMerchantLedgerBalance,
  withdrawableBalance,
  findWalletEntry,
  resolvePixDocument,
  pixKeyTypeLabel,
} from '@/utils/merchantWallet';
import { executeMerchantWithdraw, pollWithdrawStatus } from '@/services/merchantWithdraw';
import { platformLedgerList } from '@/services/platformClient';
import { getPlatformToken } from '@/services/platformSession';
import { formatPrice } from '@/data/businesses';
import { theme } from '@/constants/theme';

function walletFromRouteParams(p: Record<string, string | string[] | undefined>): MerchantWallet | null {
  const businessId = String(p.businessId || '');
  const applicationId = String(p.applicationId || '');
  const pixKey = String(p.pixKey || '').trim();
  const pixKeyType = String(p.pixKeyType || '').trim() as PixKeyType;
  if (!businessId) return null;
  const cached = peekMerchantWallet(businessId);
  if (cached?.pixKey) return cached;
  if (!pixKey || !pixKeyType) return cached;
  return {
    businessId,
    applicationId: applicationId || cached?.applicationId || '',
    pixKey,
    pixKeyType,
    pixHolderName: String(p.pixHolderName || cached?.pixHolderName || '') || null,
    pixDocument: String(p.pixDocument || cached?.pixDocument || '') || null,
    entries: cached?.entries ?? [],
    updatedAt: cached?.updatedAt || new Date().toISOString(),
  };
}

/** Inteiro = reais (1 → R$ 1; 500 → R$ 500). Vírgula ou ponto só se houver centavos. */
function parseBrl(raw: string): number {
  let t = raw.trim().replace(/\s/g, '').replace(/R\$/gi, '');
  if (!t) return NaN;
  // "1.234,56" ou "5,00"
  if (t.includes(',')) {
    return Number(t.replace(/\./g, '').replace(',', '.'));
  }
  // "5.50" decimal com ponto
  if (/^\d+\.\d{1,2}$/.test(t)) return Number(t);
  // "1.000" milhar BR
  if (/^\d{1,3}(\.\d{3})+$/.test(t)) return Number(t.replace(/\./g, ''));
  // "500" → 500 reais
  if (/^\d+$/.test(t)) return Number(t);
  return Number(t);
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

export default function MerchantWithdrawScreen() {
  const { user } = useAuth();
  const params = useLocalSearchParams();
  const seeded = useMemo(() => walletFromRouteParams(params as any), [params]);
  const [wallet, setWallet] = useState<MerchantWallet | null>(seeded);
  const [ledgerBalance, setLedgerBalance] = useState<number | null>(() => {
    const hint = Number(String(params.balanceHint || ''));
    return Number.isFinite(hint) ? hint : null;
  });
  const [appId, setAppId] = useState<string | null>(seeded?.applicationId || null);
  const [businessId, setBusinessId] = useState<string | null>(seeded?.businessId || null);
  const [amountStr, setAmountStr] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [allowed, setAllowed] = useState(true);
  const [booted, setBooted] = useState(() => !!(seeded?.pixKey && seeded?.pixKeyType));

  const refresh = useCallback(async () => {
    const sess = await getStaffSession();
    const ok = !sess || staffCan(sess.role, 'withdraw');
    setAllowed(ok);
    if (!ok) {
      Alert.alert('Saque', 'Só dono ou gerente podem sacar.', [
        { text: 'Voltar', onPress: () => router.replace('/merchant/wallet' as any) },
      ]);
      setBooted(true);
      return;
    }

    const { app, shop } = await resolveOperatorMerchantContext(user?.email);
    if (!app || !shop) {
      setBooted(true);
      return;
    }
    setAppId(app.id);
    setBusinessId(shop.businessId);
    // Storage local primeiro (bloqueante) — chave Pix no destino sem esperar nuvem.
    const local = await getWallet(shop.businessId);
    if (local) setWallet(local);
    setBooted(true);

    const token = await getPlatformToken();
    if (token) {
      const led = await platformLedgerList('merchant', shop.businessId, token);
      if (led && led.ok && typeof (led as any).balance === 'number') {
        const cloud = Number((led as any).balance);
        rememberMerchantLedgerBalance(shop.businessId, cloud);
        setLedgerBalance(cloud);
      }
    }
  }, [user?.email]);

  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh])
  );

  const balance = withdrawableBalance(wallet, ledgerBalance);
  const document = resolvePixDocument(wallet);

  function fillAll() {
    // Inteiro quando não há centavos
    const cents = Math.round(balance * 100) % 100;
    setAmountStr(cents === 0 ? String(Math.round(balance)) : balance.toFixed(2).replace('.', ','));
  }

  async function submit() {
    if (!allowed) {
      Alert.alert('Saque', 'Só dono ou gerente podem sacar.');
      return;
    }
    // Relê carteira fresca (chave Pix) antes de validar.
    const fresh =
      businessId != null ? (await getWallet(businessId)) ?? wallet : wallet;
    if (fresh) setWallet(fresh);
    if (!businessId || !appId) {
      Alert.alert('Saque', 'Loja não encontrada. Volte e abra a carteira de novo.');
      return;
    }
    if (!fresh?.pixKey || !fresh.pixKeyType) {
      Alert.alert('Chave Pix', 'Cadastre sua chave Pix antes de sacar.', [
        { text: 'Cadastrar', onPress: () => router.push('/merchant/wallet/pix' as any) },
        { text: 'OK', style: 'cancel' },
      ]);
      return;
    }
    const doc = resolvePixDocument(fresh);
    if (!doc) {
      Alert.alert('Saque', 'Cadastre o CPF/CNPJ do titular na chave Pix.', [
        { text: 'Abrir Pix', onPress: () => router.push('/merchant/wallet/pix' as any) },
        { text: 'OK', style: 'cancel' },
      ]);
      return;
    }
    const amount = parseBrl(amountStr);
    if (!Number.isFinite(amount) || amount <= 0) {
      Alert.alert('Saque', 'Informe um valor válido. Ex.: 50 ou 50,00');
      return;
    }
    const available = withdrawableBalance(fresh, ledgerBalance);
    if (amount > available + 1e-9) {
      Alert.alert(
        'Saldo insuficiente',
        `Você pediu ${formatPrice(amount)}, mas só tem ${formatPrice(available)} disponível. Não geramos o Pix.`
      );
      return;
    }
    const check = canRequestWithdraw(fresh, amount, { available });
    if (!check.ok) {
      Alert.alert('Saque', check.error);
      return;
    }

    Alert.alert(
      'Confirmar saque',
      `Enviar ${formatPrice(amount)} via Pix para ${pixKeyTypeLabel(fresh.pixKeyType)} ${fresh.pixKey}?`,
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Sacar',
          onPress: () => {
            void (async () => {
              setSubmitting(true);
              try {
                const { wallet: next, entryId, api } = await executeMerchantWithdraw({
                  businessId,
                  applicationId: appId,
                  amount,
                  pixKey: fresh.pixKey!,
                  pixKeyType: fresh.pixKeyType!,
                  holderName: fresh.pixHolderName || 'Titular Pix',
                  document: doc,
                });
                setWallet(next);

                if (!api.ok) {
                  Alert.alert('Saque', api.message || 'Não foi possível sacar.');
                  return;
                }

                if (api.manual) {
                  Alert.alert(
                    'Saque na fila',
                    api.message ||
                      `${formatPrice(amount)} solicitado. A Peça Já envia o Pix pra sua chave em breve.`,
                    [{ text: 'OK', onPress: () => router.replace('/merchant/wallet' as any) }]
                  );
                  return;
                }

                let current = next;
                let status = api.status;
                const payoutId =
                  api.payoutId ||
                  findWalletEntry(current, entryId)?.mpPayoutId ||
                  entryId;

                if (status !== 'paid' && status !== 'failed' && payoutId) {
                  for (let i = 0; i < 8; i++) {
                    await sleep(1500);
                    const polled = await pollWithdrawStatus({
                      businessId,
                      entryId,
                      payoutId,
                    });
                    if (polled.wallet) {
                      current = polled.wallet;
                      setWallet(current);
                    }
                    status = polled.api.status || status;
                    if (status === 'paid' || status === 'failed') break;
                  }
                }

                const entry = findWalletEntry(current, entryId);
                if (entry?.status === 'paid' || status === 'paid') {
                  Alert.alert(
                    api.simulated ? 'Pix simulado' : 'Pix enviado',
                    api.simulated
                      ? `${formatPrice(amount)} liquidado em modo simulação (MP_PAYOUT_MODE=simulate).`
                      : `${formatPrice(amount)} enviado via Mercado Pago para ${pixKeyTypeLabel(fresh.pixKeyType!)} ${fresh.pixKey}.`,
                    [
                      {
                        text: 'Ver comprovante',
                        onPress: () =>
                          router.replace({
                            pathname: '/merchant/wallet/receipt' as any,
                            params: { entryId },
                          }),
                      },
                      {
                        text: 'OK',
                        onPress: () => router.replace('/merchant/wallet' as any),
                      },
                    ]
                  );
                  return;
                }

                if (entry?.status === 'failed' || status === 'failed') {
                  Alert.alert(
                    'Saque falhou',
                    entry?.failReason || api.message || 'O Mercado Pago recusou o Pix-out.'
                  );
                  return;
                }

                Alert.alert(
                  'Saque em processamento',
                  'O Mercado Pago ainda está liquidando. Acompanhe no extrato da carteira.',
                  [{ text: 'OK', onPress: () => router.replace('/merchant/wallet' as any) }]
                );
              } catch (e: any) {
                Alert.alert('Saque', e?.message ?? 'Não foi possível sacar.');
              } finally {
                setSubmitting(false);
              }
            })();
          },
        },
      ]
    );
  }

  if (!booted && !wallet?.pixKey) {
    return (
      <MobileShell style={styles.screen}>
        <BackHeader title="Pedir saque" fallbackHref="/merchant/wallet" />
        <View style={styles.boot}>
          <ActivityIndicator color={theme.colors.primary} />
          <Text style={styles.bootText}>Carregando chave Pix…</Text>
        </View>
      </MobileShell>
    );
  }

  return (
    <MobileShell style={styles.screen}>
      <BackHeader title="Pedir saque" fallbackHref="/merchant/wallet" />
      <KeyboardScreen contentContainerStyle={styles.content}>
        <View style={styles.balCard}>
          <Text style={styles.balLabel}>Disponível agora</Text>
          <Text style={styles.balValue}>{formatPrice(balance)}</Text>
          <Text style={styles.balHint}>
            Sai da carteira deste aparelho
            {ledgerBalance != null
              ? `, no teto da nuvem (${formatPrice(Math.max(0, ledgerBalance))})`
              : '. Sem nuvem, o servidor pode recusar o Pix'}
            . Mínimo {formatPrice(WALLET_MIN_WITHDRAW)} · 1 saque por dia
          </Text>
        </View>

        {!wallet?.pixKey ? (
          <TouchableOpacity
            style={styles.warn}
            onPress={() => router.push('/merchant/wallet/pix' as any)}
          >
            <Ionicons name="warning-outline" size={20} color="#B45309" />
            <Text style={styles.warnText}>Cadastre sua chave Pix para sacar</Text>
          </TouchableOpacity>
        ) : !document ? (
          <TouchableOpacity
            style={styles.warn}
            onPress={() => router.push('/merchant/wallet/pix' as any)}
          >
            <Ionicons name="warning-outline" size={20} color="#B45309" />
            <Text style={styles.warnText}>Falta CPF/CNPJ do titular na chave Pix</Text>
          </TouchableOpacity>
        ) : (
          <View style={styles.pixBox}>
            <Text style={styles.pixLbl}>Destino</Text>
            <Text style={styles.pixVal}>
              {pixKeyTypeLabel(wallet.pixKeyType!)} · {wallet.pixKey}
            </Text>
            {wallet.pixHolderName ? (
              <Text style={styles.pixName}>{wallet.pixHolderName}</Text>
            ) : null}
            <Text style={styles.pixName}>
              Doc · {document.length === 14 ? 'CNPJ' : 'CPF'} {document}
            </Text>
          </View>
        )}

        <Text style={styles.label}>Valor do saque</Text>
        <View style={styles.inputRow}>
          <Text style={styles.currency}>R$</Text>
          <TextInput
            style={styles.input}
            value={amountStr}
            onChangeText={setAmountStr}
            keyboardType="decimal-pad"
            placeholder="ex.: 50"
            placeholderTextColor={theme.colors.textMuted}
          />
          <TouchableOpacity onPress={fillAll} style={styles.allBtn}>
            <Text style={styles.allBtnText}>Tudo</Text>
          </TouchableOpacity>
        </View>
        <Text style={styles.amountHint}>Pode digitar só o inteiro: 1 = R$ 1,00 · 500 = R$ 500,00</Text>

        <TouchableOpacity
          style={[
            styles.submit,
            (submitting || !wallet?.pixKey || !document) && styles.submitOff,
          ]}
          onPress={() => void submit()}
          disabled={submitting || !wallet?.pixKey || !document}
          activeOpacity={0.85}
        >
          <Text style={styles.submitText}>{submitting ? 'Enviando Pix…' : 'Confirmar saque'}</Text>
        </TouchableOpacity>
      </KeyboardScreen>
    </MobileShell>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.colors.background },
  boot: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 },
  bootText: { color: theme.colors.textMuted, fontSize: theme.fontSize.sm },
  content: { padding: 16, gap: 12, paddingBottom: 40 },
  balCard: {
    backgroundColor: theme.colors.surface,
    borderRadius: 14,
    padding: 16,
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  balLabel: { color: theme.colors.textMuted, fontSize: theme.fontSize.sm },
  balValue: {
    fontSize: 28,
    fontWeight: '800',
    color: theme.colors.text,
    marginTop: 4,
  },
  balHint: { color: theme.colors.textMuted, fontSize: 12, marginTop: 6 },
  warn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#FEF3C7',
    padding: 12,
    borderRadius: 10,
  },
  warnText: { flex: 1, color: '#92400E', fontWeight: '600', fontSize: theme.fontSize.sm },
  pixBox: {
    backgroundColor: theme.colors.surface,
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: theme.colors.border,
    gap: 2,
  },
  pixLbl: { color: theme.colors.textMuted, fontSize: 11 },
  pixVal: { color: theme.colors.text, fontWeight: '600', fontSize: theme.fontSize.sm },
  pixName: { color: theme.colors.textMuted, fontSize: 12 },
  label: { fontWeight: '700', color: theme.colors.text, marginTop: 4 },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.colors.border,
    paddingHorizontal: 14,
    gap: 8,
  },
  currency: { fontWeight: '700', color: theme.colors.textMuted },
  input: {
    flex: 1,
    paddingVertical: 14,
    fontSize: theme.fontSize.lg,
    fontWeight: '700',
    color: theme.colors.text,
  },
  amountHint: { color: theme.colors.textMuted, fontSize: 12, marginTop: -4 },
  allBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: theme.colors.primary + '18',
  },
  allBtnText: { color: theme.colors.primary, fontWeight: '700', fontSize: 12 },
  submit: {
    marginTop: 8,
    backgroundColor: '#059669',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
  },
  submitOff: { opacity: 0.5 },
  submitText: { color: '#fff', fontWeight: '700', fontSize: theme.fontSize.md },
});
