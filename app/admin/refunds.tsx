/**
 * Estornos — acompanha os estornos feitos e permite estornar um pedido pago (Mercado Pago),
 * com confirmação em 2 etapas e trava anti-duplicidade no servidor.
 */
import React, { useCallback, useMemo, useState } from 'react';
import { View, Text, ScrollView, RefreshControl, TouchableOpacity, TextInput } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useAdminGate } from '@/app/admin/_useAdminGate';
import { getPlatformToken } from '@/services/platformSession';
import { platformAdminRefundsList } from '@/services/platformClient';
import { requestPaymentRefund } from '@/services/paymentRefund';
import { formatPrice } from '@/data/businesses';
import { hq, hqStyles } from '@/app/admin/_ui';
import { ErrBox, LoadingBlock, PageHeader, StatusPill } from '@/app/admin/_components';

type Row = {
  orderId: string;
  shopName: string;
  customerName: string;
  total: number;
  status: string;
  paymentId: string;
  paymentProvider: string;
  createdAt: string;
  cancelReason: string;
  cancelledBy: string;
  refundStatus: string;
  refundId: string;
  refundMessage: string;
  refundAt: string;
};

function fmt(iso?: string) {
  return iso ? new Date(iso).toLocaleString('pt-BR') : '';
}
function short(id: string) {
  return id.replace(/[^a-zA-Z0-9]/g, '').slice(-6).toUpperCase();
}

