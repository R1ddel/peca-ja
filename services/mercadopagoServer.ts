/**
 * Cliente server-side do Mercado Pago (API routes Expo).
 * Não importar React Native aqui.
 */
import {
  resolveCustomerTotal,
  resolveDeliveryFee,
  resolveEstablishmentAmount,
  resolvePlatformFee,
} from '@/constants/pricing';

const MP_BASE = 'https://api.mercadopago.com';

export type PaymentSplit = {
  platformAmount: number;
  merchantAmount: number;
  driverAmount: number;
  customerTotal: number;
  subtotal: number;
  deliveryFee: number;
  platformFee: number;
};

export function isMercadoPagoConfigured(): boolean {
  const token = process.env.MP_ACCESS_TOKEN?.trim();
  return !!token && token.length > 10;
}

function getAccessToken(): string {
  const token = process.env.MP_ACCESS_TOKEN?.trim();
  if (!token) {
    throw Object.assign(new Error('MP_ACCESS_TOKEN não configurado.'), {
      body: { message: 'MP_ACCESS_TOKEN não configurado.' },
    });
  }
  return token;
}

/**
 * Fetch autenticado na API Mercado Pago.
 * Em erro, lança com `body` JSON quando disponível.
 */
export async function mpFetch(
  path: string,
  init?: RequestInit & {
    headers?: Record<string, string>;
    /** Override do Bearer (OAuth do seller no marketplace split). */
    accessToken?: string;
  }
): Promise<any> {
  const { accessToken: tokenOverride, headers: initHeaders, ...rest } = init || {};
  const token = tokenOverride?.trim() || getAccessToken();
  const url = path.startsWith('http') ? path : `${MP_BASE}${path.startsWith('/') ? '' : '/'}${path}`;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
    'Content-Type': 'application/json',
    ...(initHeaders || {}),
  };

  let res: Response | null = null;
  let text = '';
  let lastNetErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 18_000);
      try {
        res = await fetch(url, { ...rest, headers, signal: controller.signal });
      } finally {
        clearTimeout(timer);
      }
      text = await res.text();
      // Retry só em falha de infraestrutura MP (não em 4xx de negócio).
      if (res.status === 502 || res.status === 503 || res.status === 429) {
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, 320 * (attempt + 1)));
          continue;
        }
      }
      break;
    } catch (err) {
      lastNetErr = err;
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 320 * (attempt + 1)));
        continue;
      }
      const net: any = new Error(
        err instanceof Error ? err.message : 'Falha de rede com Mercado Pago'
      );
      net.code = 'MP_NETWORK';
      net.cause = err;
      throw net;
    }
  }
  if (!res) {
    const net: any = new Error(
      lastNetErr instanceof Error ? lastNetErr.message : 'Falha de rede com Mercado Pago'
    );
    net.code = 'MP_NETWORK';
    throw net;
  }
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = { message: text };
  }

  if (!res.ok) {
    const details = Array.isArray(body?.errors)
      ? body.errors
          .map((e: any) => {
            const d = Array.isArray(e?.details) ? e.details.filter(Boolean).join(', ') : '';
            return [e?.code, e?.message, d].filter(Boolean).join(': ');
          })
          .filter(Boolean)
          .join(' | ')
      : '';
    const cause0 =
      Array.isArray(body?.cause) && body.cause[0]
        ? body.cause[0].description || body.cause[0].code
        : '';
    const err: any = new Error(
      details ||
        cause0 ||
        body?.message ||
        body?.error ||
        `Mercado Pago HTTP ${res.status}`
    );
    err.status = res.status;
    err.body = body;
    throw err;
  }

  return body;
}

export function mapMpStatusToPix(
  status: string | undefined
): 'pending' | 'awaiting_payment' | 'paid' | 'expired' | 'cancelled' | 'failed' {
  switch ((status ?? '').toLowerCase()) {
    case 'approved':
    case 'processed':
      return 'paid';
    case 'pending':
    case 'in_process':
    case 'authorized':
    case 'action_required':
    case 'processing':
      return 'awaiting_payment';
    case 'cancelled':
    case 'canceled':
      return 'cancelled';
    case 'rejected':
    case 'charged_back':
    case 'failed':
      return 'failed';
    case 'expired':
      return 'expired';
    default:
      return 'pending';
  }
}

