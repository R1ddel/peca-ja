/**
 * Reduz data/testCatalog29.ts a poucas lojas para teste de Pix.
 */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const file = path.join(root, 'data', 'testCatalog29.ts');
const raw = fs.readFileSync(file, 'utf8');
const m = raw.match(/export const TEST_SHOPS_29[^=]*=\s*(\[[\s\S]*\]);?\s*$/);
if (!m) {
  console.error('Não achei TEST_SHOPS_29');
  process.exit(1);
}
const shops = JSON.parse(m[1]);
const by = { restaurante: [], pizzaria: [], burger: [], dist: [] };
for (const s of shops) {
  const tags = (s.tags || []).join(' ').toLowerCase();
  if (s.category === 'distribuidora') by.dist.push(s);
  else if (tags.includes('pizzaria') || tags.includes('pizza')) by.pizzaria.push(s);
  else if (tags.includes('hambur') || tags.includes('burger')) by.burger.push(s);
  else by.restaurante.push(s);
}
const pick = [
  ...by.restaurante.slice(0, 2),
  ...by.pizzaria.slice(0, 2),
  ...by.burger.slice(0, 1),
  ...by.dist.slice(0, 1),
].map((s) => ({ ...s, isOpen: true, plan: 'destaque' }));

const body = `/**
 * CATÁLOGO DE TESTE PIX — poucas lojas (gitignored).
 * ENABLE=true liga no hosting mesmo sem .env.
 */
import type { MucugeShop } from '@/data/mucugeMerchants';

export const TEST_CATALOG_29_ENABLE = true as const;

export const TEST_SHOPS_29: MucugeShop[] = ${JSON.stringify(pick, null, 2)};
`;
fs.writeFileSync(file, body);
console.log(
  'ok',
  pick.length,
  pick.map((s) => `${s.name} (${s.products.length} itens)`).join(' | ')
);
