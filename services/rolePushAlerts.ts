/**
 * Notificações locais por papel (Expo Go safe).
 * Dedupe por chave em AsyncStorage para não spammar.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform, Vibration } from 'react-native';
import * as Notifications from 'expo-notifications';
import { notifyOrderUpdate } from '@/services/permissions';

const SEEN_KEY = '@pecaja_role_push_seen_v1';

async function loadSeen(): Promise<Record<string, number>> {
  try {
    const raw = await AsyncStorage.getItem(SEEN_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

async function markSeen(key: string) {
  const map = await loadSeen();
  map[key] = Date.now();
  const cutoff = Date.now() - 48 * 60 * 60 * 1000;
  for (const [k, t] of Object.entries(map)) {
    if (t < cutoff) delete map[k];
  }
  await AsyncStorage.setItem(SEEN_KEY, JSON.stringify(map));
}

async function once(key: string): Promise<boolean> {
  const map = await loadSeen();
  if (map[key]) return false;
  await markSeen(key);
  return true;
}

async function ensurePerm(): Promise<boolean> {
  try {
    let perm = await Notifications.getPermissionsAsync();
    if (!perm.granted) {
      perm = await Notifications.requestPermissionsAsync();
    }
    return !!perm.granted;
  } catch {
    return false;
  }
}

function buzz(pattern: number[]) {
  try {
    Vibration.vibrate(Platform.OS === 'android' ? pattern : pattern.slice(0, 4));
  } catch {
    /* web */
  }
}

/** Entregador: pedido pronto na cozinha. */
export async function alertDriverKitchenReady(opts: {
  orderId: string;
  businessName: string;
}): Promise<void> {
  if (!(await once(`drv_ready_${opts.orderId}`))) return;
  buzz([0, 300, 100, 300]);
  if (!(await ensurePerm())) return;
  await notifyOrderUpdate({
    title: 'Pedido pronto na loja',
    body: `${opts.businessName} liberou a retirada. Vá buscar o pedido.`,
    orderId: opts.orderId,
    type: 'order',
    peer: 'driver',
  });
}

/** Entregador: pedido saiu para entrega (código de retirada OK). */
export async function alertDriverSaiuEntrega(opts: {
  orderId: string;
  businessName: string;
}): Promise<void> {
  if (!(await once(`drv_saiu_${opts.orderId}`))) return;
  buzz([0, 220, 80, 220]);
  if (!(await ensurePerm())) return;
  await notifyOrderUpdate({
    title: 'Rota até o cliente',
    body: `Retirada confirmada em ${opts.businessName}. Siga para o endereço do cliente.`,
    orderId: opts.orderId,
    type: 'order',
    peer: 'driver',
  });
}

/** Entregador: chegou na porta do cliente. */
export async function alertDriverArrivedCustomer(opts: {
  orderId: string;
}): Promise<void> {
  if (!(await once(`drv_arrive_${opts.orderId}`))) return;
  buzz([0, 350, 120, 350]);
  if (!(await ensurePerm())) return;
  await notifyOrderUpdate({
    title: 'Você chegou',
    body: 'Está na porta do cliente. Peça o código de entrega.',
    orderId: opts.orderId,
    type: 'order',
    peer: 'driver',
  });
}

/** Entregador: saiu da rota. */
export async function alertDriverOffRoute(opts: {
  orderId: string;
}): Promise<void> {
  // Cooldown curto (permite reavisar se desviar de novo depois)
  const bucket = Math.floor(Date.now() / (3 * 60_000));
  if (!(await once(`drv_off_${opts.orderId}_${bucket}`))) return;
  buzz([0, 180, 80, 180, 80, 180]);
  if (!(await ensurePerm())) return;
  await notifyOrderUpdate({
    title: 'Fora da rota',
    body: 'Detectamos desvio. Recalculando o caminho até o destino…',
    orderId: opts.orderId,
    type: 'order',
    peer: 'driver',
  });
}

/** Entregador: rota recalculada após desvio. */
export async function alertDriverRouteRecalc(opts: {
  orderId: string;
}): Promise<void> {
  const bucket = Math.floor(Date.now() / (3 * 60_000));
  if (!(await once(`drv_recalc_${opts.orderId}_${bucket}`))) return;
  if (!(await ensurePerm())) return;
  await notifyOrderUpdate({
    title: 'Rota atualizada',
    body: 'Nova rota traçada a partir da sua posição atual.',
    orderId: opts.orderId,
    type: 'order',
    peer: 'driver',
  });
}

/** Cliente: entregador saiu para entrega. */
export async function alertCustomerSaiuEntrega(opts: {
  orderId: string;
  businessName: string;
}): Promise<void> {
  if (!(await once(`cus_saiu_${opts.orderId}`))) return;
  buzz([0, 280, 100, 280]);
  if (!(await ensurePerm())) return;
  await notifyOrderUpdate({
    title: 'Saiu para entrega',
    body: `Seu pedido de ${opts.businessName} está a caminho. Prepare o código de entrega.`,
    orderId: opts.orderId,
    type: 'order',
  });
}

/** Cliente: entregador na porta. */
export async function alertCustomerDriverArrived(opts: {
  orderId: string;
  businessName: string;
}): Promise<void> {
  if (!(await once(`cus_arrive_${opts.orderId}`))) return;
  buzz([0, 400, 120, 400]);
  if (!(await ensurePerm())) return;
  await notifyOrderUpdate({
    title: 'Entregador na porta',
    body: `O motoboy de ${opts.businessName} chegou. Mostre seu código de 4 dígitos.`,
    orderId: opts.orderId,
    type: 'order',
  });
}

/** Cliente: novo cupom/promo (independente do pedido). */
export async function alertCustomerNewPromo(opts: {
  promoId: string;
  businessName: string;
  title: string;
  summary: string;
}): Promise<void> {
  if (!(await once(`promo_${opts.promoId}`))) return;
  buzz([0, 200, 80, 200]);
  if (!(await ensurePerm())) return;
  await notifyOrderUpdate({
    title: `Cupom · ${opts.businessName}`,
    body: `${opts.title}${opts.summary ? ` — ${opts.summary}` : ''}`,
    type: 'order',
  });
}
