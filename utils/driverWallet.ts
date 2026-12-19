/**
 * Carteira do entregador: crédito do frete + saque Pix (local / futuro PSP).
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Order } from '@/types';
import { driverEarningsOf } from '@/utils/driverOps';
import {
  PixKeyType,
  normalizePixKey,
  validatePixKey,
  normalizePixDocument,
  validatePixDocument,
} from '@/utils/merchantWallet';

const KEY = '@pecaja_driver_wallet_v1';

import {
  DRIVER_MAX_WITHDRAWS_PER_DAY as DRIVER_MAX_DAY,
  DRIVER_MIN_WITHDRAW as DRIVER_MIN,
} from '@/constants/withdrawRules';

export const DRIVER_MIN_WITHDRAW = DRIVER_MIN;
export const DRIVER_MAX_WITHDRAWS_PER_DAY = DRIVER_MAX_DAY;

export type DriverWalletEntryType = 'credit' | 'reversal' | 'withdrawal';
export type DriverWithdrawalStatus = 'pending' | 'paid' | 'failed';

export type DriverWalletEntry = {
  id: string;
  driverId: string;
  type: DriverWalletEntryType;
  amount: number;
  description: string;
  createdAt: string;
  orderId?: string;
  status?: DriverWithdrawalStatus;
  pixKey?: string;
  pixKeyType?: PixKeyType;
  paidAt?: string | null;
  failedAt?: string | null;
  failReason?: string | null;
};

export type DriverWallet = {
  driverId: string;
  applicationId: string;
  pixKey: string | null;
  pixKeyType: PixKeyType | null;
  pixHolderName: string | null;
  pixDocument: string | null;
  entries: DriverWalletEntry[];
  updatedAt: string;
};

function round2(n: number) {
  return Math.round(n * 100) / 100;
}

async function loadAll(): Promise<DriverWallet[]> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function saveAll(list: DriverWallet[]) {
  await AsyncStorage.setItem(KEY, JSON.stringify(list));
}

function emptyWallet(driverId: string, applicationId: string): DriverWallet {
  return {
    driverId,
    applicationId,
    pixKey: null,
    pixKeyType: null,
    pixHolderName: null,
    pixDocument: null,
    entries: [],
    updatedAt: new Date().toISOString(),
  };
}

export async function getDriverWallet(driverId: string): Promise<DriverWallet | null> {
  const all = await loadAll();
  return all.find((w) => w.driverId === driverId) ?? null;
}

export async function ensureDriverWallet(
  driverId: string,
  applicationId: string
): Promise<DriverWallet> {
  const all = await loadAll();
  const found = all.find((w) => w.driverId === driverId);
  if (found) {
    if (found.applicationId !== applicationId) {
      const next = { ...found, applicationId, updatedAt: new Date().toISOString() };
      await saveAll(all.map((w) => (w.driverId === driverId ? next : w)));
      return next;
    }
    return found;
  }
  const created = emptyWallet(driverId, applicationId);
  await saveAll([created, ...all]);
  return created;
}

/** Saque pedido pelo motoboy (fila / HQ) — distinto do repasse automático do gateway. */
function isUserRequestedWithdraw(e: DriverWalletEntry): boolean {
  if (e.type !== 'withdrawal') return false;
  if (e.id.startsWith('dwd_')) return true;
  const d = e.description || '';
  return /^Saque Pix/i.test(d);
}

/**
 * Saldo da carteira na tela: só some quando o Pix é confirmado (pago).
 * Saque do motoboy em análise NÃO reduz este valor.
 * Repasse automático pendente do gateway continua descontando (crédito + débito juntos).
 */
export function driverAvailableBalance(wallet: DriverWallet | null | undefined): number {
  if (!wallet) return 0;
  let bal = 0;
  for (const e of wallet.entries) {
    if (e.type === 'credit') bal += e.amount;
    else if (e.type === 'reversal') bal -= e.amount;
    else if (e.type === 'withdrawal' && e.status === 'paid') bal -= e.amount;
    else if (
      e.type === 'withdrawal' &&
      e.status === 'pending' &&
      !isUserRequestedWithdraw(e)
    ) {
      bal -= e.amount;
    }
  }
  return round2(Math.max(0, bal));
}

