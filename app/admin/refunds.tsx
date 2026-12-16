/**
 * Estornos — fluxo guiado (igual Saques): um card aberto por vez,
 * detalhes completos do pedido, estorno automático no MP + fallback manual.
 */
import React, { useCallback, useMemo, useState } from 'react';
import { View, Text, ScrollView, RefreshControl, TouchableOpacity, TextInput } from 'react-native';
import { useFocusEffect } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import { useAdminGate } from '@/app/admin/_useAdminGate';
import { getPlatformToken } from '@/services/platformSession';
import {
  platformAdminRefundMarkManual,
  platformAdminRefundPaymentLookup,
  platformAdminRefundsList,
} from '@/services/platformClient';
import { requestPaymentRefund } from '@/services/paymentRefund';
import { formatPrice } from '@/data/businesses';
import { hq, hqStyles } from '@/app/admin/_ui';
import { ErrBox, LoadingBlock, PageHeader, StatusPill } from '@/app/admin/_components';

type Item = { name: string; qty: number; price: number };
type Row = {
  orderId: string;
  shopName: string;
  customerName: string;
  customerPhone?: string;
  customerEmail?: string;
  payKind?: 'pix' | 'card' | 'other';
  address?: string;
  total: number;
  subtotal?: number | null;
  deliveryFee?: number | null;
  platformFee?: number | null;
  discount?: number | null;
  establishmentAmount?: number | null;
  driverAmount?: number | null;
  status: string;
  paymentMethod?: string;
  paymentId: string;
  paymentProvider: string;
  createdAt: string;
  cancelledAt?: string;
  cancelReason: string;
  cancelledBy: string;
  driverName?: string;
  items?: Item[];
  itemCount?: number;
  refundStatus: string;
  refundId: string;
  refundMessage: string;
  refundAt: string;
  policyKind?: 'in' | 'out';
  policyLabel?: string;
  policyDetail?: string;
};

type Tab = 'todo' | 'done' | 'all';
type Step = 'detail' | 'auto' | 'manual';

type MpLookup = {
  kind: 'pix' | 'card' | 'other';
  paymentId: string;
  orderId?: string;
  status: string;
  amount: number | null;
  payerEmail?: string;
  payerName?: string;
  cardLastFour?: string;
  cardBrand?: string;
  installments?: number;
  refundedAmount?: number;
  dateApproved?: string;
  howToRefund: string;
};

function fmt(iso?: string) {
  return iso ? new Date(iso).toLocaleString('pt-BR') : '';
}
function short(id: string) {
  return id.replace(/[^a-zA-Z0-9]/g, '').slice(-6).toUpperCase();
}
function statusLabel(s: string) {
  const map: Record<string, string> = {
    pending: 'Pendente',
    preparing: 'Preparando',
    ready: 'Pronto',
    delivering: 'Em entrega',
    delivered: 'Entregue',
    cancelled: 'Cancelado',
    awaiting_customer: 'Aguardando cliente',
  };
  return map[s] || s;
}

