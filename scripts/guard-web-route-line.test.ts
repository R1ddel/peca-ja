/**
 * Blindagem: a rota web NÃO pode voltar ao desenho pontilhado/segmentado.
 * Roda com: npx tsx scripts/guard-web-route-line.test.ts
 * (também: npm run map:guard)
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildRoutePathLayers,
  pathFromPixels,
} from '../utils/webRoutePath';
import { smoothRouteForDisplay } from '../utils/driverRoute';

const root = join(__dirname, '..');
const webTileMapSrc = readFileSync(
  join(root, 'components', 'WebTileMap.tsx'),
  'utf8'
);

// --- Fonte do WebTileMap: proibições ---
const forbidden: Array<{ label: string; re: RegExp }> = [
  {
    label: 'import react-native-svg (falha silenciosa no Expo web)',
    re: /from\s+['"]react-native-svg['"]/,
  },
  {
    label: 'import Svg/Path de react-native-svg',
    re: /import\s+Svg\b|,\s*\{\s*Path\s*\}\s*from\s+['"]react-native-svg['"]/,
  },
  {
    label: 'dots nos vértices da rota (route-dot)',
    re: /route-dot/,
  },
  {
    label: 'comentário/código do desenho antigo por segmentos',
    re: /Rota traçada:\s*segmentos/,
  },
  {
    label: 'Views rotacionadas por segmento (atan2 + rotate)',
    re: /Math\.atan2[\s\S]{0,120}rotate:\s*`\$\{angle\}deg`/,
  },
  {
    label: 'loop clássico routePixels.slice(1).map de segmentos',
    re: /routePixels\.slice\(1\)\.map/,
  },
];

for (const rule of forbidden) {
  assert.equal(
    rule.re.test(webTileMapSrc),
    false,
    `REGRESSÃO no WebTileMap: ${rule.label}`
  );
}

// --- Obrigações ---
assert.match(
  webTileMapSrc,
  /createElement\(\s*['"]svg['"]/,
  'WebTileMap deve criar <svg> DOM nativo com createElement'
);
assert.match(
  webTileMapSrc,
  /createElement\(\s*['"]path['"]/,
  'WebTileMap deve criar <path> DOM nativo com createElement'
);
assert.match(
  webTileMapSrc,
  /buildRoutePathLayers/,
  'WebTileMap deve usar buildRoutePathLayers (path contínuo)'
);
assert.match(
  webTileMapSrc,
  /OBRIGATÓRIO na web/,
  'WebTileMap deve documentar por que SVG DOM é obrigatório'
);

// --- Path contínuo (sem dash) ---
const d = pathFromPixels([
  { x: 0, y: 0 },
  { x: 10, y: 0 },
  { x: 20, y: 5 },
]);
assert.ok(d.startsWith('M'), 'path deve começar com M');
assert.ok(d.includes(' L'), 'path contínuo usa L (não pontos soltos)');
assert.equal(d.includes('Z'), false);

const layers = buildRoutePathLayers(
  [
    { x: 0, y: 0 },
    { x: 5, y: 0 },
  ],
  [
    { x: 5, y: 0 },
    { x: 15, y: 0 },
  ]
);
assert.ok(layers.pastD.length > 0);
assert.ok(layers.remainingBlueD.length > 0);
assert.equal(layers.remainingHaloD, layers.remainingBlueD);

// --- Douglas–Peucker disponível ---
const dense = Array.from({ length: 80 }, (_, i) => ({
  latitude: -13 + i * 0.0001,
  longitude: -41 + i * 0.00005,
}));
const smooth = smoothRouteForDisplay(dense, 48);
assert.ok(smooth.length >= 2);
assert.ok(smooth.length <= dense.length);

console.log('guard-web-route-line: OK');
