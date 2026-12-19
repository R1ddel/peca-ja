/**
 * Enquadramento da foto da loja: a imagem cobre o quadro, o usuário arrasta/aproxima,
 * e o recorte vira o retângulo em pixels da foto original.
 */

export type CropRect = {
  originX: number;
  originY: number;
  width: number;
  height: number;
};

export type CropView = {
  imageWidth: number;
  imageHeight: number;
  frameWidth: number;
  frameHeight: number;
  zoom: number;
  panX: number;
  panY: number;
};

export function coverScale(view: Pick<CropView, 'imageWidth' | 'imageHeight' | 'frameWidth' | 'frameHeight'>): number {
  if (view.imageWidth <= 0 || view.imageHeight <= 0 || view.frameWidth <= 0 || view.frameHeight <= 0) {
    return 1;
  }
  return Math.max(view.frameWidth / view.imageWidth, view.frameHeight / view.imageHeight);
}

export function displayedSize(view: CropView): { width: number; height: number; scale: number } {
  const scale = coverScale(view) * Math.max(1, view.zoom);
  return {
    scale,
    width: view.imageWidth * scale,
    height: view.imageHeight * scale,
  };
}

export function clampPan(view: CropView): { panX: number; panY: number } {
  const shown = displayedSize(view);
  const maxX = Math.max(0, (shown.width - view.frameWidth) / 2);
  const maxY = Math.max(0, (shown.height - view.frameHeight) / 2);
  return {
    panX: Math.min(maxX, Math.max(-maxX, view.panX)),
    panY: Math.min(maxY, Math.max(-maxY, view.panY)),
  };
}

export function imageOffset(view: CropView): { left: number; top: number } {
  const shown = displayedSize(view);
  const pan = clampPan(view);
  return {
    left: (view.frameWidth - shown.width) / 2 + pan.panX,
    top: (view.frameHeight - shown.height) / 2 + pan.panY,
  };
}

export function cropRectFromView(view: CropView): CropRect {
  const shown = displayedSize(view);
  const offset = imageOffset(view);
  const originX = clamp((-offset.left) / shown.scale, 0, Math.max(0, view.imageWidth - 1));
  const originY = clamp((-offset.top) / shown.scale, 0, Math.max(0, view.imageHeight - 1));
  const width = clamp(view.frameWidth / shown.scale, 1, view.imageWidth - originX);
  const height = clamp(view.frameHeight / shown.scale, 1, view.imageHeight - originY);
  return {
    originX: Math.round(originX),
    originY: Math.round(originY),
    width: Math.max(1, Math.round(width)),
    height: Math.max(1, Math.round(height)),
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

async function fetchWithTimeout(uri: string, ms = 12000): Promise<Response> {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), ms) : null;
  try {
    return await fetch(uri, ctrl ? { signal: ctrl.signal } : undefined);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error('Falha ao ler a foto.'));
    reader.readAsDataURL(blob);
  });
}

async function fetchToDataUri(uri: string): Promise<string> {
  const res = await fetchWithTimeout(uri);
  if (!res.ok) throw new Error('Não foi possível abrir a foto salva.');
  const blob = await res.blob();
  const mime = blob.type || 'image/jpeg';
  const base64 = await blobToBase64(blob);
  return `data:${mime};base64,${base64}`;
}

/** Web: desenha a foto num canvas quando o fetch é bloqueado. */
async function canvasToDataUri(uri: string): Promise<string> {
  if (typeof document === 'undefined') throw new Error('Canvas indisponível.');
  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new window.Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Não foi possível abrir a foto salva.'));
    img.src = uri;
  });
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth || image.width;
  canvas.height = image.naturalHeight || image.height;
  if (!canvas.width || !canvas.height) throw new Error('Não foi possível medir a foto.');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Não foi possível abrir a foto salva.');
  ctx.drawImage(image, 0, 0);
  return canvas.toDataURL('image/jpeg', 0.92);
}

export async function uriToDataUri(uri: string): Promise<string> {
  const source = (uri || '').trim();
  if (!source) throw new Error('Foto vazia.');
  if (source.startsWith('data:')) return source;

  try {
    return await fetchToDataUri(source);
  } catch {
    if (typeof document !== 'undefined') {
      return canvasToDataUri(source);
    }
    throw new Error('Não foi possível abrir a foto salva.');
  }
}
