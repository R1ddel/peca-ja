/**
 * Fila de saques manuais — caminho curto:
 * 1) Copiar chave  2) Pagar no MP  3) Marcar pago
 */
import React, { useCallback, useMemo, useState } from 'react';
import { View, Text, ScrollView, RefreshControl, TouchableOpacity, TextInput } from 'react-native';
import { useFocusEffect } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import { useAdminGate } from '@/app/admin/_useAdminGate';
import { getPlatformToken } from '@/services/platformSession';
import {
  platformAdminWithdrawalCancel,
  platformAdminWithdrawalMarkPaid,
  platformAdminWithdrawalSetAmount,
  platformAdminWithdrawalsList,
} from '@/services/platformClient';
import { formatPrice } from '@/data/businesses';
import { hq, hqStyles } from '@/app/admin/_ui';
import { ErrBox, LoadingBlock, PageHeader, StatusPill } from '@/app/admin/_components';

type Row = {
  id: string;
  ownerType: 'merchant' | 'driver';
  ownerId: string;
  displayName?: string;
  amount: number;
  pixKey: string;
  pixKeyType: string;
  holderName: string;
  document: string;
  status: 'pending' | 'paid' | 'cancelled';
  createdAt: string;
  paidAt?: string;
  paidByName?: string;
  receipt?: string;
  label?: string;
};

type OwnerTab = 'driver' | 'merchant';

function codeOf(id: string) {
  return id.replace(/[^a-zA-Z0-9]/g, '').slice(-6).toUpperCase();
}
function fmtShort(iso?: string) {
  if (!iso) return '';
  return new Date(iso).toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}