export default function AdminRefundsScreen() {
  const { ok, isLoading: gateLoading, isWeb } = useAdminGate();
  const [refunds, setRefunds] = useState<Row[]>([]);
  const [eligible, setEligible] = useState<Row[]>([]);
  const [tab, setTab] = useState<'done' | 'new'>('done');
  const [q, setQ] = useState('');
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [reason, setReason] = useState('');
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
      const res: any = await platformAdminRefundsList(token);
      if (!res?.ok) {
        setErr(res?.message || 'Falha ao carregar estornos.');
        return;
      }
      setRefunds(res.refunds || []);
      setEligible(res.eligible || []);
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (ok) void load();
    }, [ok, load])
  );

  const processing = refunds.filter((r) => r.refundStatus === 'processing');
  const confirmed = refunds.filter((r) => r.refundStatus === 'confirmed');
  const failed = refunds.filter((r) => r.refundStatus === 'failed');
  const confirmedTotal = confirmed.reduce((s, r) => s + r.total, 0);

  const list = useMemo(() => {
    const base = tab === 'done' ? refunds : eligible;
    const s = q.trim().toLowerCase();
    if (!s) return base;
    return base.filter((r) =>
      [r.orderId, r.shopName, r.customerName, r.paymentId].some((v) => String(v).toLowerCase().includes(s))
    );
  }, [tab, refunds, eligible, q]);

  function resetConfirm() {
    setConfirmId(null);
    setReason('');
    setChecked(false);
  }

  async function doRefund(row: Row) {
    if (busyId) return;
    setBusyId(row.orderId);
    setErr('');
    setMsg('');
    try {
      const res = await requestPaymentRefund({
        paymentId: row.paymentId,
        orderId: row.orderId,
        reason: reason.trim() || 'Estorno solicitado pelo HQ',
      });
      if (!res.ok) {
        setErr(res.message || 'O estorno não foi feito.');
        return;
      }
      setMsg(
        `Estorno de ${formatPrice(row.total)} (pedido ${short(row.orderId)}) enviado: ${
          res.refundStatus === 'confirmed' ? 'confirmado' : 'em processamento'
        }.`
      );
      resetConfirm();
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
        lead="Acompanhe os estornos do Mercado Pago e, se precisar, estorne um pedido pago. Cada pedido só pode ser estornado uma vez."
      />
      <ErrBox message={err} />
      {msg ? (
        <View style={hqStyles.okBox}>
          <Text style={hqStyles.okText}>{msg}</Text>
        </View>
      ) : null}

      <View style={[hqStyles.row, { marginBottom: 12 }]}>
        <View style={[hqStyles.card, { flex: 1, minWidth: 150 }]}>
          <Text style={hqStyles.kpiValue}>{processing.length}</Text>
          <Text style={hqStyles.kpiLabel}>Em processamento</Text>
        </View>
        <View style={[hqStyles.card, { flex: 1, minWidth: 150 }]}>
          <Text style={hqStyles.kpiValue}>{confirmed.length}</Text>
          <Text style={hqStyles.kpiLabel}>Confirmados · {formatPrice(confirmedTotal)}</Text>
        </View>
        <View style={[hqStyles.card, { flex: 1, minWidth: 150 }]}>
          <Text style={hqStyles.kpiValue}>{failed.length}</Text>
          <Text style={hqStyles.kpiLabel}>Recusados pelo MP</Text>
        </View>
      </View>

      <View style={[hqStyles.row, { marginBottom: 12 }]}>
        {([
          ['done', 'Estornos feitos'],
          ['new', 'Estornar um pedido'],
        ] as const).map(([k, label]) => (
          <TouchableOpacity
            key={k}
            style={[hqStyles.btnGhost, tab === k && { borderColor: hq.green }]}
            onPress={() => {
              resetConfirm();
              setTab(k);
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
        placeholder="Buscar por pedido, loja, cliente ou ID do pagamento"
        placeholderTextColor={hq.muted}
        autoCapitalize="none"
      />

      {tab === 'new' ? (
        <Text style={[hqStyles.lead, { marginBottom: 10 }]}>
          Pedidos pagos nos últimos 14 dias ainda sem estorno. O estorno devolve o Pix ao cliente no Mercado Pago e
          desfaz os créditos da loja e do entregador na carteira.
        </Text>
      ) : null}

      {list.length === 0 ? (
        <Text style={hqStyles.empty}>
          {tab === 'done' ? 'Nenhum estorno feito ainda.' : 'Nenhum pedido pago elegível encontrado.'}
        </Text>
      ) : (
        list.map((row) => {
          const isConfirming = confirmId === row.orderId;
          const tone =
            row.refundStatus === 'confirmed'
              ? 'green'
              : row.refundStatus === 'processing'
                ? 'amber'
                : row.refundStatus === 'failed'
                  ? 'red'
                  : 'muted';
          const label =
            row.refundStatus === 'confirmed'
              ? 'Estornado'
              : row.refundStatus === 'processing'
                ? 'Processando'
                : row.refundStatus === 'failed'
                  ? 'Recusado'
                  : 'Pago';
          return (
            <View key={row.orderId} style={hqStyles.card}>
              <View style={[hqStyles.row, { justifyContent: 'space-between', marginBottom: 8 }]}>
                <Text style={hqStyles.h2}>
                  Pedido {short(row.orderId)} · {row.shopName}
                </Text>
                <StatusPill label={label} tone={tone as any} />
              </View>
              <Text style={[hqStyles.kpiValue, { marginBottom: 4 }]}>{formatPrice(row.total)}</Text>
              <Text style={hqStyles.lead}>Cliente: {row.customerName || '—'}</Text>
              <Text style={hqStyles.lead}>Pedido em {fmt(row.createdAt)} · status {row.status}</Text>
              <Text style={hqStyles.lead}>Pagamento: {row.paymentId || '—'}</Text>
              {row.cancelReason ? (
                <Text style={hqStyles.lead}>
                  Cancelado{row.cancelledBy ? ` por ${row.cancelledBy}` : ''}: {row.cancelReason}
                </Text>
              ) : null}
              {row.refundAt ? (
                <Text style={hqStyles.lead}>
                  Estorno em {fmt(row.refundAt)}
                  {row.refundId ? ` · ID ${row.refundId}` : ''}
                  {row.refundMessage ? ` · ${row.refundMessage}` : ''}
                </Text>
              ) : null}

              {tab === 'new' || row.refundStatus === 'failed' ? (
                !isConfirming ? (
                  <View style={[hqStyles.row, { marginTop: 12 }]}>
                    <TouchableOpacity
                      style={hqStyles.btn}
                      onPress={() => {
                        setConfirmId(row.orderId);
                        setReason('');
                        setChecked(false);
                      }}
                    >
                      <Text style={hqStyles.btnText}>
                        {row.refundStatus === 'failed' ? 'Tentar estornar de novo' : 'Estornar este pedido'}
                      </Text>
                    </TouchableOpacity>
                  </View>
                ) : (
                  <View style={[hqStyles.cardQuiet, { padding: 12, gap: 8, marginTop: 12 }]}>
                    <Text style={[hqStyles.lead, { fontWeight: '800', color: hq.text }]}>
                      Estornar {formatPrice(row.total)} do pedido {short(row.orderId)} para {row.customerName || 'o cliente'}?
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
                        Entendo que o valor volta ao cliente e a loja/entregador perdem o crédito deste pedido.
                      </Text>
                    </TouchableOpacity>
                    <View style={[hqStyles.row, { gap: 8 }]}>
                      <TouchableOpacity
                        style={[hqStyles.btn, { opacity: checked && busyId !== row.orderId ? 1 : 0.4 }]}
                        disabled={!checked || busyId === row.orderId}
                        onPress={() => void doRefund(row)}
                      >
                        <Text style={hqStyles.btnText}>
                          {busyId === row.orderId ? 'Estornando…' : 'Confirmar estorno'}
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity style={hqStyles.btnGhost} onPress={resetConfirm}>
                        <Text style={hqStyles.btnGhostText}>Voltar</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                )
              ) : null}
            </View>
          );
        })
      )}
    </ScrollView>
  );
}
