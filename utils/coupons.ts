/**
 * Cupons do pedido: só os que a loja publicou (escopo = businessId).
 * Desconto de %/R$ sai do bolso da loja; frete grátis da loja também.
 * Taxa Peça Já e frete do entregador não são reduzidos pelo cupom do merchant.
 */
import {
  getPromoUnavailability,
  lookupMerchantCoupon,
  MerchantPromo,
  normalizePromoCode as normalizeMerchantCode,
  promoUnavailabilityMessage,
  resolveMaxPerCustomer,
} from '@/utils/merchantPromos';

export type CouponType = 'percent' | 'fixed' | 'free_delivery';

export type CouponDef = {
  code: string;
  type: CouponType;
  /** percent: 0–100; fixed: R$; free_delivery: ignorado */
  value: number;
  maxDiscount?: number;
  label: string;
  minSubtotal?: number;
  /** Quem banca o benefício. Fica só no cálculo, sem texto para o cliente. */
  fundedBy?: 'platform' | 'merchant';
  merchantPromoId?: string;
  /** Loja dona do cupom — obrigatório no apply. */
  businessId?: string;
  /** Cota por cliente definida pela loja. */
  maxPerCustomer?: number;
};

export type CouponResult =
  | {
      ok: true;
      coupon: CouponDef;
      discount: number;
      deliveryFee: number;
      freeDelivery: boolean;
      /** Frete que a loja cobre (cliente paga 0; entregador ainda recebe). */
      merchantAbsorbsDelivery: number;
    }
  | {
      ok: false;
      error: string;
    };

export function normalizeCouponCode(raw: string): string {
  return normalizeMerchantCode(raw);
}

function promoToCoupon(p: MerchantPromo): CouponDef {
  return {
    code: p.code || `AUTO_${p.id}`,
    type: p.type,
    value: p.value,
    maxDiscount: p.maxDiscount,
    label: p.title,
    minSubtotal: p.minSubtotal,
    fundedBy: 'merchant',
    merchantPromoId: p.id,
    businessId: p.businessId,
    maxPerCustomer: resolveMaxPerCustomer(p),
  };
}

function evaluateCoupon(
  coupon: CouponDef,
  input: { subtotal: number; deliveryFee: number; clubDiscount?: number }
): CouponResult {
  const min = coupon.minSubtotal ?? 0;
  if (input.subtotal < min) {
    return {
      ok: false,
      error: `Este cupom vale a partir de R$ ${min.toFixed(2).replace('.', ',')}.`,
    };
  }

  let discount = 0;
  let deliveryFee = input.deliveryFee;
  let freeDelivery = false;
  let merchantAbsorbsDelivery = 0;

  if (coupon.type === 'percent') {
    // Ex.: 10% de R$ 50 = R$ 5 — só do subtotal da loja.
    discount = Math.round(input.subtotal * (coupon.value / 100) * 100) / 100;
    if (coupon.maxDiscount != null) {
      discount = Math.min(discount, coupon.maxDiscount);
    }
  } else if (coupon.type === 'fixed') {
    discount = Math.min(coupon.value, input.subtotal);
  } else if (coupon.type === 'free_delivery') {
    freeDelivery = true;
    if (coupon.fundedBy === 'merchant') {
      merchantAbsorbsDelivery = input.deliveryFee;
    }
    deliveryFee = 0;
  }

  const club = Math.max(0, input.clubDiscount ?? 0);
  discount = Math.min(discount, Math.max(0, input.subtotal - club));

  return {
    ok: true,
    coupon,
    discount,
    deliveryFee,
    freeDelivery,
    merchantAbsorbsDelivery,
  };
}

function customerQuotaMessage(maxPerCustomer: number): string {
  if (maxPerCustomer <= 1) {
    return 'Você já usou este cupom o máximo de vezes permitido pela loja (1 por cliente).';
  }
  return `Você já usou este cupom o máximo de vezes permitido pela loja (${maxPerCustomer} por cliente).`;
}

/**
 * Aplica cupom só se pertencer à loja do pedido (`businessId`).
 * Nunca aceita cupom de outra loja / global.
 */
export function applyCoupon(input: {
  code: string;
  /** businessId do pedido / carrinho — obrigatório. */
  businessId: string;
  subtotal: number;
  deliveryFee: number;
  /** Desconto já aplicado pelo clube (não é o cupom da loja). */
  clubDiscount?: number;
  /** Cupons ativos da loja atual. */
  merchantPromos?: MerchantPromo[];
  /** Quantas vezes este cliente já usou o cupom (chave promo:/code:). */
  customerUseCount?: number;
}): CouponResult {
  const code = normalizeCouponCode(input.code);
  if (!code) {
    return { ok: false, error: 'Digite um cupom.' };
  }
  const businessId = String(input.businessId || '').trim();
  if (!businessId) {
    return { ok: false, error: 'Loja não identificada para este cupom.' };
  }

  const promos = input.merchantPromos ?? [];
  const merchant = lookupMerchantCoupon(promos, code, businessId);
  if (!merchant) {
    // Pode existir em outra loja — nunca aplicar.
    const elsewhere = promos.find((p) => p.code === code);
    if (elsewhere && elsewhere.businessId !== businessId) {
      return { ok: false, error: 'Este cupom não vale nesta loja.' };
    }
    return {
      ok: false,
      error: 'Cupom não encontrado nesta loja. Confira o código ou peça outro à loja.',
    };
  }
  if (merchant.businessId !== businessId) {
    return { ok: false, error: 'Este cupom não vale nesta loja.' };
  }

  const unavailable = getPromoUnavailability(merchant);
  if (unavailable) {
    return { ok: false, error: promoUnavailabilityMessage(unavailable) };
  }

  const maxPerCustomer = resolveMaxPerCustomer(merchant);
  const used = Math.max(0, Math.floor(input.customerUseCount ?? 0));
  if (used >= maxPerCustomer) {
    return { ok: false, error: customerQuotaMessage(maxPerCustomer) };
  }

  return evaluateCoupon(promoToCoupon(merchant), input);
}

/** Aplica promoção automática da loja (sem código). */
export function applyMerchantAutoPromo(input: {
  promo: MerchantPromo;
  businessId: string;
  subtotal: number;
  deliveryFee: number;
  clubDiscount?: number;
  customerUseCount?: number;
}): CouponResult {
  const businessId = String(input.businessId || '').trim();
  if (!businessId || input.promo.businessId !== businessId) {
    return { ok: false, error: 'Esta promoção não vale nesta loja.' };
  }
  const unavailable = getPromoUnavailability(input.promo);
  if (unavailable) {
    return { ok: false, error: promoUnavailabilityMessage(unavailable) };
  }
  const maxPerCustomer = resolveMaxPerCustomer(input.promo);
  const used = Math.max(0, Math.floor(input.customerUseCount ?? 0));
  if (used >= maxPerCustomer) {
    return { ok: false, error: customerQuotaMessage(maxPerCustomer) };
  }
  return evaluateCoupon(promoToCoupon(input.promo), input);
}

/** Ainda cabe mais um uso deste cupom para o cliente? */
export function customerCanUsePromo(
  promo: Pick<MerchantPromo, 'maxPerCustomer'>,
  customerUseCount: number
): boolean {
  return Math.max(0, Math.floor(customerUseCount)) < resolveMaxPerCustomer(promo);
}
