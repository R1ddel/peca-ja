/**
 * Contagem de usos de cupom por cliente (AsyncStorage).
 * A cota por pessoa vem de `MerchantPromo.maxPerCustomer`.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

const KEY = '@pecaja_coupon_uses_v1';

/** userId → (useKey → quantidade de usos) */
type CountStore = Record<string, Record<string, number>>;

async function readRaw(): Promise<unknown> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (!raw) return {};
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

/** Aceita formato antigo (string[]) e o novo (contagens). */
function normalizeUserMap(value: unknown): Record<string, number> {
  if (!value || typeof value !== 'object') return {};
  if (Array.isArray(value)) {
    const out: Record<string, number> = {};
    for (const k of value) {
      if (typeof k !== 'string' || !k) continue;
      out[k] = (out[k] ?? 0) + 1;
    }
    return out;
  }
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    const n = typeof v === 'number' ? v : Number(v);
    if (!k || !Number.isFinite(n) || n <= 0) continue;
    out[k] = Math.floor(n);
  }
  return out;
}

async function readStore(): Promise<CountStore> {
  const parsed = await readRaw();
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  const out: CountStore = {};
  for (const [userId, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (!userId) continue;
    out[userId] = normalizeUserMap(value);
  }
  return out;
}

export function couponUseKey(input: {
  merchantPromoId?: string | null;
  code?: string | null;
}): string {
  const id = (input.merchantPromoId || '').trim();
  if (id) return `promo:${id}`;
  const code = (input.code || '').trim().toUpperCase();
  return code ? `code:${code}` : '';
}

export async function getCouponUseCount(userId: string, useKey: string): Promise<number> {
  if (!userId || !useKey) return 0;
  const store = await readStore();
  return store[userId]?.[useKey] ?? 0;
}

/** Chaves que o cliente já usou pelo menos uma vez (avisos / UI legada). */
export async function loadUsedCouponKeys(userId: string): Promise<string[]> {
  if (!userId) return [];
  const store = await readStore();
  const map = store[userId] ?? {};
  return Object.keys(map).filter((k) => (map[k] ?? 0) > 0);
}

/** Contagens por chave para o cliente. */
export async function loadCouponUseCounts(
  userId: string
): Promise<Record<string, number>> {
  if (!userId) return {};
  const store = await readStore();
  return { ...(store[userId] ?? {}) };
}

/** Soma +1 no uso do cupom por este cliente. */
export async function incrementCouponUse(
  userId: string,
  useKey: string
): Promise<number> {
  if (!userId || !useKey) return 0;
  const store = await readStore();
  const map = { ...(store[userId] ?? {}) };
  const next = (map[useKey] ?? 0) + 1;
  map[useKey] = next;
  store[userId] = map;
  // Limita chaves antigas
  const keys = Object.keys(store[userId]);
  if (keys.length > 200) {
    const trimmed: Record<string, number> = {};
    for (const k of keys.slice(-200)) trimmed[k] = store[userId][k];
    store[userId] = trimmed;
  }
  await AsyncStorage.setItem(KEY, JSON.stringify(store));
  return next;
}

/** @deprecated use incrementCouponUse — mantido para chamadas antigas (soma 1). */
export async function markCouponUsed(userId: string, useKey: string): Promise<void> {
  await incrementCouponUse(userId, useKey);
}
