/**
 * Promoções / cupons / frete grátis criados pelo comerciante.
 * O custo sai do bolso da loja (desconto e frete absorvidos no split).
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

const KEY = '@pecaja_merchant_promos_v1';

export type MerchantPromoType = 'percent' | 'fixed' | 'free_delivery';

export type MerchantPromo = {
  id: string;
  businessId: string;
  applicationId: string;
  title: string;
  type: MerchantPromoType;
  /** percent: 0–100; fixed: R$; free_delivery: 0 */
  value: number;
  maxDiscount?: number;
  minSubtotal: number;
  /**
   * Código que o cliente digita.
   * Vazio/null = promoção automática no checkout da loja.
   */
  code: string | null;
  active: boolean;
  startsAt: string | null;
  endsAt: string | null;
  /** Teto global da loja (todos os clientes). null = ilimitado. */
  maxRedemptions: number | null;
  redemptionCount: number;
  /**
   * Quantas vezes cada cliente pode usar este cupom.
   * null/undefined em promos antigas = 1 (comportamento legado).
   */
  maxPerCustomer: number | null;
  createdAt: string;
  updatedAt: string;
};

export type MerchantPromoInput = {
  businessId: string;
  applicationId: string;
  title: string;
  type: MerchantPromoType;
  value: number;
  maxDiscount?: number;
  minSubtotal?: number;
  code?: string | null;
  active?: boolean;
  startsAt?: string | null;
  endsAt?: string | null;
  maxRedemptions?: number | null;
  maxPerCustomer?: number | null;
};

function normalizePromo(raw: Partial<MerchantPromo> & { id?: string }): MerchantPromo | null {
  if (!raw || typeof raw !== 'object' || !raw.id || !raw.businessId) return null;
  const maxPer =
    raw.maxPerCustomer == null
      ? 1
      : Math.max(1, Math.floor(Number(raw.maxPerCustomer) || 1));
  return {
    id: String(raw.id),
    businessId: String(raw.businessId),
    applicationId: String(raw.applicationId || ''),
    title: String(raw.title || 'Promoção'),
    type: (raw.type as MerchantPromoType) || 'fixed',
    value: Number(raw.value) || 0,
    maxDiscount: raw.maxDiscount,
    minSubtotal: Math.max(0, Number(raw.minSubtotal) || 0),
    code: raw.code ? normalizePromoCode(String(raw.code)) : null,
    active: !!raw.active,
    startsAt: raw.startsAt ?? null,
    endsAt: raw.endsAt ?? null,
    maxRedemptions:
      raw.maxRedemptions == null ? null : Math.max(0, Math.floor(Number(raw.maxRedemptions))),
    redemptionCount: Math.max(0, Math.floor(Number(raw.redemptionCount) || 0)),
    maxPerCustomer: maxPer,
    createdAt: String(raw.createdAt || new Date().toISOString()),
    updatedAt: String(raw.updatedAt || new Date().toISOString()),
  };
}

async function loadAll(): Promise<MerchantPromo[]> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((row) => normalizePromo(row as Partial<MerchantPromo>))
      .filter((p): p is MerchantPromo => !!p);
  } catch {
    return [];
  }
}

async function saveAll(list: MerchantPromo[]) {
  await AsyncStorage.setItem(KEY, JSON.stringify(list));
}

export function normalizePromoCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '');
}

export function promoTypeLabel(type: MerchantPromoType): string {
  if (type === 'free_delivery') return 'Frete grátis';
  if (type === 'percent') return 'Desconto %';
  return 'Desconto R$';
}

export function formatPromoSummary(p: MerchantPromo): string {
  if (p.type === 'free_delivery') {
    return p.minSubtotal > 0
      ? `Frete grátis a partir de R$ ${p.minSubtotal.toFixed(2).replace('.', ',')}`
      : 'Frete grátis';
  }
  if (p.type === 'percent') {
    const cap =
      p.maxDiscount != null
        ? ` (máx. R$ ${p.maxDiscount.toFixed(2).replace('.', ',')})`
        : '';
    return `${p.value}% off${cap}`;
  }
  return `R$ ${p.value.toFixed(2).replace('.', ',')} off`;
}