export default function AdminRefundsScreen() {
  const { ok, isLoading: gateLoading, isWeb } = useAdminGate();
  const [refunds, setRefunds] = useState<Row[]>([]);
  const [eligible, setEligible] = useState<Row[]>([]);
  const [counts, setCounts] = useState({ paidOrders: 0, eligible: 0, refunded: 0 });
  const [tab, setTab] = useState<Tab>('todo');
  const [q, setQ] = useState('');
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [step, setStep] = useState<Step>('detail');
  const [reason, setReason] = useState('');
  const [receipt, setReceipt] = useState('');
  const [checked, setChecked] = useState(false);
  const [checkedOut, setCheckedOut] = useState(false);
  const [rowMsg, setRowMsg] = useState<{ id: string; ok: boolean; text: string } | null>(null);
  const [mpLookup, setMpLookup] = useState<MpLookup | null>(null);
  const [mpLookupErr, setMpLookupErr] = useState('');
  const [mpLookupLoading, setMpLookupLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const token = await getPlatformToken();
      if (!token) {
        setErr('Sem sessão cloud.');
        return;
      }
      const res: any = await platformAdminRefundsList(token);
      if (!res?.ok) {
        setErr(res?.message || 'Falha ao carregar estornos.');
        return;
      }
      setRefunds(res.refunds || []);
      setEligible(res.eligible || []);
      setCounts(res.counts || { paidOrders: 0, eligible: 0, refunded: 0 });
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (ok) void load();
    }, [ok, load])
  );

  const failed = refunds.filter((r) => r.refundStatus === 'failed');
  const processing = refunds.filter((r) => r.refundStatus === 'processing');
  const confirmed = refunds.filter((r) => r.refundStatus === 'confirmed' || r.refundStatus === 'skipped');
  const confirmedTotal = confirmed.reduce((s, r) => s + r.total, 0);

  /** Fila de trabalho: elegíveis + falhas (pode tentar de novo). */
  const todo = useMemo(() => {
    const failIds = new Set(failed.map((f) => f.orderId));
    const fromEligible = eligible.filter((e) => !failIds.has(e.orderId));
    return [...failed, ...fromEligible];
  }, [eligible, failed]);

  const list = useMemo(() => {
    const base =
      tab === 'todo' ? todo : tab === 'done' ? [...processing, ...confirmed] : [...todo, ...processing, ...confirmed];
    const s = q.trim().toLowerCase();
    if (!s) return base;
    return base.filter((r) =>
      [r.orderId, r.shopName, r.customerName, r.paymentId, r.customerPhone].some((v) =>
        String(v || '')
          .toLowerCase()
          .includes(s)
      )
    );
  }, [tab, todo, processing, confirmed, q]);

  const activeId = openId ?? (tab === 'todo' ? todo[0]?.orderId : null) ?? null;

  function resetPanel() {
    setStep('detail');
    setReason('');
    setReceipt('');
    setChecked(false);
    setCheckedOut(false);
  }

  function canConfirm(row: Row) {
    if (!checked) return false;
    if (row.policyKind === 'out' && !checkedOut) return false;
    return true;
  }

  async function loadMpLookup(paymentId: string) {
    setMpLookup(null);
    setMpLookupErr('');
    if (!paymentId) {
      setMpLookupErr('Pedido sem ID de pagamento.');
      return;
    }
    setMpLookupLoading(true);
    try {
      const token = await getPlatformToken();
      if (!token) {
        setMpLookupErr('Sem sessão cloud.');
        return;
      }
      const res: any = await platformAdminRefundPaymentLookup(token, paymentId);
      if (!res?.ok) {
        setMpLookupErr(res?.message || 'Não deu para ler o pagamento no MP.');
        return;
      }
      setMpLookup(res.lookup as MpLookup);
    } finally {
      setMpLookupLoading(false);
    }
  }

  function openCard(id: string) {
    setOpenId(id);
    resetPanel();
    setRowMsg(null);
    setErr('');
    const row = [...eligible, ...refunds].find((r) => r.orderId === id);
    if (row?.paymentId) void loadMpLookup(row.paymentId);
  }

  async function copyText(label: string, value: string) {
    try {
      await Clipboard.setStringAsync(value);
      setMsg(`${label} copiado.`);
    } catch {
      setMsg(value);
    }
  }

  async function doAutoRefund(row: Row) {
    if (busyId || !canConfirm(row)) return;
    setBusyId(row.orderId);
    setErr('');
    setMsg('');
    setRowMsg(null);
    try {
      const res = await requestPaymentRefund({
        paymentId: row.paymentId,
        orderId: row.orderId,
        reason: reason.trim() || 'Estorno solicitado pelo HQ',
      });
      if (!res.ok) {
        const text = `${res.message || 'O estorno automático falhou.'}${res.code ? ` (${res.code})` : ''}`;
        setRowMsg({ id: row.orderId, ok: false, text });
        setErr(text);
        setStep('manual');
        return;
      }
      const okText = `Estorno de ${formatPrice(row.total)}: ${
        res.refundStatus === 'confirmed' ? 'confirmado no MP' : 'enviado, em processamento'
      }.`;
      setRowMsg({ id: row.orderId, ok: true, text: okText });
      setMsg(`Pedido ${short(row.orderId)}: ${okText}`);
      resetPanel();
      setOpenId(null);
      await load();
    } finally {
      setBusyId(null);
    }
  }

  async function doManualMark(row: Row) {
    if (busyId || !canConfirm(row)) return;
    setBusyId(row.orderId);
    setErr('');
    setMsg('');
    setRowMsg(null);
    try {
      const token = await getPlatformToken();
      if (!token) {
        setErr('Sem sessão cloud.');
        return;
      }
      const res: any = await platformAdminRefundMarkManual(token, row.orderId, {
        receipt: receipt.trim() || undefined,
        note: reason.trim() || 'Estorno feito no app do Mercado Pago',
      });
      if (!res?.ok) {
        const text = `${res?.message || 'Falha ao marcar.'}${res?.code ? ` (${res.code})` : ''}`;
        setRowMsg({ id: row.orderId, ok: false, text });
        setErr(text);
        return;
      }
      const okText = `Marcado como estornado (${formatPrice(row.total)}). Não estorne de novo.`;
      setRowMsg({ id: row.orderId, ok: true, text: okText });
      setMsg(`Pedido ${short(row.orderId)}: ${okText}`);
      resetPanel();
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
        title="Estornos"
        lead="Regra do app: o cliente só cancela enquanto a loja NÃO aceitou. No HQ você vê todos os pagos — com selo Dentro/Fora da regra. Fora da regra pede confirmação extra."
      />
      <ErrBox message={err} />
      {msg ? (
        <View style={hqStyles.okBox}>
          <Text style={hqStyles.okText}>{msg}</Text>
        </View>
      ) : null}

      <View style={[hqStyles.row, { marginBottom: 12 }]}>
        <View style={[hqStyles.card, { flex: 1, minWidth: 140 }]}>
          <Text style={hqStyles.kpiValue}>{todo.length}</Text>
          <Text style={hqStyles.kpiLabel}>A estornar</Text>
        </View>
        <View style={[hqStyles.card, { flex: 1, minWidth: 140 }]}>
          <Text style={hqStyles.kpiValue}>{processing.length}</Text>
          <Text style={hqStyles.kpiLabel}>Processando</Text>
        </View>
        <View style={[hqStyles.card, { flex: 1, minWidth: 140 }]}>
          <Text style={hqStyles.kpiValue}>{confirmed.length}</Text>
          <Text style={hqStyles.kpiLabel}>Feitos · {formatPrice(confirmedTotal)}</Text>
        </View>
      </View>

      <View style={[hqStyles.row, { marginBottom: 12 }]}>
        {([
          ['todo', `A fazer (${todo.length})`],
          ['done', 'Já feitos'],
          ['all', 'Todos'],
        ] as const).map(([k, label]) => (
          <TouchableOpacity
            key={k}
            style={[hqStyles.btnGhost, tab === k && { borderColor: hq.green }]}
            onPress={() => {
              setTab(k);
              resetPanel();
              setOpenId(null);
            }}
          >
            <Text style={hqStyles.btnGhostText}>{label}</Text>
          </TouchableOpacity>
        ))}
      </View>

      <TextInput
        style={[hqStyles.input, { marginBottom: 12 }]}
        value={q}
        onChangeText={setQ}
        placeholder="Buscar pedido, loja, cliente, telefone ou ID do Pix"
        placeholderTextColor={hq.muted}
        autoCapitalize="none"
      />

      {tab === 'todo' && !loading && todo.length === 0 ? (
        <View style={[hqStyles.okBox, { marginBottom: 12 }]}>
          <Text style={hqStyles.okText}>
            Nada pendente. Pedidos pagos nos últimos 30 dias: {counts.paidOrders}. Já estornados:{' '}
            {counts.refunded}. Quando alguém cancelar um pedido pago (ou você precisar devolver), o card
            aparece aqui.
          </Text>
        </View>
      ) : null}

      {list.length === 0 && !(tab === 'todo' && !loading) ? (
        <Text style={hqStyles.empty}>Nenhum pedido neste filtro.</Text>
      ) : (
        list.map((row) => {
          const isOpen = row.orderId === activeId;
          const isDone = ['confirmed', 'skipped'].includes(row.refundStatus);
          const isFail = row.refundStatus === 'failed';
          const isProc = row.refundStatus === 'processing';
          const canAct = !isDone && !isProc;
          const tone = isDone ? 'green' : isFail ? 'red' : isProc ? 'amber' : 'amber';
          const label = isDone
            ? 'ESTORNADO'
            : isFail
              ? 'FALHOU'
              : isProc
                ? 'PROCESSANDO'
                : isOpen
                  ? 'ABERTO'
                  : 'NA FILA';

          return (
            <View
              key={row.orderId}
              style={[
                hqStyles.card,
                isOpen && canAct && { borderColor: hq.green, borderWidth: 2 },
                isDone && { opacity: 0.88 },
              ]}
            >
              <TouchableOpacity
                onPress={() => (isOpen ? setOpenId(null) : openCard(row.orderId))}
                activeOpacity={0.85}
              >
                <View style={[hqStyles.row, { justifyContent: 'space-between', marginBottom: 6 }]}>
                  <Text style={hqStyles.h2}>
                    #{short(row.orderId)} · {row.shopName}
                  </Text>
                  <StatusPill label={label} tone={tone as any} />
                </View>
                <View style={[hqStyles.row, { marginBottom: 6 }]}>
                  <StatusPill
                    label={row.policyKind === 'out' ? 'Fora da regra' : 'Dentro da regra'}
                    tone={row.policyKind === 'out' ? 'red' : 'green'}
                  />
                </View>
                <Text style={[hqStyles.kpiValue, { marginBottom: 2 }]}>{formatPrice(row.total)}</Text>
                <Text style={hqStyles.lead}>
                  {row.customerName || 'Cliente'} ·{' '}
                  {row.payKind === 'card' ? 'Cartão' : row.payKind === 'pix' ? 'Pix' : row.paymentMethod || 'Pagamento'}{' '}
                  · {statusLabel(row.status)} · {fmt(row.createdAt)}
                  {row.itemCount ? ` · ${row.itemCount} item(ns)` : ''}
                </Text>
                {row.policyDetail ? (
                  <Text style={[hqStyles.lead, { marginTop: 4 }]}>{row.policyDetail}</Text>
                ) : null}
                {!isOpen ? (
                  <Text style={[hqStyles.lead, { marginTop: 6, fontWeight: '700', color: hq.green }]}>
                    Toque para abrir detalhes →
                  </Text>
                ) : null}
              </TouchableOpacity>

              {isOpen ? (
                <View style={{ marginTop: 12, gap: 8 }}>
                  <View style={hqStyles.cardQuiet}>
                    <Text style={[hqStyles.lead, { fontWeight: '800', color: hq.text, marginBottom: 6 }]}>
                      Pedido
                    </Text>
                    <Text style={hqStyles.lead}>ID completo: {row.orderId}</Text>
                    <Text style={hqStyles.lead}>Loja: {row.shopName}</Text>
                    <Text style={hqStyles.lead}>
                      Cliente: {row.customerName || '—'}
                      {row.customerPhone ? ` · ${row.customerPhone}` : ''}
                    </Text>
                    {row.address ? <Text style={hqStyles.lead}>Endereço: {row.address}</Text> : null}
                    {row.driverName ? <Text style={hqStyles.lead}>Entregador: {row.driverName}</Text> : null}
                    {row.cancelReason ? (
                      <Text style={hqStyles.lead}>
                        Cancelado{row.cancelledBy ? ` por ${row.cancelledBy}` : ''}
                        {row.cancelledAt ? ` em ${fmt(row.cancelledAt)}` : ''}: {row.cancelReason}
                      </Text>
                    ) : null}
                  </View>

                  <View style={hqStyles.cardQuiet}>
                    <Text style={[hqStyles.lead, { fontWeight: '800', color: hq.text, marginBottom: 6 }]}>
                      Valores
                    </Text>
                    {row.subtotal != null ? (
                      <Text style={hqStyles.lead}>Subtotal: {formatPrice(row.subtotal)}</Text>
                    ) : null}
                    {row.deliveryFee != null ? (
                      <Text style={hqStyles.lead}>Frete: {formatPrice(row.deliveryFee)}</Text>
                    ) : null}
                    {row.platformFee != null ? (
                      <Text style={hqStyles.lead}>Taxa Peça Já: {formatPrice(row.platformFee)}</Text>
                    ) : null}
                    {row.discount != null && row.discount > 0 ? (
                      <Text style={hqStyles.lead}>Desconto: −{formatPrice(row.discount)}</Text>
                    ) : null}
                    <Text style={[hqStyles.lead, { fontWeight: '800', color: hq.text }]}>
                      Total pago: {formatPrice(row.total)}
                    </Text>
                    {row.establishmentAmount != null ? (
                      <Text style={hqStyles.lead}>Parte loja: {formatPrice(row.establishmentAmount)}</Text>
                    ) : null}
                    {row.driverAmount != null ? (
                      <Text style={hqStyles.lead}>Parte entregador: {formatPrice(row.driverAmount)}</Text>
                    ) : null}
                  </View>

                  {(row.items || []).length > 0 ? (
                    <View style={hqStyles.cardQuiet}>
                      <Text style={[hqStyles.lead, { fontWeight: '800', color: hq.text, marginBottom: 6 }]}>
                        Itens
                      </Text>
                      {(row.items || []).map((it, i) => (
                        <Text key={`${row.orderId}-it-${i}`} style={hqStyles.lead}>
                          {it.qty}× {it.name}
                          {it.price ? ` · ${formatPrice(it.price)}` : ''}
                        </Text>
                      ))}
                    </View>
                  ) : null}

                  <View style={hqStyles.cardQuiet}>
                    <Text style={[hqStyles.lead, { fontWeight: '800', color: hq.text, marginBottom: 6 }]}>
                      Pagamento do cliente
                    </Text>
                    <Text style={hqStyles.lead}>
                      Tipo:{' '}
                      {(mpLookup?.kind || row.payKind) === 'card'
                        ? 'Cartão'
                        : (mpLookup?.kind || row.payKind) === 'pix'
                          ? 'Pix'
                          : row.paymentMethod || row.paymentProvider || '—'}
                    </Text>
                    <Text style={hqStyles.lead}>ID no Mercado Pago: {row.paymentId || '—'}</Text>
                    {row.customerEmail ? (
                      <Text style={hqStyles.lead}>E-mail da conta: {row.customerEmail}</Text>
                    ) : null}
                    {row.customerPhone ? (
                      <Text style={hqStyles.lead}>Telefone: {row.customerPhone}</Text>
                    ) : null}

                    {mpLookupLoading ? (
                      <Text style={[hqStyles.lead, { marginTop: 6 }]}>Consultando Mercado Pago…</Text>
                    ) : null}
                    {mpLookupErr ? (
                      <Text style={[hqStyles.errText, { marginTop: 6 }]}>{mpLookupErr}</Text>
                    ) : null}
                    {mpLookup ? (
                      <View style={{ marginTop: 8, gap: 4 }}>
                        <Text style={[hqStyles.lead, { fontWeight: '700', color: hq.text }]}>
                          Dados no MP
                        </Text>
                        <Text style={hqStyles.lead}>Status MP: {mpLookup.status || '—'}</Text>
                        {mpLookup.amount != null ? (
                          <Text style={hqStyles.lead}>Valor MP: {formatPrice(mpLookup.amount)}</Text>
                        ) : null}
                        {mpLookup.payerEmail ? (
                          <Text style={hqStyles.lead}>Pagador MP: {mpLookup.payerEmail}</Text>
                        ) : null}
                        {mpLookup.payerName ? (
                          <Text style={hqStyles.lead}>Nome no MP: {mpLookup.payerName}</Text>
                        ) : null}
                        {mpLookup.kind === 'card' ? (
                          <Text style={[hqStyles.lead, { fontWeight: '800', color: hq.text }]}>
                            Cartão {mpLookup.cardBrand || ''} •••• {mpLookup.cardLastFour || '????'}
                            {mpLookup.installments ? ` · ${mpLookup.installments}x` : ''}
                          </Text>
                        ) : null}
                        {mpLookup.refundedAmount != null && mpLookup.refundedAmount > 0 ? (
                          <Text style={[hqStyles.lead, { color: hq.amber, fontWeight: '700' }]}>
                            Já há estorno parcial/total no MP: {formatPrice(mpLookup.refundedAmount)}
                          </Text>
                        ) : null}
                        <View style={[hqStyles.okBox, { marginTop: 6 }]}>
                          <Text style={hqStyles.okText}>{mpLookup.howToRefund}</Text>
                        </View>
                      </View>
                    ) : !mpLookupLoading ? (
                      <View style={[hqStyles.okBox, { marginTop: 8 }]}>
                        <Text style={hqStyles.okText}>
                          {(row.payKind || '').includes('card') || String(row.paymentMethod).toLowerCase().includes('card')
                            ? 'Cartão: o estorno devolve no MESMO cartão (automático ou pelo app do MP). Não mande Pix.'
                            : 'Pix: o QR do pedido era só para COBRAR. Para devolver, estorne o pagamento no MP pelo ID acima — o valor volta na conta Pix que pagou. Se precisar mandar Pix avulso, use telefone/e-mail do cliente (pode ser a chave).'}
                        </Text>
                      </View>
                    ) : null}

                    {row.refundAt ? (
                      <Text style={[hqStyles.lead, { marginTop: 8 }]}>
                        Estorno no app em {fmt(row.refundAt)}
                        {row.refundId ? ` · ${row.refundId}` : ''}
                        {row.refundMessage ? ` · ${row.refundMessage}` : ''}
                      </Text>
                    ) : null}

                    <View style={[hqStyles.row, { marginTop: 8, gap: 8 }]}>
                      <TouchableOpacity
                        style={hqStyles.btnGhost}
                        onPress={() => void copyText('ID do pagamento', row.paymentId)}
                        disabled={!row.paymentId}
                      >
                        <Text style={hqStyles.btnGhostText}>Copiar ID MP</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={hqStyles.btnGhost}
                        onPress={() => void copyText('Valor', row.total.toFixed(2))}
                      >
                        <Text style={hqStyles.btnGhostText}>Copiar valor</Text>
                      </TouchableOpacity>
                      {row.customerPhone ? (
                        <TouchableOpacity
                          style={hqStyles.btnGhost}
                          onPress={() => void copyText('Telefone (possível chave Pix)', row.customerPhone!)}
                        >
                          <Text style={hqStyles.btnGhostText}>Copiar telefone</Text>
                        </TouchableOpacity>
                      ) : null}
                      {row.customerEmail ? (
                        <TouchableOpacity
                          style={hqStyles.btnGhost}
                          onPress={() => void copyText('E-mail (possível chave Pix)', row.customerEmail!)}
                        >
                          <Text style={hqStyles.btnGhostText}>Copiar e-mail</Text>
                        </TouchableOpacity>
                      ) : null}
                      <TouchableOpacity
                        style={hqStyles.btnGhost}
                        onPress={() => void loadMpLookup(row.paymentId)}
                        disabled={!row.paymentId || mpLookupLoading}
                      >
                        <Text style={hqStyles.btnGhostText}>
                          {mpLookupLoading ? 'Consultando…' : 'Atualizar dados do MP'}
                        </Text>
                      </TouchableOpacity>
                    </View>
                  </View>

                  {rowMsg && rowMsg.id === row.orderId ? (
                    <View style={rowMsg.ok ? hqStyles.okBox : hqStyles.errBox}>
                      <Text style={rowMsg.ok ? hqStyles.okText : hqStyles.errText}>{rowMsg.text}</Text>
                    </View>
                  ) : null}

                  {isDone ? (
                    <View style={hqStyles.okBox}>
                      <Text style={hqStyles.okText}>
                        JÁ ESTORNADO. Não devolva de novo no Mercado Pago.
                      </Text>
                    </View>
                  ) : null}

                  {isProc ? (
                    <View style={[hqStyles.okBox, { borderColor: 'rgba(217,119,6,0.35)' }]}>
                      <Text style={[hqStyles.okText, { color: hq.amber }]}>
                        Estorno em processamento no MP. Aguarde ou confira no extrato.
                      </Text>
                    </View>
                  ) : null}

                  {canAct ? (
                    <View style={{ gap: 8, marginTop: 4 }}>
                      <Text style={[hqStyles.lead, { fontWeight: '800', color: hq.text }]}>
                        O que fazer
                      </Text>
                      <View style={hqStyles.row}>
                        <TouchableOpacity
                          style={[hqStyles.btnGhost, step === 'auto' && { borderColor: hq.green }]}
                          onPress={() => {
                            setStep('auto');
                            setChecked(false);
                            setCheckedOut(false);
                            setReceipt('');
                          }}
                        >
                          <Text style={hqStyles.btnGhostText}>1. Estorno automático</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[hqStyles.btnGhost, step === 'manual' && { borderColor: hq.green }]}
                          onPress={() => {
                            setStep('manual');
                            setChecked(false);
                            setCheckedOut(false);
                          }}
                        >
                          <Text style={hqStyles.btnGhostText}>2. Já estornei no MP</Text>
                        </TouchableOpacity>
                      </View>

                      {step === 'detail' ? (
                        <Text style={hqStyles.lead}>
                          Escolha: tentar estorno automático (o sistema fala com o MP) ou marcar depois de
                          devolver no app do Mercado Pago.
                        </Text>
                      ) : null}

                      {step === 'auto' ? (
                        <View style={[hqStyles.cardQuiet, { padding: 12, gap: 8 }]}>
                          <Text style={[hqStyles.lead, { fontWeight: '800', color: hq.text }]}>
                            Estornar {formatPrice(row.total)} automaticamente?
                          </Text>
                          <Text style={hqStyles.lead}>
                            O valor volta ao cliente. Créditos da loja e do entregador deste pedido são
                            desfeitos na carteira.
                          </Text>
                          <TextInput
                            style={hqStyles.input}
                            value={reason}
                            onChangeText={setReason}
                            placeholder="Motivo (ex.: loja sem estoque)"
                            placeholderTextColor={hq.muted}
                          />
                          <TouchableOpacity
                            onPress={() => setChecked((c) => !c)}
                            style={{ flexDirection: 'row', gap: 8 }}
                          >
                            <Text style={{ color: hq.text, fontSize: 18 }}>{checked ? '☑' : '☐'}</Text>
                            <Text style={[hqStyles.lead, { flex: 1 }]}>
                              Confirmei que este é o pedido certo e que ainda não foi estornado.
                            </Text>
                          </TouchableOpacity>
                          {row.policyKind === 'out' ? (
                            <TouchableOpacity
                              onPress={() => setCheckedOut((c) => !c)}
                              style={{ flexDirection: 'row', gap: 8 }}
                            >
                              <Text style={{ color: hq.text, fontSize: 18 }}>{checkedOut ? '☑' : '☐'}</Text>
                              <Text style={[hqStyles.lead, { flex: 1 }]}>
                                Estou estornando FORA DA REGRA (loja já aceitou). Assumo a decisão de suporte.
                              </Text>
                            </TouchableOpacity>
                          ) : null}
                          {!canConfirm(row) ? (
                            <Text style={[hqStyles.lead, { color: hq.amber, fontWeight: '700' }]}>
                              ↑ Marque {row.policyKind === 'out' ? 'as duas caixas' : 'a caixa'} para liberar.
                            </Text>
                          ) : null}
                          <View style={hqStyles.row}>
                            <TouchableOpacity
                              style={[
                                hqStyles.btn,
                                { opacity: canConfirm(row) && busyId !== row.orderId ? 1 : 0.4 },
                              ]}
                              disabled={!canConfirm(row) || busyId === row.orderId}
                              onPress={() => void doAutoRefund(row)}
                            >
                              <Text style={hqStyles.btnText}>
                                {busyId === row.orderId ? 'Estornando…' : 'Confirmar estorno automático'}
                              </Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                              style={hqStyles.btnGhost}
                              onPress={() => {
                                setStep('detail');
                                setChecked(false);
                              }}
                            >
                              <Text style={hqStyles.btnGhostText}>Voltar</Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                      ) : null}

                      {step === 'manual' ? (
                        <View style={[hqStyles.cardQuiet, { padding: 12, gap: 8 }]}>
                          <Text style={[hqStyles.lead, { fontWeight: '800', color: hq.text }]}>
                            Marcar como já estornado no MP
                          </Text>
                          <Text style={hqStyles.lead}>
                            1. Abra o app do Mercado Pago → Atividade / Pix recebidos.
                          </Text>
                          <Text style={hqStyles.lead}>
                            2. Encontre o pagamento {row.paymentId || '(copie o ID acima)'} de{' '}
                            {formatPrice(row.total)}.
                          </Text>
                          <Text style={hqStyles.lead}>3. Faça o estorno lá. 4. Volte e marque aqui.</Text>
                          <TextInput
                            style={hqStyles.input}
                            value={reason}
                            onChangeText={setReason}
                            placeholder="Motivo (opcional)"
                            placeholderTextColor={hq.muted}
                          />
                          <TextInput
                            style={hqStyles.input}
                            value={receipt}
                            onChangeText={setReceipt}
                            placeholder="ID/comprovante do estorno no MP (recomendado)"
                            placeholderTextColor={hq.muted}
                            autoCapitalize="none"
                          />
                          <TouchableOpacity
                            onPress={() => setChecked((c) => !c)}
                            style={{ flexDirection: 'row', gap: 8 }}
                          >
                            <Text style={{ color: hq.text, fontSize: 18 }}>{checked ? '☑' : '☐'}</Text>
                            <Text style={[hqStyles.lead, { flex: 1 }]}>
                              Já devolvi {formatPrice(row.total)} UMA vez no Mercado Pago. Não vou pagar de
                              novo.
                            </Text>
                          </TouchableOpacity>
                          {row.policyKind === 'out' ? (
                            <TouchableOpacity
                              onPress={() => setCheckedOut((c) => !c)}
                              style={{ flexDirection: 'row', gap: 8 }}
                            >
                              <Text style={{ color: hq.text, fontSize: 18 }}>{checkedOut ? '☑' : '☐'}</Text>
                              <Text style={[hqStyles.lead, { flex: 1 }]}>
                                Estou marcando FORA DA REGRA (loja já aceitou). Assumo a decisão de suporte.
                              </Text>
                            </TouchableOpacity>
                          ) : null}
                          {!canConfirm(row) ? (
                            <Text style={[hqStyles.lead, { color: hq.amber, fontWeight: '700' }]}>
                              ↑ Marque {row.policyKind === 'out' ? 'as duas caixas' : 'a caixa'} para liberar.
                            </Text>
                          ) : null}
                          <View style={hqStyles.row}>
                            <TouchableOpacity
                              style={[
                                hqStyles.btn,
                                { opacity: canConfirm(row) && busyId !== row.orderId ? 1 : 0.4 },
                              ]}
                              disabled={!canConfirm(row) || busyId === row.orderId}
                              onPress={() => void doManualMark(row)}
                            >
                              <Text style={hqStyles.btnText}>
                                {busyId === row.orderId ? 'Salvando…' : 'Confirmar: já estornei'}
                              </Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                              style={hqStyles.btnGhost}
                              onPress={() => {
                                setStep('detail');
                                setChecked(false);
                              }}
                            >
                              <Text style={hqStyles.btnGhostText}>Voltar</Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                      ) : null}
                    </View>
                  ) : null}
                </View>
              ) : null}
            </View>
          );
        })
      )}

      <Text style={[hqStyles.lead, { marginTop: 16 }]}>
        Regra: cada pedido pago só pode ser estornado uma vez. Se o automático falhar, use o caminho manual
        (estorna no app do MP e marca aqui). Isso não depende do Payouts — é a função normal de estorno do
        Mercado Pago.
      </Text>
    </ScrollView>
  );
}
