import { mutatePlatformState } from '@/services/platformStore';
import { supportPinMatches } from '@/services/supportPin';
import { checkKeyedRateLimit } from '@/server/security';

type Body = {
  pin?: string;
  orderId?: string;
  offerToFleetId?: string;
};

function requestIp(request: Request): string {
  return (
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip')?.trim() ||
    'unknown'
  );
}

/**
 * Suporte: marca pedido pronto na cozinha e (opcional) oferece a um entregador.
 * Usado no piloto quando o fluxo loja→motoboy travou.
 */
export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => ({}))) as Body;
    const rl = checkKeyedRateLimit(`support-pin:${requestIp(request)}`, 5, 60_000);
    if (!rl.ok) {
      return Response.json(
        { ok: false, code: 'RATE_LIMIT', message: 'Muitas tentativas. Aguarde.' },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfter) } }
      );
    }
    if (!supportPinMatches(body.pin)) {
      return Response.json(
        { ok: false, code: 'AUTH', message: 'PIN de suporte inválido.' },
        { status: 401 }
      );
    }

    const orderId = String(body.orderId || '').trim();
    if (!orderId) {
      return Response.json(
        { ok: false, code: 'INVALID', message: 'orderId obrigatório.' },
        { status: 400 }
      );
    }

    const offerToFleetId = String(body.offerToFleetId || '').trim() || null;
    const now = new Date();
    const expires = new Date(now.getTime() + 10 * 60 * 1000);

    const result = await mutatePlatformState((state) => {
      const orders = [...(state.orders || [])];
      const idx = orders.findIndex((o: any) => o?.id === orderId);
      if (idx < 0) {
        return {
          state,
          result: { ok: false as const, code: 'NOT_FOUND' as const },
        };
      }
      const current: any = orders[idx];
      const next = {
        ...current,
        status: 'preparando',
        kitchenReadyAt: now.toISOString(),
        preparedLineIds: Array.isArray(current.items)
          ? current.items.map((i: any) => i.lineId).filter(Boolean)
          : current.preparedLineIds,
        offeredToDriverId: offerToFleetId || current.offeredToDriverId || null,
        offerExpiresAt: offerToFleetId
          ? expires.toISOString()
          : current.offerExpiresAt || null,
        offerOpenAt: offerToFleetId ? null : current.offerOpenAt || null,
        offerDeclinedBy: [],
        updatedAt: now.toISOString(),
      };
      orders[idx] = next;
      return {
        state: { ...state, orders },
        result: {
          ok: true as const,
          order: {
            id: next.id,
            status: next.status,
            kitchenReadyAt: next.kitchenReadyAt,
            offeredToDriverId: next.offeredToDriverId,
            offerExpiresAt: next.offerExpiresAt,
            businessName: next.businessName,
            city: next.city,
          },
        },
      };
    });

    if (!result?.ok) {
      return Response.json(
        { ok: false, code: result?.code || 'NOT_FOUND', message: 'Pedido não encontrado na nuvem.' },
        { status: 404 }
      );
    }

    return Response.json({ ok: true, order: result.order });
  } catch (err: any) {
    console.error('[support/order-ready]', err?.message || err);
    return Response.json(
      { ok: false, code: 'SERVER', message: 'Falha ao liberar pedido para o entregador.' },
      { status: 500 }
    );
  }
}