function isWithinWindow(p: MerchantPromo, now = Date.now()): boolean {
  if (p.startsAt) {
    const t = Date.parse(p.startsAt);
    if (Number.isFinite(t) && now < t) return false;
  }
  if (p.endsAt) {
    const t = Date.parse(p.endsAt);
    if (Number.isFinite(t) && now > t) return false;
  }
  return true;
}

/** Cota por cliente: legado sem campo = 1 uso. */
export function resolveMaxPerCustomer(p: Pick<MerchantPromo, 'maxPerCustomer'>): number {
  if (p.maxPerCustomer == null) return 1;
  return Math.max(1, Math.floor(p.maxPerCustomer));
}

export type PromoUnavailability =
  | 'inactive'
  | 'not_started'
  | 'expired'
  | 'store_limit';

/** Por que a loja não libera mais o cupom (null = ainda liberável no global). */
export function getPromoUnavailability(
  p: MerchantPromo,
  now = Date.now()
): PromoUnavailability | null {
  if (!p.active) return 'inactive';
  if (p.startsAt) {
    const t = Date.parse(p.startsAt);
    if (Number.isFinite(t) && now < t) return 'not_started';
  }
  if (p.endsAt) {
    const t = Date.parse(p.endsAt);
    if (Number.isFinite(t) && now > t) return 'expired';
  }
  if (p.maxRedemptions != null && p.redemptionCount >= p.maxRedemptions) {
    return 'store_limit';
  }
  return null;
}

export function promoUnavailabilityMessage(reason: PromoUnavailability): string {
  switch (reason) {
    case 'inactive':
      return 'A loja desativou este cupom. Ele não está mais disponível.';
    case 'not_started':
      return 'Este cupom ainda não começou. A loja ainda não o disponibilizou.';
    case 'expired':
      return 'Este cupom expirou. A loja não disponibiliza mais este código.';
    case 'store_limit':
      return 'A loja atingiu o limite de usos deste cupom. Ele não está mais disponível.';
  }
}

export function isPromoRedeemable(p: MerchantPromo, now = Date.now()): boolean {
  return getPromoUnavailability(p, now) == null;
}