/**
 * Orders API (Checkout Transparente novo).
 * Default ON nesta branch. Desliga com MP_USE_ORDERS_API=0 (volta /v1/payments).
 * Marketplace split 1:1 (application_fee) ainda não tem equivalente documentado → cai no Payments.
 */
export function useOrdersApi(): boolean {
  const raw = (process.env.MP_USE_ORDERS_API || '1').trim().toLowerCase();
  if (raw === '0' || raw === 'false' || raw === 'off' || raw === 'no') return false;
  return true;
}

export function looksLikeMpOrderId(id: string): boolean {
  return /^ORD/i.test(String(id || '').trim());
}

export type MpPixChargeResult = {
  /** ID estável para o app (order id na Orders API; payment id no legado). */
  id: string;
  /** ID do pagamento interno da order (PAY…), quando houver. */
  transactionPaymentId?: string;
  status: ReturnType<typeof mapMpStatusToPix>;
  copyPaste: string;
  qrCodeBase64?: string;
  amount: number;
  expiresAt: string;
  createdAt: string;
  paidAt?: string;
  rawStatus: string;
  api: 'orders' | 'payments';
  raw: unknown;
};

function moneyStr(amount: number): string {
  return Number(amount).toFixed(2);
}

function firstOrderPayment(order: any): any | null {
  const list = order?.transactions?.payments;
  return Array.isArray(list) && list.length ? list[0] : null;
}

export function extractPixQrFromOrder(order: any): {
  copyPaste: string;
  qrCodeBase64?: string;
} {
  const pay = firstOrderPayment(order);
  const method = pay?.payment_method || {};
  const copyPaste = String(
    method.qr_code ||
      pay?.point_of_interaction?.transaction_data?.qr_code ||
      ''
  );
  const qrCodeBase64 =
    method.qr_code_base64 ||
    pay?.point_of_interaction?.transaction_data?.qr_code_base64 ||
    undefined;
  return {
    copyPaste,
    qrCodeBase64: qrCodeBase64 ? String(qrCodeBase64) : undefined,
  };
}

export function mapOrderToPixCharge(order: any): MpPixChargeResult {
  const pay = firstOrderPayment(order);
  const statusRaw = String(order?.status || pay?.status || '');
  const status = mapMpStatusToPix(statusRaw);
  const { copyPaste, qrCodeBase64 } = extractPixQrFromOrder(order);
  const amount = Number(order?.total_amount ?? pay?.amount ?? 0);
  const paid =
    status === 'paid'
      ? order?.updated_date || order?.date_approved || new Date().toISOString()
      : undefined;
  return {
    id: String(order?.id || ''),
    transactionPaymentId: pay?.id != null ? String(pay.id) : undefined,
    status,
    copyPaste,
    qrCodeBase64,
    amount,
    expiresAt:
      pay?.date_of_expiration ||
      order?.expiration_time ||
      new Date(Date.now() + 30 * 60 * 1000).toISOString(),
    createdAt: order?.created_date || order?.date_created || new Date().toISOString(),
    paidAt: paid,
    rawStatus: statusRaw,
    api: 'orders',
    raw: order,
  };
}

export type CreatePixOrderInput = {
  amount: number;
  description: string;
  externalReference: string;
  payerEmail: string;
  payerFirstName: string;
  idempotencyKey: string;
  /** Metadata livre (quando a Orders API aceitar; senão fica só no nosso lado). */
  metadata?: Record<string, unknown>;
  /** Duração ISO-8601 do Pix (mín. ~30 min). Default P30M. */
  expirationTime?: string;
  accessToken?: string;
};

export type CreateCardOrderInput = {
  amount: number;
  description: string;
  externalReference: string;
  payerEmail: string;
  payerFirstName?: string;
  idempotencyKey: string;
  /** Token do cartão (MercadoPago.js / card_id+cvv). */
  cardToken: string;
  paymentMethodId: string;
  /** credit_card | debit_card */
  paymentType: 'credit_card' | 'debit_card';
  installments?: number;
  metadata?: Record<string, unknown>;
  accessToken?: string;
};

