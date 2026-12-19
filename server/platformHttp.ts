/**
 * HTTP handler compartilhado: Expo API route + servidor standalone.
 */
import { handlePlatformAction } from '@/services/platformEngine';
import type { PlatformAction } from '@/services/platformTypes';
import { checkKeyedRateLimit } from '@/server/security';

export async function handlePlatformRequest(request: Request): Promise<Response> {
  try {
    if (request.method === 'GET') {
      const result = await handlePlatformAction({ action: 'health' });
      return Response.json(result);
    }

    if (request.method !== 'POST') {
      return Response.json(
        { ok: false, code: 'METHOD', message: 'Use GET (health) ou POST (ações).' },
        { status: 405 }
      );
    }

    const body = (await request.json()) as PlatformAction;
    if (!body || typeof body !== 'object' || !('action' in body)) {
      return Response.json(
        { ok: false, code: 'VALIDATION', message: 'Body JSON com "action" é obrigatório.' },
        { status: 400 }
      );
    }

    const pinActions = new Set([
      'support_order_ready',
      'support_approve_driver',
      'ticket_update',
      'admin_claim_ceo',
    ]);
    const pinOnList = body.action === 'ticket_list' && !!(body as { pin?: string }).pin;
    if (pinActions.has(body.action) || pinOnList) {
      const ip =
        request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
        request.headers.get('x-real-ip')?.trim() ||
        'unknown';
      const rl = checkKeyedRateLimit(`support-pin:${ip}`, 5, 60_000);
      if (!rl.ok) {
        return Response.json(
          { ok: false, code: 'RATE_LIMIT', message: 'Muitas tentativas. Aguarde.' },
          { status: 429, headers: { 'Retry-After': String(rl.retryAfter) } }
        );
      }
    }

    const result = await handlePlatformAction(body);
    const status = result.ok ? 200 : result.code === 'AUTH' ? 401 : 400;
    return Response.json(result, { status });
  } catch (err: any) {
    console.error('[platform]', err?.message || err);
    const msg = String(err?.message || err || '').toLowerCase();
    const transient =
      msg.includes('timeout') ||
      msg.includes('econnreset') ||
      msg.includes('fetch failed') ||
      msg.includes('503') ||
      msg.includes('502') ||
      msg.includes('too many connections');
    return Response.json(
      {
        ok: false,
        code: transient ? 'UNAVAILABLE' : 'SERVER',
        message: transient
          ? 'Plataforma temporariamente indisponível. Tente de novo em instantes.'
          : process.env.NODE_ENV === 'production'
            ? 'Erro interno da plataforma. Já registramos.'
            : err?.message || 'Erro interno da plataforma.',
        retryAfter: transient ? 3 : undefined,
      },
      { status: transient ? 503 : 500 }
    );
  }
}
