/**
 * URLs do Google Maps para iframe dentro do Peça Já (sem API key).
 * Visual = Maps; navegação fica no app, sem deep link externo.
 */

export type MapPoint = { latitude: number; longitude: number };

function ll(p: MapPoint): string {
  return `${Number(p.latitude).toFixed(6)},${Number(p.longitude).toFixed(6)}`;
}

function mid(a: MapPoint, b: MapPoint): MapPoint {
  return {
    latitude: (a.latitude + b.latitude) / 2,
    longitude: (a.longitude + b.longitude) / 2,
  };
}

function roughlySame(a: MapPoint, b: MapPoint, eps = 0.00025): boolean {
  return (
    Math.abs(a.latitude - b.latitude) < eps &&
    Math.abs(a.longitude - b.longitude) < eps
  );
}

/** Mapa embutido centrado no pin (estilo Maps). */
export function googleMapsEmbedUrl(
  point: MapPoint,
  opts?: { zoom?: number; label?: string }
): string {
  const zoom = opts?.zoom ?? 16;
  const label = (opts?.label || 'Peça Já').trim();
  const q = encodeURIComponent(`${label}@${ll(point)}`);
  return (
    `https://maps.google.com/maps?q=${q}` +
    `&ll=${ll(point)}&z=${zoom}&hl=pt-BR&ie=UTF8&t=m&output=embed`
  );
}

/**
 * Rota embutida origem → destino (painel de direções do Maps).
 * Se origem ≈ destino, cai no pin único com zoom alto.
 */
export function googleMapsEmbedDirectionsUrl(
  from: MapPoint,
  to: MapPoint,
  opts?: { label?: string; zoom?: number }
): string {
  if (roughlySame(from, to)) {
    return googleMapsEmbedUrl(to, {
      zoom: opts?.zoom ?? 17,
      label: opts?.label || 'Destino',
    });
  }

  const destLabel = encodeURIComponent(opts?.label || 'Destino');
  const center = mid(from, to);
  // Zoom dinâmico: rotas longas (GPS longe) precisam de zoom baixo, senão só aparece um pontinho.
  const span = Math.max(
    Math.abs(from.latitude - to.latitude),
    Math.abs(from.longitude - to.longitude)
  );
  let autoZoom = 14;
  if (span > 8) autoZoom = 5;
  else if (span > 3) autoZoom = 7;
  else if (span > 1) autoZoom = 9;
  else if (span > 0.35) autoZoom = 11;
  else if (span > 0.12) autoZoom = 13;
  const zoom = opts?.zoom ?? autoZoom;

  return (
    `https://maps.google.com/maps` +
    `?saddr=${ll(from)}` +
    `&daddr=${ll(to)}+(${destLabel})` +
    `&ll=${ll(center)}` +
    `&z=${zoom}` +
    `&dirflg=d` +
    `&hl=pt-BR` +
    `&ie=UTF8` +
    `&t=m` +
    `&output=embed`
  );
}