/** POST /v1/orders — cartão (Checkout Transparente / Orders API). */
export async function createCardOrder(
  input: CreateCardOrderInput
): Promise<MpPixChargeResult> {
  const amount = Number(input.amount);
  if (!Number.isFinite(amount) || amount < 0.01) {
    throw Object.assign(new Error('Valor do cartão inválido.'), { status: 400 });
  }
  const amountStr = moneyStr(amount);
  // Payload estrito (Orders): sem description/metadata — unsupported_properties.
  const body: Record<string, unknown> = {
    type: 'online',
    processing_mode: 'automatic',
    total_amount: amountStr,
    external_reference: String(input.externalReference).slice(0, 256),
    payer: {
      email: String(input.payerEmail || '').trim().toLowerCase(),
      ...(input.payerFirstName
        ? { first_name: String(input.payerFirstName).trim().slice(0, 60) }
        : {}),
    },
    transactions: {
      payments: [
        {
          amount: amountStr,
          payment_method: {
            id: String(input.paymentMethodId || 'visa').toLowerCase(),
            type: input.paymentType,
            token: input.cardToken,
            installments: Math.max(1, Number(input.installments) || 1),
          },
        },
      ],
    },
  };

  const order = await mpFetch('/v1/orders', {
    method: 'POST',
    accessToken: input.accessToken,
    headers: {
      'X-Idempotency-Key': input.idempotencyKey,
    },
    body: JSON.stringify(body),
  });

  return mapOrderToPixCharge(order);
}

/** POST /v1/orders — Pix (Checkout Transparente / Orders API). */
export async function createPixOrder(
  input: CreatePixOrderInput
): Promise<MpPixChargeResult> {
  const amount = Number(input.amount);
  if (!Number.isFinite(amount) || amount < 0.01) {
    throw Object.assign(new Error('Valor Pix inválido.'), { status: 400 });
  }
  const amountStr = moneyStr(amount);
  // Payload estrito: Orders rejeita description/metadata/etc com unsupported_properties.
  const payment: Record<string, unknown> = {
    amount: amountStr,
    payment_method: {
      id: 'pix',
      type: 'bank_transfer',
    },
  };
  const exp = (input.expirationTime || '').trim();
  // Mínimo documentado: 30 min. Evita PT30M border-line → usa 1h.
  if (exp) payment.expiration_time = exp;
  else payment.expiration_time = 'PT1H';

  const body: Record<string, unknown> = {
    type: 'online',
    processing_mode: 'automatic',
    total_amount: amountStr,
    external_reference: String(input.externalReference).slice(0, 256),
    payer: {
      email: String(input.payerEmail || '').trim().toLowerCase(),
    },
    transactions: {
      payments: [payment],
    },
  };

  const order = await mpFetch('/v1/orders', {
    method: 'POST',
    accessToken: input.accessToken,
    headers: {
      'X-Idempotency-Key': input.idempotencyKey,
    },
    body: JSON.stringify(body),
  });

  const charge = mapOrderToPixCharge(order);
  if (!charge.copyPaste) {
    throw Object.assign(new Error('Mercado Pago não retornou o QR Code Pix.'), {
      status: 502,
      body: order,
    });
  }
  return charge;
}

export async function getMpOrder(orderId: string, accessToken?: string): Promise<any> {
  return mpFetch(`/v1/orders/${encodeURIComponent(orderId)}`, {
    method: 'GET',
    accessToken,
  });
}

/**
 * Estorno de order (Orders API).
 * POST /v1/orders/{id}/refund
 */
export async function refundMercadoPagoOrder(input: {
  orderId: string;
  amount?: number;
  reason?: string;
}): Promise<{
  refundId: string;
  status: string;
  amount: number | null;
}> {
  if (!isMercadoPagoConfigured()) {
    throw Object.assign(new Error('MP_ACCESS_TOKEN não configurado.'), {
      status: 503,
      body: { code: 'NO_TOKEN' },
    });
  }
  const orderId = String(input.orderId || '').trim();
  if (!orderId) {
    throw Object.assign(new Error('orderId obrigatório.'), { status: 400 });
  }
  // Estorno integral. Parcial: documentar depois (shape Orders ainda varia).
  const refund = await mpFetch(`/v1/orders/${encodeURIComponent(orderId)}/refund`, {
    method: 'POST',
    headers: {
      'X-Idempotency-Key': `refund-ord-${orderId}-full`,
    },
    body: JSON.stringify({}),
  });

  return {
    refundId: String(refund?.id ?? orderId),
    status: String(refund?.status ?? 'unknown'),
    amount: input.amount != null ? Number(input.amount) : null,
  };
}

