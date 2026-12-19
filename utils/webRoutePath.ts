/**
 * Path SVG contínuo para o mapa web (estilo Uber/99).
 * Sem vértices/pontinhos — só `d` de <path>.
 */
export type RoutePixel = { x: number; y: number };

/** Converte pixels em atributo `d` de um path SVG (M/L contínuo). */
export function pathFromPixels(pixels: RoutePixel[]): string {
  if (pixels.length < 2) return '';
  return pixels
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(' ');
}

export type RoutePathLayers = {
  pastD: string;
  remainingHaloD: string;
  remainingBlueD: string;
};

/** Camadas de progresso: passado (cinza) + restante (halo + azul). */
export function buildRoutePathLayers(
  past: RoutePixel[],
  remaining: RoutePixel[]
): RoutePathLayers {
  return {
    pastD: pathFromPixels(past),
    remainingHaloD: pathFromPixels(remaining),
    remainingBlueD: pathFromPixels(remaining),
  };
}
