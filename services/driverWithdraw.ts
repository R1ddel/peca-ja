/**
 * Cliente do saque Pix do entregador (API → Mercado Pago Payouts).
 * Poll até liquidar; se falhar, o servidor já estorna o ledger.
 */
import { fetchPaymentsJson } from '@/services/paymentsFetch';
import { getPlatformToken } from '@/services/platformSession';
import {
  DriverWallet,
  requestDriverWithdraw,
  completeDriverWithdraw,
  markDriverWithdrawPending,
} from '@/utils/driverWallet';
import type { PixKeyType } from '@/utils/merchantWallet';

export type DriverWithdrawApiResult = {
  ok: boolean;
  payoutId?: string;
  status?: 'pending' | 'processing' | 'paid' | 'failed';
  endToEndId?: string | null;
  simulated?: boolean;
  manual?: boolean;
  message?: string;
  code?: string;
  amount?: number;
};

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

async function postWithdraw(body: Record<string, unknown>): Promise<DriverWithdrawApiResult> {
  const token = await getPlatformToken();
  if (!token) {
    return {
      ok: false,
      code: 'AUTH',
      message: 'Faça login na conta da plataforma para sacar.',
    };
  }
  const hit = await fetchPaymentsJson('/api/payments/withdraw', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ ...body, token }),
  });
  if (!hit) {
    return { ok: false, code: 'NETWORK', message: 'Sem conexão com a API de saque.' };
  }
  const json = hit.json;
  if (!hit.okHttp || !json?.ok) {
    return {
      ok: false,
      code: json?.code || `HTTP_${hit.status}`,
      message: json?.message || `Falha no saque (HTTP ${hit.status}).`,
    };
  }
  return {
    ok: true,
    payoutId: json.payoutId ? String(json.payoutId) : undefined,
    status: json.status,
    endToEndId: json.endToEndId ?? null,
    simulated: !!json.simulated,
    manual: !!json.manual,
    message: json.message ? String(json.message) : undefined,
    amount: typeof json.amount === 'number' ? json.amount : undefined,
  };
}

export async function pollDriverWithdrawStatus(params: {
  driverId: string;
  entryId: string;
  payoutId: string;
}): Promise<{ wallet: DriverWallet | null; api: DriverWithdrawApiResult }> {
  const api = await postWithdraw({ payoutId: params.payoutId });
  if (!api.ok) {
    return { wallet: null, api };
  }
  if (api.status === 'paid') {
    const wallet = await completeDriverWithdraw(params.driverId, params.entryId, 'paid');
    return { wallet, api };
  }
  if (api.status === 'failed') {
    const wallet = await completeDriverWithdraw(
      params.driverId,
      params.entryId,
      'failed',
      api.manual ? 'Saque cancelado no HQ' : 'Mercado Pago recusou o Pix-out'
    );
    return { wallet, api };
  }
  return { wallet: null, api };
}

/**
 * Quando o HQ marca o Pix como pago, a carteira local ainda fica "em análise".
 * Ao abrir Ganhos: lista saques da nuvem e liquida (saldo some + status Pago).
 */
export async function syncDriverPendingWithdrawals(
  driverId: string,
  wallet: DriverWallet
): Promise<DriverWallet> {
  const pending = wallet.entries.filter(
    (e) =>
      e.type === 'withdrawal' &&
      (e.status === 'pending' || !e.status) &&
      (e.id.startsWith('dwd_') || /^Saque Pix/i.test(e.description || ''))
  );
  if (!pending.length) return wallet;

  let current = wallet;

  // 1) Lista do titular na nuvem (fonte da verdade do HQ)
  try {
    const { platformMyWithdrawals } = await import('@/services/platformClient');
    const { getPlatformToken } = await import('@/services/platformSession');
    const token = await getPlatformToken();
    if (token) {
      const res = await platformMyWithdrawals(token, { ownerType: 'driver' });
      const cloud = (((res as any)?.withdrawals || []) as Array<{
        id: string;
        amount: number;
        status: string;
      }>);
      const paidIds = new Set(cloud.filter((c) => c.status === 'paid').map((c) => c.id));
      const cancelledIds = new Set(
        cloud.filter((c) => c.status === 'cancelled').map((c) => c.id)
      );

      for (const e of pending) {
        if (paidIds.has(e.id)) {
          const next = await completeDriverWithdraw(driverId, e.id, 'paid');
          if (next) current = next;
          continue;
        }
        if (cancelledIds.has(e.id)) {
          const next = await completeDriverWithdraw(
            driverId,
            e.id,
            'failed',
            'Saque cancelado no HQ'
          );
          if (next) current = next;
          continue;
        }
      }

      // Repara id diferente: 1 pendente local + 1 pago na nuvem com mesmo valor
      const stillPending = current.entries.filter(
        (e) =>
          e.type === 'withdrawal' &&
          e.status === 'pending' &&
          (e.id.startsWith('dwd_') || /^Saque Pix/i.test(e.description || ''))
      );
      const unmatchedPaid = cloud.filter(
        (c) => c.status === 'paid' && !stillPending.some((p) => p.id === c.id)
      );
      if (stillPending.length === 1 && unmatchedPaid.length >= 1) {
        const local = stillPending[0];
        const match =
          unmatchedPaid.find((c) => Math.abs(c.amount - local.amount) < 0.02) ||
          unmatchedPaid[0];
        if (match) {
          const next = await completeDriverWithdraw(driverId, local.id, 'paid');
          if (next) current = next;
        }
      }
    }
  } catch {
    /* tenta poll abaixo */
  }

  // 2) Fallback: poll por id (fila manual / MP)
  const left = current.entries.filter(
    (e) => e.type === 'withdrawal' && e.status === 'pending'
  );
  for (const e of left) {
    const polled = await pollDriverWithdrawStatus({
      driverId,
      entryId: e.id,
      payoutId: e.id,
    });
    if (polled.wallet) current = polled.wallet;
  }
  return current;
}