/**
 * Split: cliente paga produtos + frete + taxa Peça Já.
 * Loja recebe o preço cadastrado — taxa NÃO sai do bolso dela.
 */
export function buildSplit(
  subtotal: number,
  businessDeliveryFee?: number | null,
  opts?: {
    deliveryFeeOverride?: number;
    discount?: number;
    merchantDiscount?: number;
    platformDiscount?: number;
    merchantAbsorbsDelivery?: number;
    itemUnits?: number;
    platformFeeOverride?: number;
    purpose?: 'order' | 'subscription';
  }
): PaymentSplit {
  const overrideRaw = opts?.deliveryFeeOverride as unknown;
  const overrideNum =
    overrideRaw == null || overrideRaw === ''
      ? NaN
      : typeof overrideRaw === 'number'
        ? overrideRaw
        : Number(overrideRaw);
  const deliveryFee = Number.isFinite(overrideNum)
    ? Math.max(0, overrideNum)
    : resolveDeliveryFee(businessDeliveryFee);
  const legacyDiscount = Math.max(0, opts?.discount ?? 0);
  const merchantDiscount = Math.max(
    0,
    opts?.merchantDiscount ??
      (opts?.platformDiscount != null
        ? Math.max(0, legacyDiscount - Math.max(0, opts.platformDiscount))
        : legacyDiscount)
  );
  const platformDiscount = Math.max(
    0,
    opts?.platformDiscount ?? Math.max(0, legacyDiscount - merchantDiscount)
  );
  const customerDiscount = merchantDiscount + platformDiscount;
  const merchantAbsorbsDelivery = Math.max(0, opts?.merchantAbsorbsDelivery ?? 0);
  const platformFee =
    typeof opts?.platformFeeOverride === 'number'
      ? Math.max(0, opts.platformFeeOverride)
      : resolvePlatformFee(opts?.itemUnits ?? 1);
  const customerTotal = resolveCustomerTotal(
    subtotal,
    deliveryFee,
    customerDiscount,
    platformFee
  );

  if (opts?.purpose === 'subscription') {
    return {
      platformAmount: customerTotal,
      merchantAmount: 0,
      driverAmount: 0,
      customerTotal,
      subtotal,
      deliveryFee: 0,
      platformFee: customerTotal,
    };
  }

  const merchantAmount = Math.max(
    0,
    Math.round(
      (resolveEstablishmentAmount(subtotal, merchantDiscount) - merchantAbsorbsDelivery) *
        100
    ) / 100
  );

  return {
    platformAmount: platformFee,
    merchantAmount,
    driverAmount: Math.round((deliveryFee + merchantAbsorbsDelivery) * 100) / 100,
    customerTotal,
    subtotal,
    deliveryFee,
    platformFee,
  };
}

export type PixPayoutRequest = {
  amount: number;
  pixKey: string;
  pixKeyType: 'cpf' | 'cnpj' | 'email' | 'phone' | 'random';
  holderName: string;
  /** CPF (11) ou CNPJ (14) do titular — exigido pelo Pix-out. */
  document: string;
  externalReference: string;
  description?: string;
  idempotencyKey: string;
};

export type PixPayoutResult = {
  payoutId: string;
  status: 'pending' | 'processing' | 'paid' | 'failed';
  endToEndId?: string | null;
  rawStatus?: string | null;
  raw?: unknown;
  simulated?: boolean;
};

function digitsOnly(v: string): string {
  return String(v || '').replace(/\D/g, '');
}

