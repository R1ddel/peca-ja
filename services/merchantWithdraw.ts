/**
 * Cliente do saque Pix real (API → Mercado Pago Payouts).
 * Ledger server-side é a fonte da verdade; envia Bearer da sessão.
 */
import { fetchPaymentsJson } from '@/services/paymentsFetch';
import { getPlatformToken } from '@/services/platformSession';
import {
  MerchantWallet,
  PixKeyType,
  completeWithdraw,
  requestWithdraw,
  attachWithdrawPayout,
} from '@/utils/merchantWallet';

export type WithdrawApiResult = {
  ok: boolean;
  payoutId?: string;
  status?: 'pending' | 'processing' | 'paid' | 'failed';
  endToEndId?: string | null;
  simulated?: boolean;
  manual?: boolean;
  message?: string;
  code?: string;
};

async function postWithdraw(body: Record<string, unknown>): Promise<WithdrawApiResult> {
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
  };
}

export async function executeMerchantWithdraw(params: {
  businessId: string;
  applicationId: string;
  amount: number;
  pixKey: string;
  pixKeyType: PixKeyType;
  holderName: string;
  document: string;
}): Promise<{
  wallet: MerchantWallet;
  entryId: string;
  api: WithdrawApiResult;
}> {
  const { wallet, entry } = await requestWithdraw({
    businessId: params.businessId,
    applicationId: params.applicationId,
    amount: params.amount,
  });

  const api = await postWithdraw({
    entryId: entry.id,
    businessId: params.businessId,
    applicationId: params.applicationId,
    amount: params.amount,
    pixKey: params.pixKey,
    pixKeyType: params.pixKeyType,
    holderName: params.holderName,
    document: params.document,
  });

  if (!api.ok) {
    const failed = await completeWithdraw(
      params.businessId,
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

  let next = await attachWithdrawPayout(params.businessId, entry.id, {
    payoutId: api.payoutId || entry.id,
    endToEndId: api.endToEndId,
  });

  if (api.status === 'paid') {
    next =
      (await completeWithdraw(params.businessId, entry.id, 'paid', undefined, {
        endToEndId: api.endToEndId || undefined,
        authCode: api.payoutId,
        payerName: api.simulated
          ? 'Peça Já Pagamentos (simulado)'
          : 'Peça Já Pagamentos · Mercado Pago',
      })) ?? next;
  } else if (api.status === 'failed') {
    next =
      (await completeWithdraw(
        params.businessId,
        entry.id,
        'failed',
        'Mercado Pago recusou o Pix-out'
      )) ?? next;
  }

  return {
    wallet: next ?? wallet,
    entryId: entry.id,
    api,
  };
}

export async function pollWithdrawStatus(params: {
  businessId: string;
  entryId: string;
  payoutId: string;
}): Promise<{ wallet: MerchantWallet | null; api: WithdrawApiResult }> {
  const api = await postWithdraw({ payoutId: params.payoutId });
  if (!api.ok) {
    return { wallet: null, api };
  }
  if (api.status === 'paid') {
    const wallet = await completeWithdraw(params.businessId, params.entryId, 'paid', undefined, {
      endToEndId: api.endToEndId || undefined,
      authCode: api.payoutId,
      payerName: api.manual
        ? 'Peça Já Pagamentos · Pix manual'
        : 'Peça Já Pagamentos · Mercado Pago',
    });
    return { wallet, api };
  }
  if (api.status === 'failed') {
    const wallet = await completeWithdraw(
      params.businessId,
      params.entryId,
      'failed',
      api.manual ? 'Saque cancelado no HQ' : 'Mercado Pago recusou o Pix-out'
    );
    return { wallet, api };
  }
  return { wallet: null, api };
}

function isMerchantUserWithdraw(e: { id: string; description?: string | null; mpPayoutId?: string | null }) {
  if (e.id.startsWith('wd_')) return true;
  if (e.mpPayoutId) return true;
  return /^Saque Pix/i.test(e.description || '');
}

/** HQ marcou pago → liquida pendentes na carteira local da loja (status Pago + saldo desconta). */
export async function syncMerchantPendingWithdrawals(
  businessId: string,
  wallet: MerchantWallet
): Promise<MerchantWallet> {
  const pending = wallet.entries.filter(
    (e) =>
      e.type === 'withdrawal' &&
      (e.status === 'pending' || !e.status) &&
      isMerchantUserWithdraw(e)
  );
  if (!pending.length) return wallet;
  let current = wallet;

  try {
    const { platformMyWithdrawals } = await import('@/services/platformClient');
    const { getPlatformToken } = await import('@/services/platformSession');
    const token = await getPlatformToken();
    if (token) {
      const res = await platformMyWithdrawals(token, {
        ownerType: 'merchant',
        businessId,
      });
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
        const cloudKey = e.mpPayoutId || e.id;
        if (paidIds.has(e.id) || paidIds.has(cloudKey)) {
          const next = await completeWithdraw(businessId, e.id, 'paid', undefined, {
            authCode: cloudKey,
            payerName: 'Peça Já Pagamentos · Pix manual',
          });
          if (next) current = next;
          continue;
        }
        if (cancelledIds.has(e.id) || cancelledIds.has(cloudKey)) {
          const next = await completeWithdraw(
            businessId,
            e.id,
            'failed',
            'Saque cancelado no HQ'
          );
          if (next) current = next;
        }
      }

      // Repara id diferente: pendente local ↔ pago na nuvem (mesmo valor).
      const still = current.entries.filter(
        (e) =>
          e.type === 'withdrawal' &&
          e.status === 'pending' &&
          isMerchantUserWithdraw(e)
      );
      const localPaidIds = new Set(
        current.entries
          .filter((e) => e.type === 'withdrawal' && e.status === 'paid')
          .flatMap((e) => [e.id, e.mpPayoutId].filter(Boolean) as string[])
      );
      const unmatchedPaid = cloud.filter(
        (c) => c.status === 'paid' && !localPaidIds.has(c.id)
      );
      const claimed = new Set<string>();
      for (const local of still) {
        const match = unmatchedPaid.find(
          (c) => !claimed.has(c.id) && Math.abs(Number(c.amount) - local.amount) < 0.02
        );
        if (!match && still.length === 1 && unmatchedPaid.length >= 1) {
          const fallback = unmatchedPaid.find((c) => !claimed.has(c.id));
          if (fallback) {
            claimed.add(fallback.id);
            const next = await completeWithdraw(businessId, local.id, 'paid', undefined, {
              authCode: fallback.id,
              payerName: 'Peça Já Pagamentos · Pix manual',
            });
            if (next) current = next;
          }
          continue;
        }
        if (!match) continue;
        claimed.add(match.id);
        const next = await completeWithdraw(businessId, local.id, 'paid', undefined, {
          authCode: match.id,
          payerName: 'Peça Já Pagamentos · Pix manual',
        });
        if (next) current = next;
      }
    }
  } catch {
    /* poll abaixo */
  }

  const left = current.entries.filter(
    (e) =>
      e.type === 'withdrawal' &&
      e.status === 'pending' &&
      isMerchantUserWithdraw(e)
  );
  for (const e of left) {
    const polled = await pollWithdrawStatus({
      businessId,
      entryId: e.id,
      payoutId: e.mpPayoutId || e.id,
    });
    if (polled.wallet) current = polled.wallet;
  }
  return current;
}
