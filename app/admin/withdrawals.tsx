/**
 * Fila de saques manuais — fluxo guiado anti-duplicidade.
 * Regra de ouro: um Pix por código. Pagou? Marca. Marcou? Nunca mais paga.
 */
import React, { useCallback, useMemo, useState } from 'react';
import { View, Text, ScrollView, RefreshControl, TouchableOpacity, TextInput } from 'react-native';
import { useFocusEffect } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import { useAdminGate } from '@/app/admin/_useAdminGate';
import { getPlatformToken } from '@/services/platformSession';
import {
  platformAdminWithdrawalMarkPaid,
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

const DAY_MS = 24 * 60 * 60 * 1000;

function codeOf(id: string) {
  return id.replace(/[^a-zA-Z0-9]/g, '').slice(-6).toUpperCase();
}
function isToday(iso?: string) {
  if (!iso) return false;
  return new Date(iso).toDateString() === new Date().toDateString();
}
function fmtDate(iso?: string) {
  return iso ? new Date(iso).toLocaleString('pt-BR') : '';
}

type OwnerTab = 'driver' | 'merchant' | 'all';
type StatusFilter = 'pending' | 'paid' | 'all';

export default function AdminWithdrawalsScreen() {
  const { ok, isLoading: gateLoading, isWeb } = useAdminGate();
  const [rows, setRows] = useState<Row[]>([]);
  const [ownerTab, setOwnerTab] = useState<OwnerTab>('driver');
  const [filter, setFilter] = useState<StatusFilter>('pending');
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [receipt, setReceipt] = useState('');
  const [checked, setChecked] = useState(false);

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

  const scoped = useMemo(
    () => (ownerTab === 'all' ? rows : rows.filter((r) => r.ownerType === ownerTab)),
    [rows, ownerTab]
  );

  const pending = useMemo(
    () =>
      scoped
        .filter((r) => r.status === 'pending')
        .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()),
    [scoped]
  );
  const paid = useMemo(
    () =>
      scoped
        .filter((r) => r.status === 'paid')
        .sort((a, b) => new Date(b.paidAt || 0).getTime() - new Date(a.paidAt || 0).getTime()),
    [scoped]
  );

  const pendingDrivers = rows.filter((r) => r.status === 'pending' && r.ownerType === 'driver');
  const pendingMerchants = rows.filter((r) => r.status === 'pending' && r.ownerType === 'merchant');
  const paidToday = paid.filter((r) => isToday(r.paidAt));
  const pendingTotal = pending.reduce((s, r) => s + r.amount, 0);
  const paidTodayTotal = paidToday.reduce((s, r) => s + r.amount, 0);
  const driverPendingTotal = pendingDrivers.reduce((s, r) => s + r.amount, 0);
  const merchantPendingTotal = pendingMerchants.reduce((s, r) => s + r.amount, 0);

  /** Pago nas últimas 24h para o mesmo dono — alerta de possível duplicidade. */
  function recentPaidFor(row: Row) {
    const now = Date.now();
    return rows
      .filter((r) => r.status === 'paid')
      .filter(
        (p) =>
          p.ownerId === row.ownerId &&
          p.ownerType === row.ownerType &&
          now - new Date(p.paidAt || 0).getTime() < DAY_MS
      );
  }

  const visible: Row[] = filter === 'pending' ? pending : filter === 'paid' ? paid : [...pending, ...paid];
  const activeId = openId ?? pending[0]?.id ?? null;

  function switchOwner(tab: OwnerTab) {
    setOwnerTab(tab);
    setOpenId(null);
    resetConfirm();
  }

  async function copyText(label: string, value: string) {
    try {
      await Clipboard.setStringAsync(value);
      setMsg(`${label} copiado.`);
    } catch {
      setMsg(value);
    }
  }

  function resetConfirm() {
    setConfirmId(null);
    setReceipt('');
    setChecked(false);
  }

  async function markPaid(row: Row) {
    if (busyId) return;
    setBusyId(row.id);
    setErr('');
    setMsg('');
    try {
      const token = await getPlatformToken();
      if (!token) return;
      const res = await platformAdminWithdrawalMarkPaid(
        token,
        row.id,
        'Pix manual no app MP',
        receipt.trim() || undefined
      );
      if (!res?.ok) {
        setErr((res as any)?.message || 'Falha ao marcar.');
        return;
      }
      setMsg(`Saque ${codeOf(row.id)} marcado como PAGO. Não envie outro Pix para ele.`);
      resetConfirm();
      setOpenId(null);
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
      <PageHeader
        title="Saques (Pix manual)"
        lead="Separe motoboy e comércio. Em cada aba, pague o card PRÓXIMO de cima pra baixo. Um Pix por código — depois de PAGO, nunca mais."
      />
      <ErrBox message={err} />
      {msg ? (
        <View style={hqStyles.okBox}>
          <Text style={hqStyles.okText}>{msg}</Text>
        </View>
      ) : null}

      <View style={[hqStyles.row, { marginBottom: 12 }]}>
        {([
          ['driver', `Motoboys (${pendingDrivers.length})`],
          ['merchant', `Comércios (${pendingMerchants.length})`],
          ['all', 'Todos'],
        ] as const).map(([k, label]) => (
          <TouchableOpacity
            key={k}
            style={[
              hqStyles.btnGhost,
              ownerTab === k && { borderColor: hq.green, backgroundColor: hq.greenDim },
            ]}
            onPress={() => switchOwner(k)}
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

      <View style={[hqStyles.row, { marginBottom: 12 }]}>
        <View style={[hqStyles.card, { flex: 1, minWidth: 140 }]}>
          <Text style={hqStyles.kpiValue}>{pendingDrivers.length}</Text>
          <Text style={hqStyles.kpiLabel}>
            Motoboys a pagar · {formatPrice(driverPendingTotal)}
          </Text>
        </View>
        <View style={[hqStyles.card, { flex: 1, minWidth: 140 }]}>
          <Text style={hqStyles.kpiValue}>{pendingMerchants.length}</Text>
          <Text style={hqStyles.kpiLabel}>
            Comércios a pagar · {formatPrice(merchantPendingTotal)}
          </Text>
        </View>
        <View style={[hqStyles.card, { flex: 1, minWidth: 140 }]}>
          <Text style={hqStyles.kpiValue}>{paidToday.length}</Text>
          <Text style={hqStyles.kpiLabel}>
            {ownerTab === 'driver'
              ? 'Motoboys'
              : ownerTab === 'merchant'
                ? 'Comércios'
                : 'Fila'}{' '}
            pagos hoje · {formatPrice(paidTodayTotal)}
          </Text>
        </View>
      </View>

      <View style={[hqStyles.okBox, { marginBottom: 12 }]}>
        <Text style={hqStyles.okText}>
          {ownerTab === 'driver'
            ? `Fila de MOTOBOYS · ${pending.length} pendente(s) · ${formatPrice(pendingTotal)}`
            : ownerTab === 'merchant'
              ? `Fila de COMÉRCIOS · ${pending.length} pendente(s) · ${formatPrice(pendingTotal)}`
              : `Todas as filas · ${pending.length} pendente(s) · ${formatPrice(pendingTotal)}`}
        </Text>
      </View>

      <View style={[hqStyles.row, { marginBottom: 12 }]}>
        {([
          ['pending', 'Pendentes'],
          ['paid', 'Já pagos'],
          ['all', 'Todos os status'],
        ] as const).map(([k, label]) => (
          <TouchableOpacity
            key={k}
            style={[hqStyles.btnGhost, filter === k && { borderColor: hq.green }]}
            onPress={() => {
              setFilter(k);
              setOpenId(null);
              resetConfirm();
            }}
          >
            <Text style={hqStyles.btnGhostText}>{label}</Text>
          </TouchableOpacity>
        ))}
      </View>

      {visible.length === 0 ? (
        <Text style={hqStyles.empty}>
          {filter === 'pending'
            ? ownerTab === 'driver'
              ? 'Nenhum saque de motoboy pendente. Tudo em dia ✔'
              : ownerTab === 'merchant'
                ? 'Nenhum saque de comércio pendente. Tudo em dia ✔'
                : 'Nenhum saque pendente. Tudo em dia ✔'
            : 'Nenhum saque neste filtro.'}
        </Text>
      ) : (
        visible.map((row) => {
          const isPending = row.status === 'pending';
          const isActive = isPending && row.id === activeId;
          const isConfirming = confirmId === row.id;
          const dupes = isPending ? recentPaidFor(row) : [];
          const code = codeOf(row.id);
          const who = row.displayName || row.ownerId;
          const description = `PECAJA ${code}`;
          return (
            <View
              key={row.id}
              style={[
                hqStyles.card,
                isActive && { borderColor: hq.green, borderWidth: 2 },
                !isPending && { opacity: 0.85 },
              ]}
            >
              <View style={[hqStyles.row, { justifyContent: 'space-between', marginBottom: 8 }]}>
                <Text style={hqStyles.h2}>
                  {row.ownerType === 'driver' ? 'Entregador' : 'Comércio'} · {who}
                </Text>
                <StatusPill
                  label={isPending ? (isActive ? 'PRÓXIMO' : 'Na fila') : row.status === 'paid' ? 'PAGO' : row.status}
                  tone={isPending ? 'amber' : row.status === 'paid' ? 'green' : 'muted'}
                />
              </View>

              <Text style={[hqStyles.kpiValue, { marginBottom: 4 }]}>{formatPrice(row.amount)}</Text>
              <Text style={[hqStyles.lead, { fontWeight: '800', color: hq.text }]}>Código: {code}</Text>
              <Text style={hqStyles.lead}>Pedido em {fmtDate(row.createdAt)}</Text>

              {!isPending ? (
                <View style={[hqStyles.okBox, { marginTop: 10 }]}>
                  <Text style={hqStyles.okText}>
                    JÁ PAGO em {fmtDate(row.paidAt)}
                    {row.paidByName ? ` por ${row.paidByName}` : ''}
                    {row.receipt ? ` · comprovante ${row.receipt}` : ''}. Não pague de novo.
                  </Text>
                </View>
              ) : null}

              {dupes.length > 0 ? (
                <View style={[hqStyles.errBox, { marginTop: 10 }]}>
                  <Text style={hqStyles.errText}>
                    ATENÇÃO: este dono já recebeu {dupes.length} saque(s) pago(s) nas últimas 24h (
                    {dupes.map((d) => `${codeOf(d.id)} ${formatPrice(d.amount)}`).join(', ')}). Confirme que
                    este é outro pedido antes de enviar.
                  </Text>
                </View>
              ) : null}

              {isPending && !isActive ? (
                <View style={[hqStyles.row, { marginTop: 12 }]}>
                  <TouchableOpacity
                    style={hqStyles.btnGhost}
                    onPress={() => {
                      resetConfirm();
                      setOpenId(row.id);
                    }}
                  >
                    <Text style={hqStyles.btnGhostText}>Abrir este saque</Text>
                  </TouchableOpacity>
                </View>
              ) : null}

              {isActive ? (
                <View style={{ marginTop: 12, gap: 8 }}>
                  <Text style={hqStyles.lead}>Titular: {row.holderName}</Text>
                  <Text style={hqStyles.lead}>
                    Chave ({row.pixKeyType}): {row.pixKey}
                  </Text>
                  <Text style={hqStyles.lead}>Doc: {row.document}</Text>

                  <Text style={[hqStyles.lead, { fontWeight: '800', color: hq.text, marginTop: 6 }]}>
                    Passo a passo
                  </Text>
                  <Text style={hqStyles.lead}>1. Copie a chave e o valor abaixo.</Text>
                  <View style={[hqStyles.row, { gap: 8 }]}>
                    <TouchableOpacity style={hqStyles.btnGhost} onPress={() => void copyText('Chave Pix', row.pixKey)}>
                      <Text style={hqStyles.btnGhostText}>Copiar chave</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={hqStyles.btnGhost}
                      onPress={() => void copyText('Valor', row.amount.toFixed(2))}
                    >
                      <Text style={hqStyles.btnGhostText}>Copiar valor</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={hqStyles.btnGhost}
                      onPress={() => void copyText('Descrição', description)}
                    >
                      <Text style={hqStyles.btnGhostText}>Copiar descrição ({description})</Text>
                    </TouchableOpacity>
                  </View>
                  <Text style={hqStyles.lead}>
                    2. No app do Mercado Pago, mande o Pix e cole a descrição (assim o extrato mostra o código {code}
                    ).
                  </Text>
                  <Text style={hqStyles.lead}>
                    3. Volte aqui e toque em "Já enviei o Pix". Antes de enviar, confira no extrato do MP se não existe um
                    Pix com o código {code}.
                  </Text>

                  {!isConfirming ? (
                    <View style={[hqStyles.row, { marginTop: 6 }]}>
                      <TouchableOpacity
                        style={hqStyles.btn}
                        onPress={() => {
                          setConfirmId(row.id);
                          setReceipt('');
                          setChecked(false);
                        }}
                      >
                        <Text style={hqStyles.btnText}>Já enviei o Pix</Text>
                      </TouchableOpacity>
                    </View>
                  ) : (
                    <View style={[hqStyles.cardQuiet, { padding: 12, gap: 8 }]}>
                      <Text style={[hqStyles.lead, { fontWeight: '800', color: hq.text }]}>
                        Confirmar: {formatPrice(row.amount)} para {row.holderName} · código {code}
                      </Text>
                      <Text style={hqStyles.lead}>ID/comprovante do Pix no MP (opcional, mas evita duplicar):</Text>
                      <TextInput
                        style={hqStyles.input}
                        value={receipt}
                        onChangeText={setReceipt}
                        placeholder="Cole o ID da transação do MP"
                        placeholderTextColor={hq.muted}
                        autoCapitalize="none"
                      />
                      <TouchableOpacity onPress={() => setChecked((c) => !c)} style={{ flexDirection: 'row', gap: 8 }}>
                        <Text style={{ color: hq.text, fontSize: 18 }}>{checked ? '☑' : '☐'}</Text>
                        <Text style={[hqStyles.lead, { flex: 1 }]}>
                          Conferi o extrato do MP: o Pix de {formatPrice(row.amount)} foi enviado UMA vez só.
                        </Text>
                      </TouchableOpacity>
                      <View style={[hqStyles.row, { gap: 8 }]}>
                        <TouchableOpacity
                          style={[hqStyles.btn, { opacity: checked && busyId !== row.id ? 1 : 0.4 }]}
                          disabled={!checked || busyId === row.id}
                          onPress={() => void markPaid(row)}
                        >
                          <Text style={hqStyles.btnText}>{busyId === row.id ? 'Salvando…' : 'Confirmar e marcar PAGO'}</Text>
                        </TouchableOpacity>
                        <TouchableOpacity style={hqStyles.btnGhost} onPress={resetConfirm}>
                          <Text style={hqStyles.btnGhostText}>Voltar</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  )}
                </View>
              ) : null}
            </View>
          );
        })
      )}

      <Text style={[hqStyles.lead, { marginTop: 16 }]}>
        Fluxo: carteira do app → Pedir saque (1 por dia) → aparece aqui → você manda o Pix no MP com a descrição PECAJA
        + código → marca PAGO. O saldo já foi debitado da carteira no pedido, então o app nunca libera dinheiro que a
        pessoa não tem.
      </Text>
    </ScrollView>
  );
}
