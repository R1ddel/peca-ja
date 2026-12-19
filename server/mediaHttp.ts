/**
 * Upload + serve de mídia da loja (logo/capa/cardápio).
 * Arquivos em .data/media — URL pública /media/:id
 * POST exige sessão da plataforma e vínculo com a loja.
 */
import fs from 'fs';
import http from 'http';
import path from 'path';
import { randomBytes } from 'crypto';
import { loadPlatformState } from '@/services/platformStore';
import { userMayUploadShopMedia } from '@/services/orderAccess';
import { checkKeyedRateLimit } from '@/server/security';

const MAX_BYTES = 4 * 1024 * 1024; // 4 MB
const ALLOWED_MIME = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif']);

function mediaRoot(): string {
  const root = path.join(process.cwd(), '.data', 'media');
  fs.mkdirSync(root, { recursive: true });
  return root;
}

function extForMime(mime: string): string {
  if (mime.includes('png')) return 'png';
  if (mime.includes('webp')) return 'webp';
  if (mime.includes('gif')) return 'gif';
  return 'jpg';
}

function mimeForExt(ext: string): string {
  const e = ext.replace('.', '').toLowerCase();
  if (e === 'png') return 'image/png';
  if (e === 'webp') return 'image/webp';
  if (e === 'gif') return 'image/gif';
  return 'image/jpeg';
}

function publicBaseFromReq(req: http.IncomingMessage): string {
  const env = (process.env.PUBLIC_API_URL || process.env.EXPO_PUBLIC_API_URL || '').trim();
  if (env && !/localhost|127\.0\.0\.1/i.test(env)) {
    return env.replace(/\/$/, '');
  }
  const host = req.headers.host || `localhost:${process.env.PORT || 8787}`;
  const proto =
    (typeof req.headers['x-forwarded-proto'] === 'string' && req.headers['x-forwarded-proto']) ||
    'http';
  return `${proto}://${host}`.replace(/\/$/, '');
}