function mapPayoutStatus(raw: string | undefined | null): PixPayoutResult['status'] {
  const s = String(raw || '').toLowerCase();
  if (['approved', 'accredited', 'paid', 'success', 'completed', 'done'].includes(s)) {
    return 'paid';
  }
  if (['rejected', 'cancelled', 'canceled', 'failed', 'error', 'refunded'].includes(s)) {
    return 'failed';
  }
  if (
    ['in_process', 'processing', 'transaction_in_process', 'pending', 'authorized', 'created', 'queued'].includes(
      s
    )
  ) {
    return s === 'pending' || s === 'created' || s === 'queued' ? 'pending' : 'processing';
  }
  return 'pending';
}

function readServerEnvName(name: string): string {
  const env = process.env as Record<string, string | undefined>;
  return (env[name] || '').trim();
}

function payoutRef(raw: string): string {
  const clean = String(raw || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 50);
  return clean || `wd${Date.now()}`;
}

function payoutText(raw: string): string {
  const clean = String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9 _-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return clean || 'Peca Ja saque';
}

function mpPixKeyType(type: PixPayoutRequest['pixKeyType']): string {
  switch (type) {
    case 'cnpj':
      return 'CNPJ';
    case 'email':
      return 'EMAIL';
    case 'phone':
      return 'PHONE';
    case 'random':
      return 'PIX_CODE';
    default:
      return 'CPF';
  }
}

function pemToDer(pem: string): Uint8Array {
  const normalized = pem.replace(/\\n/g, '\n');
  const b64 = normalized.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(b64, 'base64'));
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToB64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

/** Assina o body exatamente como o Mercado Pago exige em produção (Ed25519). */
async function signPayoutBody(body: string): Promise<string | null> {
  const pem = readServerEnvName('MP_PAYOUT_PRIVATE_KEY');
  if (!pem) return null;
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw Object.assign(new Error('Este servidor não assina o saque Pix.'), { status: 503 });
  }
  const key = await subtle.importKey('pkcs8', pemToDer(pem), { name: 'Ed25519' }, false, ['sign']);
  const sig = await subtle.sign({ name: 'Ed25519' }, key, new TextEncoder().encode(body));
  return bytesToB64(new Uint8Array(sig));
}

/**
 * Envia Pix-out (saque) pela conta da plataforma no Mercado Pago.
 * Produto Payouts precisa estar liberado. Produção exige assinatura Ed25519.
 *
 * POST /v1/payouts
 * Simulação (dev): MP_PAYOUT_MODE=simulate
 */
