import {
  confirmPlanPaymentFromMp,
  isMerchantPlan,
} from '@/services/planSubscriptionServer';
import { MERCHANT_PLANS } from '@/constants/plans';
import { mutatePlatformState } from '@/services/platformStore';

type Body = {
  applicationId?: string;
  businessName?: string;
  plan?: string;
  pin?: string;
};

function supportPinOk(pin?: string): boolean {
  const expected = process.env.SUPPORT_PIN?.trim();
  if (!expected) return false;
  return !!pin && pin === expected;
}

/**
 * Liberação operacional da mensalidade (suporte).
 * Só com SUPPORT_PIN — grava planPayments + planPaidUntil na loja.
 */
export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => ({}))) as Body;
    if (!supportPinOk(body.pin)) {
      return Response.json(
        { ok: false, code: 'AUTH', message: 'PIN de suporte inválido.' },
        { status: 401 }
      );
    }

    const applicationId = String(body.applicationId || '').trim();
    if (!applicationId) {
      return Response.json(
        { ok: false, code: 'INVALID', message: 'applicationId obrigatório.' },
        { status: 400 }
      );
    }

    const plan = isMerchantPlan(body.plan) ? body.plan : 'crescimento';
    const mpPaymentId = `support_grant_${applicationId}_${Date.now()}`;
    const externalReference = `plan_${applicationId}_${Date.now()}`;
    const amount = MERCHANT_PLANS[plan].monthlyPrice;
    const businessName = String(body.businessName || 'Jalapão').trim() || 'Jalapão';

    const confirmed = await confirmPlanPaymentFromMp({
      mpPaymentId,
      applicationId,
      plan,
      amount,
      method: 'pix',
      externalReference,
      businessName,
      paidAt: new Date().toISOString(),
    });

    if (!confirmed.ok || !confirmed.payment) {
      return Response.json(
        { ok: false, code: 'SERVER', message: 'Não gravamos o pagamento do plano.' },
        { status: 500 }
      );
    }

    const until = await mutatePlatformState((state) => {
      const now = new Date().toISOString();
      let shops = state.shops || [];
      const shopIdx = shops.findIndex(
        (s: any) =>
          s?.applicationId === applicationId ||
          s?.businessId === `partner_${applicationId}`
      );

      const baseDate = new Date();
      baseDate.setDate(baseDate.getDate() + 30);
      let nextUntil = baseDate.toISOString();

      if (shopIdx >= 0) {
        const shop: any = shops[shopIdx];
        const prev = typeof shop.planPaidUntil === 'string' ? new Date(shop.planPaidUntil) : null;
        const base =
          prev && !Number.isNaN(prev.getTime()) && prev.getTime() > Date.now() ? prev : new Date();
        const next = new Date(base);
        next.setDate(next.getDate() + 30);
        nextUntil = next.toISOString();
        shops = shops.map((s, i) =>
          i === shopIdx
            ? {
                ...shop,
                plan,
                planPaidUntil: nextUntil,
                isOpen: true,
                updatedAt: now,
              }
            : s
        );
      }

      return {
        state: { ...state, shops },
        result: nextUntil,
      };
    });

    return Response.json({
      ok: true,
      paid: true,
      planPaidUntil: until,
      payment: {
        id: confirmed.payment.id,
        applicationId: confirmed.payment.applicationId,
        plan: confirmed.payment.plan,
        amount: confirmed.payment.amount,
        method: confirmed.payment.method,
        paidAt: confirmed.payment.paidAt,
      },
    });
  } catch (err: any) {
    console.error('[payments/plan-grant]', err?.message || err);
    return Response.json(
      { ok: false, code: 'SERVER', message: 'Falha ao liberar mensalidade.' },
      { status: 500 }
    );
  }
}
