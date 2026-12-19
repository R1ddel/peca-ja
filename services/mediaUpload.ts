/**
 * Sobe imagem (URI local ou base64 do ImagePicker) para a API → URL pública /media/...
 */
import { Platform } from 'react-native';
import { getApiBaseUrl } from '@/services/apiBase';
import { getPlatformToken } from '@/services/platformSession';

export type MediaUploadKind = 'logo' | 'cover' | 'menu' | 'image';

export type MediaUploadResult =
  | { ok: true; url: string }
  | { ok: false; error: string };

function guessMime(uri: string, fallback = 'image/jpeg'): string {
  const lower = uri.toLowerCase();
  if (lower.includes('.png') || lower.startsWith('data:image/png')) return 'image/png';
  if (lower.includes('.webp') || lower.startsWith('data:image/webp')) return 'image/webp';
  if (lower.includes('.gif') || lower.startsWith('data:image/gif')) return 'image/gif';
  if (lower.startsWith('data:image/jpeg') || lower.includes('.jpg') || lower.includes('.jpeg')) {
    return 'image/jpeg';
  }
  return fallback;
}

/** Já é URL pública (https / data) — não precisa reenviar. */
export function isCloudMediaUrl(uri?: string | null): boolean {
  if (!uri) return false;
  const u = uri.trim().toLowerCase();
  if (u.startsWith('https://') || u.startsWith('http://')) {
    return !isLocalDeviceUri(uri);
  }
  if (u.startsWith('data:image/')) return true;
  return false;
}

export function isLocalDeviceUri(uri?: string | null): boolean {
  if (!uri) return false;
  const u = uri.trim().toLowerCase();
  return (
    u.startsWith('file:') ||
    u.startsWith('content:') ||
    u.startsWith('ph://') ||
    u.startsWith('assets-library') ||
    u.startsWith('blob:')
  );
}

async function uriToBase64(uri: string): Promise<{ base64: string; mimeType: string }> {
  if (uri.startsWith('data:')) {
    const m = uri.match(/^data:([^;]+);base64,(.+)$/i);
    if (!m) throw new Error('Data URL inválida.');
    return { base64: m[2], mimeType: m[1] };
  }

  const res = await fetch(uri);
  const blob = await res.blob();
  const mimeType = blob.type || guessMime(uri);
  const base64 = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error('Falha ao ler a imagem.'));
    reader.readAsDataURL(blob);
  });
  return { base64, mimeType };
}

/**
 * Preferir base64 vindo do ImagePicker (`base64: true`).
 * Fallback: lê a URI (web / alguns nativos via fetch).
 */
export async function uploadShopImage(
  localUri: string,
  opts?: { kind?: MediaUploadKind; shopId?: string; base64?: string | null; mimeType?: string }
): Promise<MediaUploadResult> {
  const uri = (localUri || '').trim();
  if (!uri && !opts?.base64) return { ok: false, error: 'Imagem vazia.' };
  if (uri && isCloudMediaUrl(uri) && !opts?.base64) {
    return { ok: true, url: uri };
  }

  try {
    let base64 = (opts?.base64 || '').trim();
    let mimeType = (opts?.mimeType || '').trim() || 'image/jpeg';
    if (!base64) {
      if (!uri) return { ok: false, error: 'Imagem vazia.' };
      // No nativo sem FileReader global em alguns engines — tenta fetch+FileReader; se falhar, erro claro.
      if (Platform.OS !== 'web' && typeof FileReader === 'undefined') {
        return {
          ok: false,
          error: 'Não foi possível ler a foto. Atualize o app e tente de novo.',
        };
      }
      const decoded = await uriToBase64(uri);
      base64 = decoded.base64;
      mimeType = decoded.mimeType;
    }

    const token = await getPlatformToken();
    if (!token) {
      return { ok: false, error: 'Faça login de novo para enviar a foto.' };
    }

    const base = getApiBaseUrl().replace(/\/$/, '');
    const res = await fetch(`${base}/api/media/upload`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        dataBase64: base64,
        mimeType,
        kind: opts?.kind || 'image',
        shopId: opts?.shopId,
      }),
    });
    let json: any = null;
    try {
      json = await res.json();
    } catch {
      json = null;
    }
    if (!res.ok || !json?.ok || !json?.url) {
      return {
        ok: false,
        error: json?.message || `Upload falhou (HTTP ${res.status}).`,
      };
    }
    return { ok: true, url: String(json.url) };
  } catch (e: any) {
    return {
      ok: false,
      error: e?.message || 'Sem conexão com a API de mídia. Confira EXPO_PUBLIC_API_URL.',
    };
  }
}