export async function createPixPayout(req: PixPayoutRequest): Promise<PixPayoutResult> {
  const amount = Math.round(Number(req.amount) * 100) / 100;
  if (!Number.isFinite(amount) || amount < 0.01) {
    throw Object.assign(new Error('Valor de saque inválido.'), { status: 400 });
  }

  const doc = digitsOnly(req.document);
  if (doc.length !== 11 && doc.length !== 14) {
    throw Object.assign(new Error('Informe CPF (11) ou CNPJ (14) do titular.'), {
      status: 400,
    });
  }

  const mode = (process.env.MP_PAYOUT_MODE || 'live').trim().toLowerCase();
  if (mode === 'simulate') {
    if (process.env.NODE_ENV === 'production') {
      throw Object.assign(
        new Error(
          'MP_PAYOUT_MODE=simulate é proibido em produção. Use live com Payouts liberado ou desative saques.'
        ),
        { status: 503, body: { code: 'PAYOUT_SIMULATE_BLOCKED' } }
      );
    }
    const stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
    return {
      payoutId: `sim_${req.externalReference}`,
      status: 'paid',
      endToEndId: `E${stamp}${digitsOnly(req.externalReference).slice(-8) || '00000000'}`,
      rawStatus: 'simulated',
      simulated: true,
    };
  }

  if (!isMercadoPagoConfigured()) {
    throw Object.assign(new Error('MP_ACCESS_TOKEN não configurado.'), {
      status: 503,
      body: { code: 'NO_TOKEN' },
    });
  }

  const ref = payoutRef(req.externalReference);
  const body = {
    external_reference: ref,
    description: payoutText(req.description || 'Peca Ja saque'),
    transactions: [
      {
        description: payoutText(req.holderName ? `Saque ${req.holderName}` : 'Saque Peca Ja'),
        type: 'pix',
        pix: {
          type: mpPixKeyType(req.pixKeyType),
          chave: String(req.pixKey || '').trim(),
        },
        amount: {
          currency: 'BRL',
          value: amount,
        },
        external_reference: ref,
      },
    ],
  };
  const rawBody = JSON.stringify(body);
  const signature = await signPayoutBody(rawBody);
  if (!signature) {
    throw Object.assign(
      new Error(
        'Saque real ainda não assinado. O Mercado Pago exige a chave privada Ed25519 em produção. O Pix não saiu e o saldo não foi debitado.'
      ),
      { status: 503, body: { code: 'PAYOUT_SIGNATURE' } }
    );
  }

  try {
    const payout = await mpFetch('/v1/payouts', {
      method: 'POST',
      headers: {
        'X-Idempotency-Key': req.idempotencyKey,
        'X-enforce-signature': 'true',
        'X-signature': signature,
      },
      body: rawBody,
    });

    const tx = Array.isArray(payout?.transactions) ? payout.transactions[0] : null;
    const payoutId = String(payout?.id ?? tx?.id ?? ref);
    const rawStatus = String(tx?.status ?? payout?.status ?? 'created');
    const endToEndId = tx?.id ? String(tx.id) : null;

    return {
      payoutId,
      status: mapPayoutStatus(rawStatus),
      endToEndId: endToEndId ? String(endToEndId) : null,
      rawStatus,
      raw: payout,
    };
  } catch (err: any) {
    const status = err?.status;
    const msg =
      err?.body?.message ||
      err?.message ||
      'Falha no Pix-out do Mercado Pago.';
    if (status === 404 || status === 403 || status === 401) {
      throw Object.assign(
        new Error(
          `${msg} Liberação de Payouts (Pix transfer) no painel Mercado Pago pode ser necessária. Contate o suporte MP ou use MP_PAYOUT_MODE=simulate só em testes.`
        ),
        { status: status || 502, body: err?.body }
      );
    }
    throw Object.assign(new Error(msg), { status: status || 502, body: err?.body });
  }
}

export async function getPixPayout(payoutId: string): Promise<PixPayoutResult> {
  if (String(payoutId).startsWith('sim_')) {
    return {
      payoutId,
      status: 'paid',
      endToEndId: payoutId,
      rawStatus: 'simulated',
      simulated: true,
    };
  }
  const payout = await mpFetch(`/v1/payouts/${encodeURIComponent(payoutId)}`, {
    method: 'GET',
  });
  const tx = Array.isArray(payout?.transactions) ? payout.transactions[0] : null;
  const rawStatus = String(tx?.status ?? payout?.status ?? 'pending');
  const endToEndId = tx?.id ? String(tx.id) : null;
  return {
    payoutId: String(payout?.id ?? payoutId),
    status: mapPayoutStatus(rawStatus),
    endToEndId: endToEndId ? String(endToEndId) : null,
    rawStatus,
    raw: payout,
  };
}

/**
 * Estorno total ou parcial de um pagamento MP.
 * POST /v1/payments/:id/refunds
 */