/** Total de saques do motoboy ainda em análise (reserva pra não sacar 2x). */
export function driverPendingUserWithdrawTotal(
  wallet: DriverWallet | null | undefined
): number {
  if (!wallet) return 0;
  let s = 0;
  for (const e of wallet.entries) {
    if (e.type === 'withdrawal' && e.status === 'pending' && isUserRequestedWithdraw(e)) {
      s += e.amount;
    }
  }
  return round2(s);
}

/**
 * Quanto ainda pode pedir de saque novo (saldo da tela − o que já está em análise).
 */
export function driverSpendableBalance(wallet: DriverWallet | null | undefined): number {
  return round2(
    Math.max(0, driverAvailableBalance(wallet) - driverPendingUserWithdrawTotal(wallet))
  );
}

/**
 * Valor mostrado em "Disponível": saldo da carteira (não some enquanto o Pix está em análise).
 * - Sem ledger / ledger ~0: carteira local.
 * - Ledger > 0: teto da nuvem, mas nunca abaixo do saldo local se a nuvem só zerou
 *   porque o saque em análise já debitou o ledger (o Pix ainda não caiu).
 */
export function driverWithdrawableBalance(
  wallet: DriverWallet | null | undefined,
  ledgerBalance?: number | null
): number {
  const local = driverAvailableBalance(wallet);
  const pending = driverPendingUserWithdrawTotal(wallet);
  if (ledgerBalance == null || !Number.isFinite(ledgerBalance) || ledgerBalance < 0.01) {
    return local;
  }
  // Ledger já descontou o saque em análise → nuvem ~0, mas a tela mantém o saldo.
  if (pending >= 0.01 && ledgerBalance + pending + 0.009 >= local) {
    return local;
  }
  return round2(Math.min(local, ledgerBalance));
}

export function driverTotalEarned(wallet: DriverWallet | null | undefined): number {
  if (!wallet) return 0;
  let c = 0;
  let r = 0;
  for (const e of wallet.entries) {
    if (e.type === 'credit') c += e.amount;
    if (e.type === 'reversal') r += e.amount;
  }
  return round2(Math.max(0, c - r));
}

export function driverTotalWithdrawn(wallet: DriverWallet | null | undefined): number {
  if (!wallet) return 0;
  let s = 0;
  for (const e of wallet.entries) {
    if (e.type === 'withdrawal' && e.status === 'paid') s += e.amount;
  }
  return round2(s);
}

function hasCredit(wallet: DriverWallet, orderId: string): boolean {
  const reversed = new Set(
    wallet.entries.filter((e) => e.type === 'reversal' && e.orderId).map((e) => e.orderId!)
  );
  return wallet.entries.some(
    (e) => e.type === 'credit' && e.orderId === orderId && !reversed.has(orderId)
  );
}

function hasOpenGatewayAutoWithdraw(wallet: DriverWallet, orderId: string): boolean {
  return wallet.entries.some(
    (e) =>
      e.type === 'withdrawal' &&
      e.orderId === orderId &&
      (e.status === 'pending' || e.status === 'paid') &&
      (e.id === `dgw_${orderId}` || (e.description || '').includes('Repasse automático'))
  );
}

/** Pedidos demo/liga NÃO entram na carteira real (evita saldo fantasma tipo R$ 5). */
function isDemoOrSyntheticOrderId(orderId?: string | null): boolean {
  if (!orderId) return true;
  const id = orderId.toUpperCase();
  return (
    id.startsWith('PJLEAGUE') ||
    id.startsWith('PJFAIR') ||
    id.startsWith('DEMO_') ||
    id.includes('DEMO_ROUTE') ||
    id.startsWith('DEMO')
  );
}

