import {
  getMpOrder,
  isMercadoPagoConfigured,
  looksLikeMpOrderId,
  mapMpStatusToPix,
  mapOrderToPixCharge,
  mpFetch,
} from '@/services/mercadopagoServer';
import {
  confirmPlanPaymentFromMp,
  isMerchantPlan,
  parsePlanApplicationId,
} from '@/services/planSubscriptionServer';

/**
 * Expo Router passa os segmentos dinâmicos no 2º argumento (ex.: { id }),
 * NÃO em context.params. Fallback: extrai da URL.
 */
function resolvePaymentId(request: Request, routeParams?: Record<string, string>): string | null {
  const fromParams = routeParams?.id?.trim();
  if (fromParams) return fromParams;

  try {
    const pathname = new URL(request.url).pathname;
    const match = pathname.match(/\/api\/payments\/([^/?#]+)/i);
    if (match?.[1] && match[1].toLowerCase() !== 'pix') {
      return decodeURIComponent(match[1]);
    }
  } catch {
    // ignore
  }
  return null;
}

function isSubscriptionMeta(meta: any, externalRef: string | null): boolean {
  return (
    String(meta?.purpose || '') === 'subscription' ||
    String(meta?.business_id || '') === 'pecaja-platform' ||
    String(externalRef || '').startsWith('plan_')
  );
}

export async function GET(request: Request, routeParams: Record<string, string> = {}) {
  try {
    if (!isMercadoPagoConfigured()) {
      return Response.json(
        { ok: false, code: 'NO_TOKEN', message: 'MP_ACCESS_TOKEN não configurado.' },
        { status: 503 }
      );
    }

    const id = resolvePaymentId(request, routeParams);
    if (!id) {
      return Response.json({ ok: false, message: 'ID inválido.' }, { status: 400 });
    }

    // Orders API (ORD…) ou tentativa em order quando o cliente polla id novo.
    if (looksLikeMpOrderId(id)) {
      const order = await getMpOrder(id);
      const mapped = mapOrderToPixCharge(order);
      const meta = order?.metadata || {};
      const externalRef = order?.external_reference ?? null;
      const isSubscription = isSubscriptionMeta(meta, externalRef);

      if (isSubscription && mapped.status === 'paid') {
        try {
          await confirmPlanPaymentFromMp({
            mpPaymentId: mapped.id,
            applicationId:
              String(meta.application_id || '').trim() || parsePlanApplicationId(externalRef),
            plan: isMerchantPlan(meta.plan) ? meta.plan : null,
            amount: mapped.amount,
            method: 'pix',
            externalReference: externalRef,
            businessName: String(meta.business_name || '') || undefined,
            paidAt: mapped.paidAt || new Date().toISOString(),
          });
        } catch (e: any) {
          console.error('[payments/id] confirmPlanPayment order', e?.message || e);
        }
      }

      return Response.json({
        ok: true,
        charge: {
          id: mapped.id,
          status: mapped.status,
          copyPaste: mapped.copyPaste,
          amount: mapped.amount,
          expiresAt: mapped.expiresAt || null,
          paidAt: mapped.paidAt,
          mpPaymentId: mapped.id,
          mpTransactionPaymentId: mapped.transactionPaymentId,
          provider: 'mercadopago',
          mpStatus: mapped.rawStatus,
          mpApi: 'orders',
          externalReference: externalRef,
          purpose: isSubscription ? 'subscription' : 'order',
        },
      });
    }

    const payment = await mpFetch(`/v1/payments/${encodeURIComponent(id)}`, {
      method: 'GET',
    });

    const status = mapMpStatusToPix(payment.status);
    const tx = payment?.point_of_interaction?.transaction_data ?? {};
    const meta = payment?.metadata || {};
    const externalRef = payment.external_reference ?? null;
    const isSubscription = isSubscriptionMeta(meta, externalRef);

    if (isSubscription && status === 'paid') {
      try {
        await confirmPlanPaymentFromMp({
          mpPaymentId: String(payment.id),
          applicationId:
            String(meta.application_id || '').trim() || parsePlanApplicationId(externalRef),
          plan: isMerchantPlan(meta.plan) ? meta.plan : null,
          amount: Number(payment.transaction_amount || 0),
          method:
            String(payment.payment_method_id || '').toLowerCase() === 'pix' ? 'pix' : 'card',
          externalReference: externalRef,
          businessName: String(meta.business_name || '') || undefined,
          paidAt: payment.date_approved || new Date().toISOString(),
        });
      } catch (e: any) {
        console.error('[payments/id] confirmPlanPayment', e?.message || e);
      }
    }

    return Response.json({
      ok: true,
      charge: {
        id: String(payment.id),
        status,
        copyPaste: String(tx.qr_code || ''),
        amount: Number(payment.transaction_amount ?? 0),
        expiresAt: payment.date_of_expiration || null,
        paidAt:
          status === 'paid'
            ? payment.date_approved || new Date().toISOString()
            : undefined,
        mpPaymentId: String(payment.id),
        provider: 'mercadopago',
        mpStatus: payment.status,
        mpApi: 'payments',
        externalReference: externalRef,
        purpose: isSubscription ? 'subscription' : 'order',
      },
    });
  } catch (err: any) {
    console.error('[payments/id]', err?.message || err);
    return Response.json(
      { ok: false, code: 'GATEWAY', message: err?.message || 'Erro ao consultar pagamento.' },
      { status: 502 }
    );
  }
}