/** Resumo do pagamento no MP para o HQ achar e estornar. */
export type MpPaymentLookup = {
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

export async function lookupMercadoPagoPayment(
  paymentOrOrderId: string
): Promise<MpPaymentLookup> {
  const id = String(paymentOrOrderId || '').trim();
  if (!id) {
    throw Object.assign(new Error('ID do pagamento obrigatório.'), { status: 400 });
  }
  if (!isMercadoPagoConfigured()) {
    throw Object.assign(new Error('MP_ACCESS_TOKEN não configurado.'), {
      status: 503,
      body: { code: 'NO_TOKEN' },
    });
  }

  let pay: any = null;
  let orderId: string | undefined;

  if (looksLikeMpOrderId(id)) {
    const order = await mpFetch(`/v1/orders/${encodeURIComponent(id)}`, { method: 'GET' });
    orderId = String(order?.id || id);
    pay = firstOrderPayment(order);
    if (!pay && order) {
      // Order sem payment aninhado — devolve o que der.
      const status = String(order?.status || '');
      return {
        kind: 'pix',
        paymentId: orderId,
        orderId,
        status,
        amount: order?.total_amount != null ? Number(order.total_amount) : null,
        howToRefund:
          'No app do Mercado Pago: Atividade → busque este pedido/pagamento → Estornar. O valor volta pelo mesmo Pix que o cliente usou. Não envie um Pix novo com o QR da cobrança.',
      };
    }
  } else {
    pay = await mpFetch(`/v1/payments/${encodeURIComponent(id)}`, { method: 'GET' });
  }

  const methodId = String(
    pay?.payment_method_id || pay?.payment_method?.id || ''
  ).toLowerCase();
  const typeId = String(
    pay?.payment_type_id || pay?.payment_method?.type || ''
  ).toLowerCase();
  const isPix = methodId === 'pix' || typeId === 'bank_transfer' || typeId.includes('pix');
  const isCard =
    typeId.includes('credit') ||
    typeId.includes('debit') ||
    methodId.includes('visa') ||
    methodId.includes('master') ||
    methodId.includes('elo') ||
    methodId.includes('amex') ||
    !!pay?.card;

  const card = pay?.card || {};
  const payer = pay?.payer || {};
  const amount =
    pay?.transaction_amount != null
      ? Number(pay.transaction_amount)
      : pay?.amount != null
        ? Number(pay.amount)
        : null;
  const paymentId = String(pay?.id || id);
  const kind: MpPaymentLookup['kind'] = isPix ? 'pix' : isCard ? 'card' : 'other';

  const howToRefund =
    kind === 'card'
      ? 'Cartão: o estorno automático devolve no MESMO cartão. No app do MP → Atividade → abra este pagamento → Estornar. Não mande Pix para pagamento de cartão.'
      : kind === 'pix'
        ? 'Pix: no app do MP → Atividade → abra este pagamento → Estornar. O dinheiro volta para a conta Pix que pagou. O QR/copia-e-cola do pedido era só para COBRAR — não serve para devolver.'
        : 'No app do Mercado Pago → Atividade → busque este ID → Estornar.';

  return {
    kind,
    paymentId,
    orderId,
    status: String(pay?.status || ''),
    amount,
    payerEmail: payer?.email ? String(payer.email) : undefined,
    payerName: [payer?.first_name, payer?.last_name].filter(Boolean).join(' ') || undefined,
    cardLastFour: card?.last_four_digits ? String(card.last_four_digits) : undefined,
    cardBrand: methodId || undefined,
    installments: pay?.installments != null ? Number(pay.installments) : undefined,
    refundedAmount:
      pay?.transaction_amount_refunded != null
        ? Number(pay.transaction_amount_refunded)
        : undefined,
    dateApproved: pay?.date_approved ? String(pay.date_approved) : undefined,
    howToRefund,
  };
}

export async function refundMercadoPagoPayment(input: {
  paymentId: string;
  amount?: number;
  reason?: string;
}): Promise<{
  refundId: string;
  status: string;
  amount: number | null;
}> {
  if (!isMercadoPagoConfigured()) {
    throw Object.assign(new Error('MP_ACCESS_TOKEN não configurado.'), {
      status: 503,
      body: { code: 'NO_TOKEN' },
    });
  }

  const paymentId = String(input.paymentId || '').trim();
  if (!paymentId) {
    throw Object.assign(new Error('paymentId obrigatório.'), { status: 400 });
  }

  const body: Record<string, unknown> = {};
  if (input.amount != null && Number.isFinite(input.amount) && input.amount > 0) {
    body.amount = Math.round(Number(input.amount) * 100) / 100;
  }

  const refund = await mpFetch(`/v1/payments/${encodeURIComponent(paymentId)}/refunds`, {
    method: 'POST',
    headers: {
      // Mesma chave = retry seguro se a rede cair no meio do cancelamento.
      'X-Idempotency-Key': `refund-${paymentId}-${body.amount ?? 'full'}`,
    },
    body: JSON.stringify(body),
  });

  return {
    refundId: String(refund?.id ?? ''),
    status: String(refund?.status ?? 'unknown'),
    amount:
      refund?.amount != null
        ? Number(refund.amount)
        : body.amount != null
          ? Number(body.amount)
          : null,
  };
}

export { mapPayoutStatus };
