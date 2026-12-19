import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Order } from '@/types';
import { merchantOrderLabel } from '@/utils/merchantOrderNumber';
import { formatOrderDateTime, formatWaitLabel } from '@/utils/datetime';
import { formatPrice } from '@/data/businesses';
import { theme } from '@/constants/theme';

type Props = {
  orders: Order[];
  accent?: string;
  nowMs?: number;
  onPressOrder: (orderId: string) => void;
};

/** Pedidos novos ainda pendentes — aparecem no painel principal, no estilo dos cards de equipe. */
export function MerchantPendingOrdersBlock({
  orders,
  accent = '#0F766E',
  nowMs = Date.now(),
  onPressOrder,
}: Props) {
  return (
    <View style={[styles.block, orders.length > 0 && styles.blockAlert]}>
      <View style={styles.head}>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Pedidos pendentes</Text>
          <Text style={styles.hint}>Pedido novo aparece aqui, sem abrir a lista</Text>
        </View>
        {orders.length > 0 ? (
          <View style={styles.badge}>
            <Text style={styles.badgeText}>{orders.length}</Text>
          </View>
        ) : null}
      </View>

      {orders.length === 0 ? (
        <View style={styles.empty}>
          <Ionicons name="receipt-outline" size={24} color={theme.colors.textMuted} />
          <Text style={styles.emptyText}>Nenhum pedido pendente agora.</Text>
        </View>
      ) : (
        orders.map((order) => {
          const items = order.items
            .slice(0, 2)
            .map((line) => `${line.quantity}× ${line.item.name}`)
            .join(' · ');
          return (
            <TouchableOpacity
              key={order.id}
              style={styles.card}
              activeOpacity={0.88}
              onPress={() => onPressOrder(order.id)}
              accessibilityRole="button"
              accessibilityLabel={`Abrir pedido ${merchantOrderLabel(order)}`}
            >
              <View style={[styles.roleDot, { backgroundColor: accent }]} />
              <View style={{ flex: 1 }}>
                <Text style={styles.name}>
                  {merchantOrderLabel(order)} · Pedido recebido
                </Text>
                <Text style={styles.meta} numberOfLines={1}>
                  {items || 'Itens do pedido'} · {formatPrice(order.total)}
                </Text>
                <Text style={styles.date}>
                  {formatOrderDateTime(order.createdAt)} · {formatWaitLabel(order.createdAt, nowMs)}
                  {order.paymentConfirmed ? ' · pago' : ' · aguardando pagamento'}
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={theme.colors.textMuted} />
            </TouchableOpacity>
          );
        })
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  block: {
    marginTop: 16,
    backgroundColor: '#fff',
    borderRadius: 20,
    padding: 14,
    borderWidth: 1,
    borderColor: theme.colors.borderLight,
  },
  blockAlert: {
    borderColor: '#FDBA74',
    backgroundColor: '#FFFBEB',
  },
  head: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    marginBottom: 10,
  },
  title: { fontSize: 16, fontWeight: theme.fontWeight.extrabold, color: theme.colors.text },
  hint: { fontSize: 12, color: theme.colors.textMuted, marginTop: 2, lineHeight: 16 },
  badge: {
    minWidth: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#DC2626',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  badgeText: { color: '#fff', fontSize: 12, fontWeight: theme.fontWeight.bold },
  empty: { alignItems: 'center', gap: 6, paddingVertical: 14 },
  emptyText: { fontSize: 13, color: theme.colors.textMuted },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#fff',
    borderRadius: 14,
    padding: 12,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: '#FDBA74',
  },
  roleDot: { width: 8, height: 8, borderRadius: 4 },
  name: { fontSize: 14, fontWeight: theme.fontWeight.bold, color: theme.colors.text },
  meta: { fontSize: 12, color: theme.colors.textSecondary, marginTop: 2 },
  date: { fontSize: 11, color: theme.colors.textMuted, marginTop: 3 },
});