/** Só credita frete após código do cliente + status entregue. */
export function isDriverDeliveryCreditable(order: Order): boolean {
  if (!order.driverId || !order.driverId.startsWith('da_')) return false;
  if (order.status !== 'entregue') return false;
  if (!order.deliveryVerifiedAt) return false;
  if (isDemoOrSyntheticOrderId(order.id)) return false;
  return driverEarningsOf(order) >= 0.01;
}

/** Gateway pagou o frete: credita e debita na hora — sem saldo duplicado pra saque. */
export async function settleDriverWalletAfterGatewaySplit(
  order: Order,
  split: NonNullable<Order['gatewaySplit']>
): Promise<DriverWallet | null> {
  if (!isDriverDeliveryCreditable(order)) return null;
  const status = split.driverStatus;
  if (status !== 'paid' && status !== 'pending') return null;

  const amount = round2(
    typeof split.driverAmount === 'number' && split.driverAmount > 0
      ? split.driverAmount
      : driverEarningsOf(order)
  );
  if (amount < 0.01) return null;

  const applicationId = order.driverId.replace(/^da_/, '');
  const all = await loadAll();
  let wallet = all.find((w) => w.driverId === order.driverId);
  if (!wallet) {
    wallet = emptyWallet(order.driverId, applicationId);
    all.unshift(wallet);
  }
  if (hasOpenGatewayAutoWithdraw(wallet, order.id)) return wallet;

  const now = new Date().toISOString();
  const nextEntries = [...wallet.entries];
  if (!hasCredit(wallet, order.id)) {
    nextEntries.unshift({
      id: `dcr_${order.id}`,
      driverId: order.driverId,
      type: 'credit',
      amount,
      orderId: order.id,
      description: `Entrega ${order.businessName} · #${order.id.slice(-6).toUpperCase()}`,
      createdAt: now,
    });
  }
  nextEntries.unshift({
    id: `dgw_${order.id}`,
    driverId: order.driverId,
    type: 'withdrawal',
    amount,
    orderId: order.id,
    description: `Repasse automático Pix · frete #${order.id.slice(-6).toUpperCase()}`,
    createdAt: now,
    status: status === 'paid' ? 'paid' : 'pending',
    paidAt: status === 'paid' ? now : null,
  });

  const next: DriverWallet = {
    ...wallet,
    entries: nextEntries,
    updatedAt: now,
  };
  await saveAll(all.map((w) => (w.driverId === order.driverId ? next : w)));
  return next;
}

export async function creditDeliveryToDriverWallet(order: Order): Promise<DriverWallet | null> {
  if (!isDriverDeliveryCreditable(order)) return null;

  const auto = order.gatewaySplit?.driverStatus;
  if (auto === 'paid' || auto === 'pending') {
    return settleDriverWalletAfterGatewaySplit(order, order.gatewaySplit!);
  }

  const amount = driverEarningsOf(order);
  if (amount <= 0) return null;

  const applicationId = order.driverId.replace(/^da_/, '');
  const all = await loadAll();
  let wallet = all.find((w) => w.driverId === order.driverId);
  if (!wallet) {
    wallet = emptyWallet(order.driverId, applicationId);
    all.unshift(wallet);
  }
  if (hasCredit(wallet, order.id)) return wallet;

  const entry: DriverWalletEntry = {
    id: `dcr_${order.id}`,
    driverId: order.driverId,
    type: 'credit',
    amount,
    orderId: order.id,
    description: `Entrega ${order.businessName} · #${order.id.slice(-6).toUpperCase()}`,
    createdAt: new Date().toISOString(),
  };
  const next: DriverWallet = {
    ...wallet,
    entries: [entry, ...wallet.entries],
    updatedAt: new Date().toISOString(),
  };
  await saveAll(all.map((w) => (w.driverId === order.driverId ? next : w)));
  return next;
}

