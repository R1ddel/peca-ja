/**
 * Upload + serve de mídia da loja (logo/capa/cardápio).
 * Arquivos em .data/media — URL pública /media/:id
 */
import fs from 'fs';
import http from 'http';
import path from 'path';
import { randomBytes } from 'crypto';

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

export function handleMediaRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  url: URL,
  rawBody: string
): boolean {
  // GET /media/:id
  const getMatch = url.pathname.match(/^\/media\/([a-zA-Z0-9_-]+)\.(jpe?g|png|webp|gif)$/i);
  if (req.method === 'GET' && getMatch) {
    const id = getMatch[1];
    const ext = getMatch[2].toLowerCase();
    const filePath = path.join(mediaRoot(), `${id}.${ext}`);
    if (!fs.existsSync(filePath)) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, message: 'Arquivo não encontrado.' }));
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
      const body = JSON.parse(rawBody || '{}') as {
        dataBase64?: string;
        mimeType?: string;
        kind?: string;
        shopId?: string;
      };
      const mime = String(body.mimeType || 'image/jpeg').toLowerCase().split(';')[0].trim();
      if (!ALLOWED_MIME.has(mime)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, code: 'MIME', message: 'Tipo de imagem não suportado.' }));
        return true;
      }
      let b64 = String(body.dataBase64 || '').trim();
      const dataUrl = b64.match(/^data:([^;]+);base64,(.+)$/i);
      if (dataUrl) {
        b64 = dataUrl[2];
      }
      if (!b64 || b64.length < 32) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, code: 'EMPTY', message: 'Imagem vazia.' }));
        return true;
      }
      const buf = Buffer.from(b64, 'base64');
      if (!buf.length || buf.length > MAX_BYTES) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            ok: false,
            code: 'SIZE',
            message: `Imagem deve ter até ${Math.floor(MAX_BYTES / 1024 / 1024)} MB.`,
          })
        );
        return true;
      }
      const ext = extForMime(mime);
      const id = `img_${Date.now().toString(36)}_${randomBytes(4).toString('hex')}`;
      const filePath = path.join(mediaRoot(), `${id}.${ext}`);
      fs.writeFileSync(filePath, buf);
      const urlPublic = `${publicBaseFromReq(req)}/media/${id}.${ext}`;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          url: urlPublic,
          id,
          mimeType: mime,
          bytes: buf.length,
          kind: body.kind || 'image',
          shopId: body.shopId || null,
        })
      );
      return true;
    } catch (e) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: false,
          code: 'UPLOAD',
          message: (e as Error)?.message || 'Falha no upload.',
        })
      );
      return true;
    }
  }

  return false;
}
