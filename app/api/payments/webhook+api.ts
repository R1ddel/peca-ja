import {
  getMpOrder,
  isMercadoPagoConfigured,
  looksLikeMpOrderId,
  mapMpStatusToPix,
  mapOrderToPixCharge,
  mpFetch,
} from '@/services/mercadopagoServer';
import { verifyMercadoPagoWebhookSignature } from '@/server/security';
import {
  confirmPlanPaymentFromMp,
  isMerchantPlan,
  parsePlanApplicationId,
} from '@/services/planSubscriptionServer';

const processedEvents = new Map<string, number>();
const EVENT_TTL_MS = 24 * 60 * 60 * 1000;

function alreadyProcessed(id: string): boolean {
  const now = Date.now();
  for (const [key, at] of processedEvents) {
    if (now - at > EVENT_TTL_MS) processedEvents.delete(key);
  }
  if (processedEvents.has(id)) return true;
  processedEvents.set(id, now);
  return false;
}

function topicOf(url: URL, body: any): string {
  const raw =
    url.searchParams.get('topic') ||
    url.searchParams.get('type') ||
    body?.type ||
    body?.action ||
    body?.topic ||
    '';
  return String(raw).toLowerCase();
}

function isSubscriptionMeta(meta: any, externalRef: string | null): boolean {
  return (
    String(meta?.purpose || '') === 'subscription' ||
    String(meta?.business_id || '') === 'pecaja-platform' ||
    String(externalRef || '').startsWith('plan_')
  );
}

/**
 * Webhook Mercado Pago — topics `payment` (legado) e `order` / `orders` (Orders API).
 * Exige x-signature válida (MP_WEBHOOK_SECRET).
 */
export async function POST(request: Request) {
  try {
    const secret = (process.env.MP_WEBHOOK_SECRET || '').trim();
    if (!secret) {
      console.error('[mp webhook] CRÍTICO: MP_WEBHOOK_SECRET ausente.');
      return Response.json(
        { ok: false, code: 'AUTH', message: 'Webhook indisponível.' },
        { status: 503 }
      );
    }

    const url = new URL(request.url);
    const xSignature = request.headers.get('x-signature');
    const xRequestId = request.headers.get('x-request-id');

    let body: any = {};
    try {
      body = await request.json();
    } catch {
      body = {};
    }

    const dataId =
      url.searchParams.get('data.id') ||
      url.searchParams.get('id') ||
      (body?.data?.id != null ? String(body.data.id) : null) ||
      (body?.id != null ? String(body.id) : null);

    const valid = verifyMercadoPagoWebhookSignature({
      xSignature,
      xRequestId,
      dataId,
      secret,
    });
    if (!valid) {
      return Response.json(
        { ok: false, code: 'AUTH', message: 'Assinatura do webhook inválida.' },
        { status: 401 }
      );
    }

    const eventId = `${xRequestId || ''}:${dataId || ''}`;
    if (eventId !== ':' && alreadyProcessed(eventId)) {
      return Response.json({ ok: true, duplicate: true });
    }

    if (!isMercadoPagoConfigured()) {
      return Response.json({ ok: true, ignored: true });
    }

    if (!dataId) {
      return Response.json({ ok: true, received: true });
    }

    const topic = topicOf(url, body);
    const asOrder =
      topic.includes('order') || looksLikeMpOrderId(String(dataId));

    if (asOrder) {
      const order = await getMpOrder(String(dataId));
      const mapped = mapOrderToPixCharge(order);
      console.log('[mp webhook] order', mapped.id, mapped.rawStatus);

      const meta = order?.metadata || {};
      const externalRef = order?.external_reference ?? null;
      const isSubscription = isSubscriptionMeta(meta, externalRef);

      let planConfirmed = false;
      if (isSubscription && mapped.status === 'paid') {
        const applicationId =
          String(meta.application_id || '').trim() || parsePlanApplicationId(externalRef);
        const planRaw = meta.plan;
        const plan = isMerchantPlan(planRaw) ? planRaw : null;
        const confirmed = await confirmPlanPaymentFromMp({
          mpPaymentId: mapped.id,
          applicationId,
          plan,
          amount: mapped.amount,
          method: 'pix',
          externalReference: externalRef,
          businessName: String(meta.business_name || '') || undefined,
          paidAt: mapped.paidAt || new Date().toISOString(),
        });
        planConfirmed = !!confirmed.ok;
        console.log(
          '[mp webhook] subscription order',
          mapped.id,
          'app=',
          applicationId,
          'confirmed=',
          planConfirmed,
          confirmed.alreadyPaid ? '(already)' : ''
        );
      }

      return Response.json({
        ok: true,
        orderId: mapped.id,
        paymentId: mapped.transactionPaymentId || mapped.id,
        status: mapped.rawStatus,
        externalReference: externalRef,
        purpose: isSubscription ? 'subscription' : String(meta.purpose || 'order'),
        planConfirmed,
        mpApi: 'orders',
      });
    }

    const payment = await mpFetch(`/v1/payments/${encodeURIComponent(String(dataId))}`, {
      method: 'GET',
    });

    console.log('[mp webhook]', payment.id, payment.status);

    const meta = payment?.metadata || {};
    const purpose = String(meta.purpose || '');
    const externalRef = payment.external_reference ?? null;
    const isSubscription = isSubscriptionMeta(meta, externalRef);

    let planConfirmed = false;
    if (isSubscription && mapMpStatusToPix(payment.status) === 'paid') {
      const applicationId =
        String(meta.application_id || '').trim() || parsePlanApplicationId(externalRef);
      const planRaw = meta.plan;
      const plan = isMerchantPlan(planRaw) ? planRaw : null;
      const method =
        String(payment.payment_method_id || '').toLowerCase() === 'pix' ? 'pix' : 'card';

      const confirmed = await confirmPlanPaymentFromMp({
        mpPaymentId: String(payment.id),
        applicationId,
        plan,
        amount: Number(payment.transaction_amount || 0),
        method,
        externalReference: externalRef,
        businessName: String(meta.business_name || '') || undefined,
        paidAt: payment.date_approved || new Date().toISOString(),
      });
      planConfirmed = !!confirmed.ok;
      console.log(
        '[mp webhook] subscription',
        payment.id,
        'app=',
        applicationId,
        'confirmed=',
        planConfirmed,
        confirmed.alreadyPaid ? '(already)' : ''
      );
    }

    return Response.json({
      ok: true,
      paymentId: String(payment.id),
      status: payment.status,
      externalReference: externalRef,
      purpose: isSubscription ? 'subscription' : purpose || 'order',
      planConfirmed,
      mpApi: 'payments',
    });
  } catch (err: any) {
    console.error('[payments/webhook]', err?.message || err);
    return Response.json(
      { ok: false, code: 'SERVER', message: 'webhook error' },
      { status: 500 }
    );
  }
}

export async function GET() {
  const secret = (process.env.MP_WEBHOOK_SECRET || '').trim();
  return Response.json(
    { ok: true, webhook: secret ? 'ok' : 'missing' },
    { status: 200 }
  );
}