function parseBrl(raw: string): number {
  const n = Number(
    String(raw || '')
      .replace(/\s/g, '')
      .replace(/R\$/gi, '')
      .replace(/\./g, '')
      .replace(',', '.')
  );
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

/** Valor pra colar no MP/bancos BR — vírgula. `5.00` vira 500 neles. */
function brlPaste(amount: number): string {
  return amount.toFixed(2).replace('.', ',');
}

export default function AdminWithdrawalsScreen() {
  const { ok, isLoading: gateLoading, isWeb } = useAdminGate();
  const [rows, setRows] = useState<Row[]>([]);
  const [ownerTab, setOwnerTab] = useState<OwnerTab>('driver');
  const [showPaid, setShowPaid] = useState(false);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [fixAmount, setFixAmount] = useState('5,00');

  const load = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const token = await getPlatformToken();
      if (!token) {
        setErr('Sem sessão cloud.');
        return;
      }
      const res = await platformAdminWithdrawalsList(token, 'all');
      if (!res?.ok) {
        setErr((res as any)?.message || 'Falha ao carregar saques.');
        return;
      }
      setRows((((res as any).withdrawals || []) as Row[]) || []);
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (ok) void load();
    }, [ok, load])
  );

  const pending = useMemo(
    () =>
      rows
        .filter((r) => r.status === 'pending' && r.ownerType === ownerTab)
        .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()),
    [rows, ownerTab]
  );
  const paid = useMemo(
    () =>
      rows
        .filter((r) => r.status === 'paid' && r.ownerType === ownerTab)
        .sort((a, b) => new Date(b.paidAt || 0).getTime() - new Date(a.paidAt || 0).getTime())
        .slice(0, 12),
    [rows, ownerTab]
  );

  const current = useMemo(() => {
    if (!pending.length) return null;
    if (pickedId) return pending.find((r) => r.id === pickedId) || pending[0];
    return pending[0];
  }, [pending, pickedId]);

  const pendingTotal = pending.reduce((s, r) => s + r.amount, 0);
  const driverCount = rows.filter((r) => r.status === 'pending' && r.ownerType === 'driver').length;
  const merchantCount = rows.filter((r) => r.status === 'pending' && r.ownerType === 'merchant').length;

  async function copyText(label: string, value: string) {
    try {
      await Clipboard.setStringAsync(value);
      setMsg(`${label} copiado.`);
    } catch {
      setMsg(value);
    }
  }

  async function copyPixPack(row: Row) {
    const code = codeOf(row.id);
    const valor = brlPaste(row.amount);
    const pack = [
      row.pixKey,
      '',
      `Valor: ${valor}`,
      `Nome: ${row.holderName}`,
      `Desc: PECAJA ${code}`,
    ].join('\n');
    try {
      await Clipboard.setStringAsync(pack);
      setMsg(`Chave + valor (${valor}) copiados. Cole no Mercado Pago.`);
    } catch {
      setMsg(pack);
    }
  }

  async function copyValorOnly(row: Row) {
    const valor = brlPaste(row.amount);
    await copyText('Valor', valor);
  }

  async function fixZeroAmount(row: Row) {
    if (busyId) return;
    const amount = parseBrl(fixAmount);
    if (amount < 0.01) {
      setErr('Informe o valor (ex.: 5,00).');
      return;
    }
    setBusyId(row.id);
    setErr('');
    setMsg('');
    try {
      const token = await getPlatformToken();
      if (!token) return;
      const res = await platformAdminWithdrawalSetAmount(
        token,
        row.id,
        amount,
        'Correção HQ: valor era R$ 0'
      );
      if (!res?.ok) {
        setErr((res as any)?.message || 'Falha ao corrigir valor.');
        return;
      }
      setMsg(`Valor corrigido para ${formatPrice(amount)}.`);
      await load();
    } finally {
      setBusyId(null);
    }
  }

  async function cancelRow(row: Row) {
    if (busyId) return;
    setBusyId(row.id);
    setErr('');
    setMsg('');
    try {
      const token = await getPlatformToken();
      if (!token) return;
      const res = await platformAdminWithdrawalCancel(token, row.id, 'Cancelado no HQ');
      if (!res?.ok) {
        setErr((res as any)?.message || 'Falha ao cancelar.');
        return;
      }
      setMsg('Saque cancelado.');
      setConfirming(false);
      setPickedId(null);
      await load();
    } finally {
      setBusyId(null);
    }
  }

  async function markPaid(row: Row) {
    if (busyId) return;
    if (row.amount < 0.01) {
      setErr('Corriga o valor antes de marcar pago.');
      return;
    }
    setBusyId(row.id);
    setErr('');
    setMsg('');
    try {
      const token = await getPlatformToken();
      if (!token) return;
      const res = await platformAdminWithdrawalMarkPaid(token, row.id, 'Pix manual no MP');
      if (!res?.ok) {
        setErr((res as any)?.message || 'Falha ao marcar.');
        return;
      }
      setMsg(`Pago · ${formatPrice(row.amount)} pra ${row.holderName}.`);
      setConfirming(false);
      setPickedId(null);
      await load();
    } finally {
      setBusyId(null);
    }
  }

  if (!isWeb || gateLoading) return <LoadingBlock />;
  if (!ok) return null;

  return (
    <ScrollView
      style={hqStyles.screen}
      contentContainerStyle={hqStyles.content}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void load()} />}
    >
      <PageHeader title="Saques" lead="Copiar chave → pagar no MP → marcar pago." />
      <ErrBox message={err} />
      {msg ? (
        <View style={hqStyles.okBox}>
          <Text style={hqStyles.okText}>{msg}</Text>
        </View>
      ) : null}

      <View style={[hqStyles.row, { marginBottom: 16, gap: 8 }]}>
        {(
          [
            ['driver', `Motoboys (${driverCount})`],
            ['merchant', `Comércios (${merchantCount})`],
          ] as const
        ).map(([k, label]) => (
          <TouchableOpacity
            key={k}
            style={[
              hqStyles.btnGhost,
              ownerTab === k && { borderColor: hq.green, backgroundColor: hq.greenDim },
            ]}
            onPress={() => {
              setOwnerTab(k);
              setPickedId(null);
              setConfirming(false);
              setShowPaid(false);
            }}
          >
            <Text
              style={[
                hqStyles.btnGhostText,
                ownerTab === k && { color: hq.greenDark || hq.green, fontWeight: '800' },
              ]}
            >
              {label}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {!current ? (
        <View style={hqStyles.card}>
          <Text style={hqStyles.h2}>Fila vazia</Text>
          <Text style={hqStyles.lead}>Nenhum saque pendente nesta aba.</Text>
        </View>
      ) : (
        <View
          style={[
            hqStyles.card,
            { borderColor: hq.green, borderWidth: 2, gap: 12, paddingVertical: 18 },
          ]}
        >
          <View style={[hqStyles.row, { justifyContent: 'space-between', alignItems: 'center' }]}>
            <Text style={hqStyles.kpiLabel}>
              {pending.length} na fila · {formatPrice(pendingTotal)}
            </Text>
            <StatusPill label="PAGAR AGORA" tone="amber" />
          </View>

          <Text style={[hqStyles.h2, { fontSize: 18 }]}>
            {current.ownerType === 'driver' ? 'Motoboy' : 'Loja'} ·{' '}
            {current.displayName || current.holderName}
          </Text>
          <Text style={[hqStyles.kpiValue, { fontSize: 40, marginBottom: 0 }]}>
            {formatPrice(current.amount)}
          </Text>
          <Text style={hqStyles.lead}>
            {current.holderName} · {current.pixKeyType} · {fmtShort(current.createdAt)}
          </Text>

          {current.amount < 0.01 ? (
            <View style={[hqStyles.errBox, { gap: 8 }]}>
              <Text style={hqStyles.errText}>Valor zerado — corrija antes de pagar.</Text>
              <TextInput
                style={hqStyles.input}
                value={fixAmount}
                onChangeText={setFixAmount}
                placeholder="5,00"
                placeholderTextColor={hq.muted}
                keyboardType="decimal-pad"
              />
              <View style={[hqStyles.row, { gap: 8 }]}>
                <TouchableOpacity
                  style={hqStyles.btn}
                  disabled={busyId === current.id}
                  onPress={() => void fixZeroAmount(current)}
                >
                  <Text style={hqStyles.btnText}>Corrigir valor</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={hqStyles.btnGhost}
                  disabled={busyId === current.id}
                  onPress={() => void cancelRow(current)}
                >
                  <Text style={hqStyles.btnGhostText}>Cancelar</Text>
                </TouchableOpacity>
              </View>
            </View>
          ) : (
            <>
              <TouchableOpacity
                style={[hqStyles.btn, { paddingVertical: 16 }]}
                onPress={() => void copyPixPack(current)}
              >
                <Text style={[hqStyles.btnText, { fontSize: 16 }]}>1. Copiar chave + valor</Text>
              </TouchableOpacity>

              <View style={[hqStyles.row, { gap: 8 }]}>
                <TouchableOpacity
                  style={[hqStyles.btnGhost, { flex: 1 }]}
                  onPress={() => void copyText('Chave', current.pixKey)}
                >
                  <Text style={hqStyles.btnGhostText} numberOfLines={1}>
                    Só chave
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[hqStyles.btnGhost, { flex: 1 }]}
                  onPress={() => void copyValorOnly(current)}
                >
                  <Text style={hqStyles.btnGhostText}>Só valor</Text>
                </TouchableOpacity>
              </View>

              <Text style={[hqStyles.lead, { textAlign: 'center' }]}>
                2. Abra o Mercado Pago e envie o Pix
              </Text>

              {!confirming ? (
                <TouchableOpacity
                  style={[
                    hqStyles.btn,
                    {
                      paddingVertical: 16,
                      backgroundColor: hq.greenDark || hq.green,
                      opacity: busyId === current.id ? 0.5 : 1,
                    },
                  ]}
                  disabled={busyId === current.id}
                  onPress={() => setConfirming(true)}
                >
                  <Text style={[hqStyles.btnText, { fontSize: 16 }]}>3. Já paguei — marcar</Text>
                </TouchableOpacity>
              ) : (
                <View style={[hqStyles.cardQuiet, { padding: 14, gap: 10 }]}>
                  <Text style={[hqStyles.lead, { fontWeight: '800', color: hq.text }]}>
                    Confirma Pix de {formatPrice(current.amount)} pra {current.holderName}?
                  </Text>
                  <View style={[hqStyles.row, { gap: 8 }]}>
                    <TouchableOpacity
                      style={[hqStyles.btn, { flex: 1, opacity: busyId === current.id ? 0.5 : 1 }]}
                      disabled={busyId === current.id}
                      onPress={() => void markPaid(current)}
                    >
                      <Text style={hqStyles.btnText}>
                        {busyId === current.id ? 'Salvando…' : 'Sim, marcar pago'}
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={hqStyles.btnGhost}
                      onPress={() => setConfirming(false)}
                    >
                      <Text style={hqStyles.btnGhostText}>Voltar</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              )}

              <TouchableOpacity onPress={() => void cancelRow(current)}>
                <Text style={[hqStyles.lead, { textAlign: 'center', color: hq.muted }]}>
                  Cancelar este saque
                </Text>
              </TouchableOpacity>
            </>
          )}
        </View>
      )}

      {pending.length > 1 ? (
        <View style={{ marginTop: 20, gap: 8 }}>
          <Text style={hqStyles.h2}>Próximos na fila</Text>
          {pending
            .filter((r) => r.id !== current?.id)
            .map((row) => (
              <TouchableOpacity
                key={row.id}
                style={[hqStyles.cardQuiet, { padding: 12 }]}
                onPress={() => {
                  setPickedId(row.id);
                  setConfirming(false);
                }}
              >
                <View style={[hqStyles.row, { justifyContent: 'space-between' }]}>
                  <Text style={{ color: hq.text, fontWeight: '700' }}>
                    {row.displayName || row.holderName}
                  </Text>
                  <Text style={{ color: hq.text, fontWeight: '800' }}>
                    {formatPrice(row.amount)}
                  </Text>
                </View>
                <Text style={hqStyles.lead}>{fmtShort(row.createdAt)}</Text>
              </TouchableOpacity>
            ))}
        </View>
      ) : null}

      <TouchableOpacity
        style={{ marginTop: 24, marginBottom: 8 }}
        onPress={() => setShowPaid((v) => !v)}
      >
        <Text style={[hqStyles.lead, { fontWeight: '700', color: hq.text }]}>
          {showPaid ? '▾' : '▸'} Já pagos ({paid.length})
        </Text>
      </TouchableOpacity>
      {showPaid
        ? paid.map((row) => (
            <View key={row.id} style={[hqStyles.cardQuiet, { padding: 12, marginBottom: 8 }]}>
              <View style={[hqStyles.row, { justifyContent: 'space-between' }]}>
                <Text style={{ color: hq.text, fontWeight: '600' }}>
                  {row.displayName || row.holderName}
                </Text>
                <Text style={{ color: hq.green, fontWeight: '800' }}>
                  {formatPrice(row.amount)}
                </Text>
              </View>
              <Text style={hqStyles.lead}>Pago {fmtShort(row.paidAt)}</Text>
            </View>
          ))
        : null}
    </ScrollView>
  );
}