export async function saveDriverPixKey(params: {
  driverId: string;
  applicationId: string;
  pixKey: string;
  pixKeyType: PixKeyType;
  pixHolderName: string;
  pixDocument?: string;
}): Promise<DriverWallet> {
  const err = validatePixKey(params.pixKeyType, params.pixKey);
  if (err) throw new Error(err);
  const name = params.pixHolderName.trim();
  if (name.length < 2) throw new Error('Informe o nome do titular.');
  let doc = normalizePixDocument(params.pixDocument || '');
  if (!doc && (params.pixKeyType === 'cpf' || params.pixKeyType === 'cnpj')) {
    doc = normalizePixKey(params.pixKeyType, params.pixKey);
  }
  const docErr = validatePixDocument(doc);
  if (docErr) throw new Error(docErr);

  const wallet = await ensureDriverWallet(params.driverId, params.applicationId);
  const next: DriverWallet = {
    ...wallet,
    pixKey: normalizePixKey(params.pixKeyType, params.pixKey),
    pixKeyType: params.pixKeyType,
    pixHolderName: name,
    pixDocument: doc,
    updatedAt: new Date().toISOString(),
  };
  const all = await loadAll();
  await saveAll(all.map((w) => (w.driverId === params.driverId ? next : w)));
  return next;
}

function sameLocalDay(iso: string, now = new Date()): boolean {
  const d = new Date(iso);
  return (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  );
}

export function driverWithdrawalsToday(wallet: DriverWallet | null | undefined): number {
  if (!wallet) return 0;
  return wallet.entries.filter(
    (e) =>
      e.type === 'withdrawal' &&
      (e.status === 'pending' || e.status === 'paid') &&
      sameLocalDay(e.createdAt)
  ).length;
}

export async function requestDriverWithdraw(params: {
  driverId: string;
  applicationId: string;
  amount: number;
}): Promise<{ wallet: DriverWallet; entry: DriverWalletEntry }> {
  const wallet = await ensureDriverWallet(params.driverId, params.applicationId);
  if (!wallet.pixKey || !wallet.pixKeyType) {
    throw new Error('Cadastre uma chave Pix antes de sacar.');
  }
  const amount = round2(params.amount);
  if (amount < DRIVER_MIN_WITHDRAW) {
    throw new Error(`Saque mínimo de R$ ${DRIVER_MIN_WITHDRAW.toFixed(2).replace('.', ',')}.`);
  }
  if (amount > driverSpendableBalance(wallet)) {
    throw new Error(
      driverPendingUserWithdrawTotal(wallet) >= 0.01
        ? 'Já existe um saque em análise. Aguarde o Pix cair pra pedir outro.'
        : 'Saldo insuficiente.'
    );
  }
  if (driverWithdrawalsToday(wallet) >= DRIVER_MAX_WITHDRAWS_PER_DAY) {
    throw new Error('Limite de saques de hoje atingido.');
  }

  const entry: DriverWalletEntry = {
    id: `dwd_${Date.now()}`,
    driverId: params.driverId,
    type: 'withdrawal',
    amount,
    description: 'Saque Pix em análise',
    createdAt: new Date().toISOString(),
    status: 'pending',
    pixKey: wallet.pixKey,
    pixKeyType: wallet.pixKeyType,
  };
  const next: DriverWallet = {
    ...wallet,
    entries: [entry, ...wallet.entries],
    updatedAt: new Date().toISOString(),
  };
  const all = await loadAll();
  await saveAll(all.map((w) => (w.driverId === params.driverId ? next : w)));
  return { wallet: next, entry };
}

export function driverWithdrawalStatusLabel(status?: DriverWithdrawalStatus): string {
  if (status === 'paid') return 'Pago';
  if (status === 'failed') return 'Falhou';
  if (status === 'pending') return 'Em análise';
  return '';
}

/** Mantém saque local como pendente (fila / MP ainda liquidando). */
export async function markDriverWithdrawPending(
  driverId: string,
  entryId: string
): Promise<DriverWallet | null> {
  const all = await loadAll();
  const wallet = all.find((w) => w.driverId === driverId);
  if (!wallet) return null;
  const nextEntries = wallet.entries.map((e) => {
    if (e.id !== entryId || e.type !== 'withdrawal') return e;
    if (e.status === 'paid' || e.status === 'failed') return e;
    return {
      ...e,
      status: 'pending' as const,
      description: 'Saque Pix em análise',
    };
  });
  const next: DriverWallet = {
    ...wallet,
    entries: nextEntries,
    updatedAt: new Date().toISOString(),
  };
  await saveAll(all.map((w) => (w.driverId === driverId ? next : w)));
  return next;
}

