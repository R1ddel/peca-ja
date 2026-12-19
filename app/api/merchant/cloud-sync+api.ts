import {
  loadCloudSync,
  saveCloudSync,
  tokensMatch,
} from '@/services/cloudSyncStore';
import { requirePaymentSession } from '@/services/paymentAuth';
import { loadPlatformState } from '@/services/platformStore';
import { userOwnsMerchantApplication } from '@/services/orderAccess';
import { checkKeyedRateLimit } from '@/server/security';

type Body = {
  action?: 'push' | 'pull' | 'status';
  applicationId?: string;
  token?: string;
  payload?: unknown;
};

function requestIp(request: Request): string {
  return (
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip')?.trim() ||
    'unknown'
  );
}

async function requireShopOwner(request: Request, applicationId: string) {
  const gate = await requirePaymentSession(request);
  if (!gate.ok) return gate;
  const state = await loadPlatformState();
  if (!userOwnsMerchantApplication(state, gate.user, applicationId)) {
    return {
      ok: false as const,
      response: Response.json(
        { ok: false, code: 'AUTH', message: 'Sem permissão para o backup desta loja.' },
        { status: 403 }
      ),
    };
  }
  return gate;
}

export async function POST(request: Request) {
  try {
    const rl = checkKeyedRateLimit(`cloud-sync:${requestIp(request)}`, 30, 60_000);
    if (!rl.ok) {
      return Response.json(
        { ok: false, code: 'RATE_LIMIT', message: 'Muitas tentativas. Aguarde.' },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfter) } }
      );
    }

    const body = (await request.json()) as Body;
    const applicationId = String(body.applicationId || '').trim();
    const token = String(body.token || '').trim();
    const action = body.action || 'status';

    if (!applicationId) {
      return Response.json(
        { ok: false, code: 'INVALID', message: 'applicationId obrigatório.' },
        { status: 400 }
      );
    }

    const owner = await requireShopOwner(request, applicationId);
    if (!owner.ok) return owner.response;

    if (action === 'status') {
      const existing = await loadCloudSync(applicationId);
      return Response.json({
        ok: true,
        exists: !!existing,
        updatedAt: existing?.updatedAt ?? null,
      });
    }

    if (!token || token.length < 8) {
      return Response.json(
        { ok: false, code: 'TOKEN', message: 'Token de sync inválido.' },
        { status: 400 }
      );
    }

    if (action === 'push') {
      if (!body.payload || typeof body.payload !== 'object') {
        return Response.json(
          { ok: false, code: 'INVALID', message: 'Payload ausente.' },
          { status: 400 }
        );
      }
      const existing = await loadCloudSync(applicationId);
      const legacy = `pj_${applicationId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48)}`;
      if (existing && !tokensMatch(existing.token, token) && token !== legacy) {
        return Response.json(
          {
            ok: false,
            code: 'FORBIDDEN',
            message: 'Token não confere com o backup na nuvem desta loja.',
          },
          { status: 403 }
        );
      }
      const saved = await saveCloudSync(applicationId, token, body.payload);
      return Response.json({
        ok: true,
        action: 'push',
        updatedAt: saved.updatedAt,
      });
    }

    if (action === 'pull') {
      const existing = await loadCloudSync(applicationId);
      if (!existing) {
        return Response.json(
          { ok: false, code: 'NOT_FOUND', message: 'Nenhum backup na nuvem ainda.' },
          { status: 404 }
        );
      }
      const legacy = `pj_${applicationId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48)}`;
      if (!tokensMatch(existing.token, token) && token !== legacy) {
        return Response.json(
          {
            ok: false,
            code: 'FORBIDDEN',
            message: 'Token não confere. Use o mesmo applicationId da loja neste aparelho.',
          },
          { status: 403 }
        );
      }
      return Response.json({
        ok: true,
        action: 'pull',
        updatedAt: existing.updatedAt,
        payload: existing.payload,
      });
    }

    return Response.json(
      { ok: false, code: 'INVALID', message: 'Ação desconhecida.' },
      { status: 400 }
    );
  } catch (err: any) {
    console.error('[merchant/cloud-sync]', err?.message || err);
    return Response.json(
      { ok: false, code: 'SERVER', message: err?.message || 'Erro no sync.' },
      { status: 500 }
    );
  }
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const applicationId = url.searchParams.get('applicationId') || '';
  if (!applicationId) {
    return Response.json({
      ok: true,
      message: 'Cloud sync Peça Já. POST action=push|pull|status.',
    });
  }
  const owner = await requireShopOwner(request, applicationId);
  if (!owner.ok) return owner.response;
  const existing = await loadCloudSync(applicationId);
  return Response.json({
    ok: true,
    exists: !!existing,
    updatedAt: existing?.updatedAt ?? null,
  });
}