function json(res: http.ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function bearerFromReq(req: http.IncomingMessage): string {
  const h = String(req.headers.authorization || req.headers.Authorization || '');
  if (h.toLowerCase().startsWith('bearer ')) return h.slice(7).trim();
  return '';
}

function clientKey(req: http.IncomingMessage): string {
  const xf = String(req.headers['x-forwarded-for'] || '')
    .split(',')[0]
    ?.trim();
  return xf || req.socket?.remoteAddress || 'unknown';
}

function magicMatches(mime: string, buf: Buffer): boolean {
  if (buf.length < 12) return false;
  if (mime.includes('png')) {
    return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  }
  if (mime.includes('gif')) {
    return buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46;
  }
  if (mime.includes('webp')) {
    return (
      buf[0] === 0x52 &&
      buf[1] === 0x49 &&
      buf[2] === 0x46 &&
      buf[3] === 0x46 &&
      buf[8] === 0x57 &&
      buf[9] === 0x45 &&
      buf[10] === 0x42 &&
      buf[11] === 0x50
    );
  }
  return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
}

async function requireMediaUploader(
  req: http.IncomingMessage,
  shopId?: string
): Promise<{ ok: true } | { ok: false; status: number; body: unknown }> {
  const token = bearerFromReq(req);
  if (!token) {
    return {
      ok: false,
      status: 401,
      body: { ok: false, code: 'AUTH', message: 'Faça login para enviar a foto.' },
    };
  }
  const state = await loadPlatformState();
  const session = state.sessions.find((s) => s.token === token);
  if (!session || new Date(session.expiresAt).getTime() < Date.now()) {
    return {
      ok: false,
      status: 401,
      body: { ok: false, code: 'AUTH', message: 'Sessão inválida ou expirada.' },
    };
  }
  const user = state.users.find((u) => u.id === session.userId);
  if (!user) {
    return {
      ok: false,
      status: 401,
      body: { ok: false, code: 'AUTH', message: 'Sessão inválida ou expirada.' },
    };
  }
  if (!userMayUploadShopMedia(state, user, shopId)) {
    return {
      ok: false,
      status: 403,
      body: { ok: false, code: 'AUTH', message: 'Sem permissão para enviar foto desta loja.' },
    };
  }
  return { ok: true };
}

export async function handleMediaRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  url: URL,
  rawBody: string
): Promise<boolean> {
  // GET /media/:id
  const getMatch = url.pathname.match(/^\/media\/([a-zA-Z0-9_-]+)\.(jpe?g|png|webp|gif)$/i);
  if (req.method === 'GET' && getMatch) {
    const id = getMatch[1];
    const ext = getMatch[2].toLowerCase();
    const filePath = path.join(mediaRoot(), `${id}.${ext}`);
    if (!fs.existsSync(filePath)) {
      json(res, 404, { ok: false, message: 'Arquivo não encontrado.' });
      return true;
    }
    const buf = fs.readFileSync(filePath);
    res.writeHead(200, {
      'Content-Type': mimeForExt(ext),
      'Content-Length': buf.length,
      'Cache-Control': 'public, max-age=31536000, immutable',
      // Foto salva precisa ser lida pelo painel (origem 8081) para o enquadramento.
      'Cross-Origin-Resource-Policy': 'cross-origin',
    });
    res.end(buf);
    return true;
  }

  // POST /api/media/upload
  if (
    (url.pathname === '/api/media/upload' || url.pathname === '/api/media/upload/') &&
    req.method === 'POST'
  ) {
    try {
      const rl = checkKeyedRateLimit(`media-upload:${clientKey(req)}`, 20, 60_000);
      if (!rl.ok) {
        res.writeHead(429, {
          'Content-Type': 'application/json',
          'Retry-After': String(rl.retryAfter),
        });
        res.end(
          JSON.stringify({ ok: false, code: 'RATE_LIMIT', message: 'Muitos envios. Aguarde.' })
        );
        return true;
      }

      let body: {
        dataBase64?: string;
        mimeType?: string;
        kind?: string;
        shopId?: string;
      } = {};
      try {
        body = JSON.parse(rawBody || '{}') as typeof body;
      } catch {
        json(res, 400, { ok: false, code: 'INVALID', message: 'JSON inválido.' });
        return true;
      }

      const gate = await requireMediaUploader(req, body.shopId);
      if (!gate.ok) {
        json(res, gate.status, gate.body);
        return true;
      }

      const mime = String(body.mimeType || 'image/jpeg').toLowerCase().split(';')[0].trim();
      if (!ALLOWED_MIME.has(mime)) {
        json(res, 400, { ok: false, code: 'MIME', message: 'Tipo de imagem não suportado.' });
        return true;
      }
      let b64 = String(body.dataBase64 || '').trim();
      const dataUrl = b64.match(/^data:([^;]+);base64,(.+)$/i);
      if (dataUrl) {
        b64 = dataUrl[2];
      }
      if (!b64 || b64.length < 32) {
        json(res, 400, { ok: false, code: 'EMPTY', message: 'Imagem vazia.' });
        return true;
      }
      const buf = Buffer.from(b64, 'base64');
      if (!buf.length || buf.length > MAX_BYTES) {
        json(res, 400, {
          ok: false,
          code: 'SIZE',
          message: `Imagem deve ter até ${Math.floor(MAX_BYTES / 1024 / 1024)} MB.`,
        });
        return true;
      }
      if (!magicMatches(mime, buf)) {
        json(res, 400, { ok: false, code: 'MIME', message: 'Arquivo não é uma imagem válida.' });
        return true;
      }
      const ext = extForMime(mime);
      const id = `img_${Date.now().toString(36)}_${randomBytes(4).toString('hex')}`;
      const filePath = path.join(mediaRoot(), `${id}.${ext}`);
      fs.writeFileSync(filePath, buf);
      const urlPublic = `${publicBaseFromReq(req)}/media/${id}.${ext}`;
      json(res, 200, {
        ok: true,
        url: urlPublic,
        id,
        mimeType: mime,
        bytes: buf.length,
        kind: body.kind || 'image',
        shopId: body.shopId || null,
      });
      return true;
    } catch (e) {
      json(res, 500, {
        ok: false,
        code: 'UPLOAD',
        message: (e as Error)?.message || 'Falha no upload.',
      });
      return true;
    }
  }

  return false;
}