/** Liquida saque (MVP: local; produção pode ligar no mesmo withdraw MP). */
export async function completeDriverWithdraw(
  driverId: string,
  entryId: string,
  outcome: 'paid' | 'failed' = 'paid',
  failReason?: string
): Promise<DriverWallet | null> {
  const all = await loadAll();
  const wallet = all.find((w) => w.driverId === driverId);
  if (!wallet) return null;
  const nextEntries = wallet.entries.map((e) => {
    if (e.id !== entryId || e.type !== 'withdrawal') return e;
    if (e.status === 'paid' || e.status === 'failed') return e;
    if (outcome === 'paid') {
      return {
        ...e,
        status: 'paid' as const,
        paidAt: new Date().toISOString(),
        description: 'Saque Pix pago',
      };
    }
    return {
      ...e,
      status: 'failed' as const,
      failedAt: new Date().toISOString(),
      failReason: failReason ?? 'Falha no Pix',
      description: 'Saque falhou · valor devolvido',
    };
  });
  const next: DriverWallet = {
    ...wallet,
    entries: nextEntries,
    updatedAt: new Date().toISOString(),
  };
  await saveAll(all.map((w) => (w.driverId === driverId ? next : w)));
  return next;
}

/**
 * Remove créditos locais que não correspondem a entrega real confirmada por código.
 * Zera o “saldo fantasma” (ex.: R$ 5 de demo / pedido sem deliveryVerifiedAt).
 */
export async function purgeInvalidDriverCredits(
  driverId: string,
  orders: Order[]
): Promise<DriverWallet | null> {
  const all = await loadAll();
  const wallet = all.find((w) => w.driverId === driverId);
  if (!wallet) return null;

  const byId = new Map(orders.map((o) => [o.id, o]));
  let changed = false;
  const entries = wallet.entries.filter((e) => {
    if (e.type !== 'credit') return true;
    if (isDemoOrSyntheticOrderId(e.orderId)) {
      changed = true;
      return false;
    }
    if (!e.orderId) {
      changed = true;
      return false;
    }
    const order = byId.get(e.orderId);
    if (!order) {
      changed = true;
      return false;
    }
    if (!isDriverDeliveryCreditable({ ...order, driverId })) {
      changed = true;
      return false;
    }
    return true;
  });

  if (!changed) return wallet;
  const next: DriverWallet = {
    ...wallet,
    entries,
    updatedAt: new Date().toISOString(),
  };
  await saveAll(all.map((w) => (w.driverId === driverId ? next : w)));
  return next;
}

/** Backfill créditos só de entregas com código do cliente confirmado. */
export async function syncDriverWalletFromOrders(
  driverId: string,
  applicationId: string,
  orders: Order[]
): Promise<DriverWallet> {
  await ensureDriverWallet(driverId, applicationId);
  await purgeInvalidDriverCredits(driverId, orders);
  for (const o of orders) {
    if (o.driverId === driverId && isDriverDeliveryCreditable(o)) {
      await creditDeliveryToDriverWallet(o);
    }
  }
  // Extrato antigo: saque pendente sem rótulo claro parecia líquido.
  const all = await loadAll();
  const wallet = all.find((w) => w.driverId === driverId);
  if (wallet) {
    let changed = false;
    const entries = wallet.entries.map((e) => {
      if (e.type !== 'withdrawal' || e.status !== 'pending') return e;
      if (e.description === 'Saque Pix em análise') return e;
      changed = true;
      return { ...e, description: 'Saque Pix em análise' };
    });
    if (changed) {
      const next = { ...wallet, entries, updatedAt: new Date().toISOString() };
      await saveAll(all.map((w) => (w.driverId === driverId ? next : w)));
      return next;
    }
  }
  return (await getDriverWallet(driverId))!;
}