/** Cupons ativos de qualquer loja — visíveis para todos os clientes. */
export async function listRedeemablePromos(): Promise<MerchantPromo[]> {
  const list = await loadAll();
  return list
    .filter((p) => isPromoRedeemable(p))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function listPromosByBusiness(businessId: string): Promise<MerchantPromo[]> {
  const list = await loadAll();
  return list
    .filter((p) => p.businessId === businessId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function listPromosByApplication(
  applicationId: string
): Promise<MerchantPromo[]> {
  const list = await loadAll();
  return list
    .filter((p) => p.applicationId === applicationId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function getPromoById(id: string): Promise<MerchantPromo | null> {
  const list = await loadAll();
  return list.find((p) => p.id === id) ?? null;
}

export async function upsertPromo(
  input: MerchantPromoInput & { id?: string }
): Promise<MerchantPromo> {
  const list = await loadAll();
  const now = new Date().toISOString();
  const code = input.code ? normalizePromoCode(input.code) : null;

  if (code) {
    const clash = list.find(
      (p) =>
        p.businessId === input.businessId &&
        p.code === code &&
        p.id !== input.id
    );
    if (clash) {
      throw new Error('Já existe um cupom com este código nesta loja.');
    }
  }

  if (input.id) {
    const idx = list.findIndex((p) => p.id === input.id);
    if (idx < 0) throw new Error('Promoção não encontrada.');
    const prev = list[idx];
    const next: MerchantPromo = {
      ...prev,
      title: input.title.trim() || prev.title,
      type: input.type,
      value: input.type === 'free_delivery' ? 0 : Math.max(0, input.value),
      maxDiscount: input.maxDiscount,
      minSubtotal: Math.max(0, input.minSubtotal ?? 0),
      code,
      active: input.active ?? prev.active,
      startsAt: input.startsAt ?? null,
      endsAt: input.endsAt ?? null,
      maxRedemptions: input.maxRedemptions ?? null,
      maxPerCustomer:
        input.maxPerCustomer === undefined
          ? (prev.maxPerCustomer ?? 1)
          : input.maxPerCustomer,
      updatedAt: now,
    };
    list[idx] = next;
    await saveAll(list);
    return next;
  }

  const created: MerchantPromo = {
    id: `mpromo_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    businessId: input.businessId,
    applicationId: input.applicationId,
    title: input.title.trim() || 'Promoção',
    type: input.type,
    value: input.type === 'free_delivery' ? 0 : Math.max(0, input.value),
    maxDiscount: input.maxDiscount,
    minSubtotal: Math.max(0, input.minSubtotal ?? 0),
    code,
    active: input.active ?? true,
    startsAt: input.startsAt ?? null,
    endsAt: input.endsAt ?? null,
    maxRedemptions: input.maxRedemptions ?? null,
    maxPerCustomer:
      input.maxPerCustomer == null ? 1 : Math.max(1, Math.floor(input.maxPerCustomer)),
    redemptionCount: 0,
    createdAt: now,
    updatedAt: now,
  };
  list.unshift(created);
  await saveAll(list);
  return created;
}

export async function setPromoActive(
  id: string,
  active: boolean
): Promise<MerchantPromo | null> {
  const list = await loadAll();
  const idx = list.findIndex((p) => p.id === id);
  if (idx < 0) return null;
  list[idx] = {
    ...list[idx],
    active,
    updatedAt: new Date().toISOString(),
  };
  await saveAll(list);
  return list[idx];
}

export async function deletePromo(id: string): Promise<boolean> {
  const list = await loadAll();
  const next = list.filter((p) => p.id !== id);
  if (next.length === list.length) return false;
  await saveAll(next);
  return true;
}

export async function recordPromoRedemption(id: string): Promise<void> {
  const list = await loadAll();
  const idx = list.findIndex((p) => p.id === id);
  if (idx < 0) return;
  list[idx] = {
    ...list[idx],
    redemptionCount: list[idx].redemptionCount + 1,
    updatedAt: new Date().toISOString(),
  };
  await saveAll(list);
}

/** Melhor promoção automática ativa da loja para o subtotal. */
export function pickAutoPromo(
  promos: MerchantPromo[],
  subtotal: number
): MerchantPromo | null {
  const eligible = promos.filter(
    (p) =>
      isPromoRedeemable(p) &&
      !p.code &&
      subtotal >= (p.minSubtotal ?? 0)
  );
  if (!eligible.length) return null;

  // Prioridade: frete grátis > maior desconto estimado
  const free = eligible.find((p) => p.type === 'free_delivery');
  if (free) return free;

  let best: MerchantPromo | null = null;
  let bestValue = -1;
  for (const p of eligible) {
    let v = 0;
    if (p.type === 'percent') {
      v = (subtotal * p.value) / 100;
      if (p.maxDiscount != null) v = Math.min(v, p.maxDiscount);
    } else if (p.type === 'fixed') {
      v = Math.min(p.value, subtotal);
    }
    if (v > bestValue) {
      bestValue = v;
      best = p;
    }
  }
  return best;
}

/**
 * Localiza o cupom da loja pelo código (mesmo se já esgotado/expirado).
 */
export function lookupMerchantCoupon(
  promos: MerchantPromo[],
  code: string,
  businessId: string
): MerchantPromo | null {
  const normalized = normalizePromoCode(code);
  const shopId = String(businessId || '').trim();
  if (!normalized || !shopId) return null;
  return (
    promos.find((p) => p.businessId === shopId && p.code === normalized) ?? null
  );
}

/**
 * Cupom da loja ainda resgatável: exige `businessId` (nunca global / outra loja).
 */
export function findMerchantCoupon(
  promos: MerchantPromo[],
  code: string,
  businessId: string
): MerchantPromo | null {
  const hit = lookupMerchantCoupon(promos, code, businessId);
  if (!hit || !isPromoRedeemable(hit)) return null;
  return hit;
}