export async function executeDriverWithdraw(params: {
  driverId: string;
  applicationId: string;
  amount: number;
  pixKey: string;
  pixKeyType: PixKeyType;
  holderName: string;
  document: string;
}): Promise<{
  wallet: DriverWallet;
  entryId: string;
  api: DriverWithdrawApiResult;
}> {
  const { wallet, entry } = await requestDriverWithdraw({
    driverId: params.driverId,
    applicationId: params.applicationId,
    amount: params.amount,
  });

  const api = await postWithdraw({
    entryId: entry.id,
    driverId: params.driverId,
    applicationId: params.applicationId,
    amount: params.amount,
    pixKey: params.pixKey,
    pixKeyType: params.pixKeyType,
    holderName: params.holderName,
    document: params.document,
  });

  if (!api.ok) {
    const failed = await completeDriverWithdraw(
      params.driverId,
      entry.id,
      'failed',
      api.message || 'Falha no envio Pix'
    );
    return {
      wallet: failed ?? wallet,
      entryId: entry.id,
      api,
    };
  }

  // Nunca aceite saque “zerado” na fila do HQ (bug antigo com minWithdraw=0).
  if (typeof api.amount === 'number' && api.amount < 0.01) {
    const failed = await completeDriverWithdraw(
      params.driverId,
      entry.id,
      'failed',
      'Nuvem devolveu R$ 0 — frete ainda não no ledger. Tente de novo.'
    );
    return {
      wallet: failed ?? wallet,
      entryId: entry.id,
      api: {
        ...api,
        ok: false,
        code: 'BALANCE',
        message: 'Saldo na nuvem ainda é R$ 0. Aguarde o frete espelhar e tente de novo.',
      },
    };
  }

  // Fila manual (ops manda Pix) — fica em análise até o HQ confirmar.
  if (api.manual) {
    const pending = await markDriverWithdrawPending(params.driverId, entry.id);
    return {
      wallet: pending ?? wallet,
      entryId: entry.id,
      api: { ...api, status: 'pending' },
    };
  }

  let current = wallet;
  let status = api.status;
  const payoutId = api.payoutId || entry.id;

  // Só marca pago quando o gateway confirma liquidação real.
  if (status === 'paid') {
    const paid = await completeDriverWithdraw(params.driverId, entry.id, 'paid');
    return {
      wallet: paid ?? wallet,
      entryId: entry.id,
      api: { ...api, status: 'paid' },
    };
  }

  if (status === 'failed') {
    const failed = await completeDriverWithdraw(
      params.driverId,
      entry.id,
      'failed',
      'Mercado Pago recusou o Pix-out'
    );
    return {
      wallet: failed ?? wallet,
      entryId: entry.id,
      api,
    };
  }

  // pending/processing — poll curto; se não liquidar, permanece em análise
  for (let i = 0; i < 8; i++) {
    await sleep(1500);
    const polled = await pollDriverWithdrawStatus({
      driverId: params.driverId,
      entryId: entry.id,
      payoutId,
    });
    if (polled.wallet) current = polled.wallet;
    status = polled.api.status || status;
    if (status === 'paid' || status === 'failed') {
      return {
        wallet: current,
        entryId: entry.id,
        api: { ...api, ...polled.api, status },
      };
    }
  }

  const pending = await markDriverWithdrawPending(params.driverId, entry.id);
  return {
    wallet: pending ?? current,
    entryId: entry.id,
    api: { ...api, status: status || 'pending' },
  };
}
