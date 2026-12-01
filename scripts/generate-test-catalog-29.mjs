/**
 * Gera data/testCatalog29.ts — catálogo local de teste (não vai pro git).
 * Uso: node scripts/generate-test-catalog-29.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, 'data', 'testCatalog29.ts');

const u = (id) =>
  `https://images.unsplash.com/${id}?auto=format&fit=crop&w=600&h=450&q=80`;

const PHOTOS = {
  pizza: [
    'photo-1513104890138-7c749659a591',
    'photo-1574071318508-1cdbab80d002',
    'photo-1628840042765-356cda07504e',
    'photo-1565299624946-b28f40a0ae38',
    'photo-1594007654729-407eedc4be65',
    'photo-1604382354936-07c5d9983bd3',
  ],
  burger: [
    'photo-1568901347635-c0230a490990',
    'photo-1550547660-d9450f859349',
    'photo-1571091718767-18b5b1457add',
    'photo-1594212699903-ec8a3eca50f5',
    'photo-1553979459-d2229ba7433b',
    'photo-1586190848861-99aa4a171e90',
  ],
  prato: [
    'photo-1546069901-ba9599a7e63c',
    'photo-1504674900247-0877df9cc836',
    'photo-1467003909585-2f8a72700288',
    'photo-1432139509613-5c4255815697',
    'photo-1608039829572-7854f8c4ebd4',
    'photo-1414235077428-338989a2e8c0',
  ],
  bebida: [
    'photo-1608270586620-248524c67de9',
    'photo-1569529463441-c963b3b55005',
    'photo-1510812431401-41d2bd2722f3',
    'photo-1558618666-fcd25c85cd64',
    'photo-1548839140-29a7492991a9',
    'photo-1622483767028-3ff66e4bb782',
  ],
  sobremesa: [
    'photo-1578985545062-69928b1d9587',
    'photo-1587314168485-3236d6710814',
    'photo-1606313564200-e75d5e30476c',
  ],
  storeRest: [
    'photo-1517248135467-4c7edcad34c4',
    'photo-1555396273-367ea4eb4db5',
    'photo-1414235077428-338989a2e8c0',
  ],
  storePizza: [
    'photo-1579751626657-72bc17010498',
    'photo-1595707653226-bcbb4ba7e0d2',
  ],
  storeBurger: [
    'photo-1559339352-11d035aa65de',
    'photo-1466978913421-dad2ebd01d17',
  ],
  storeDist: [
    'photo-1608270586620-248524c67de9',
    'photo-1510812431401-41d2bd2722f3',
  ],
};

function pick(pool, i) {
  return u(pool[i % pool.length]);
}

function productsFrom(defs, photoPool) {
  return defs.map((d, i) => ({
    ...d,
    image: pick(photoPool, i),
  }));
}

const PIZZA_MENU = productsFrom(
  [
    { name: 'Mussarela', description: 'Molho, mussarela e orégano', price: 42.9, category: 'Pizzas', popular: true },
    { name: 'Calabresa', description: 'Calabresa, cebola e azeitona', price: 46.9, category: 'Pizzas', popular: true },
    { name: 'Frango Catupiry', description: 'Frango desfiado e catupiry', price: 49.9, category: 'Pizzas', popular: true },
    { name: 'Portuguesa', description: 'Presunto, ovo, cebola e ervilha', price: 52.9, category: 'Pizzas' },
    { name: 'Quatro Queijos', description: 'Mussarela, provolone, parmesão e gorgonzola', price: 54.9, category: 'Pizzas' },
    { name: 'Margherita', description: 'Tomate, manjericão e mussarela', price: 48.9, category: 'Pizzas' },
    { name: 'Pepperoni', description: 'Pepperoni e mussarela', price: 56.9, category: 'Pizzas' },
    { name: 'Bacon', description: 'Bacon crocante e cheddar', price: 53.9, category: 'Pizzas' },
    { name: 'Vegetariana', description: 'Legumes grelhados e mussarela', price: 49.9, category: 'Pizzas' },
    { name: 'Atum', description: 'Atum, cebola e azeitona', price: 51.9, category: 'Pizzas' },
    { name: 'Chocolate', description: 'Chocolate ao leite derretido', price: 44.9, category: 'Doces' },
    { name: 'Romeu e Julieta', description: 'Goiabada e queijo', price: 45.9, category: 'Doces' },
    { name: 'Banana Canela', description: 'Banana, canela e leite condensado', price: 43.9, category: 'Doces' },
    { name: 'Brotinho Mussarela', description: 'Individual', price: 24.9, category: 'Pizzas' },
    { name: 'Brotinho Calabresa', description: 'Individual', price: 26.9, category: 'Pizzas' },
    { name: 'Refrigerante 2L', description: 'Coca, Guaraná ou Fanta', price: 12.9, category: 'Bebidas', popular: true },
    { name: 'Refrigerante Lata', description: '350ml gelado', price: 6.9, category: 'Bebidas' },
    { name: 'Suco Natural 500ml', description: 'Laranja ou limão', price: 9.9, category: 'Bebidas' },
    { name: 'Água 500ml', description: 'Sem gás', price: 3.9, category: 'Bebidas' },
    { name: 'Cerveja Long Neck', description: 'Gelada', price: 9.9, category: 'Bebidas' },
    { name: 'Combo Família 2 Grandes', description: '2 pizzas grandes + refrigerante 2L', price: 99.9, category: 'Combos', popular: true, promo: 89.9 },
    { name: 'Borda Catupiry', description: 'Adicional de borda recheada', price: 12.9, category: 'Extras' },
  ],
  PHOTOS.pizza
);

const BURGER_MENU = productsFrom(
  [
    { name: 'Clássico', description: '160g, queijo, alface e tomate', price: 28.9, category: 'Burgers', popular: true },
    { name: 'Cheddar Bacon', description: 'Cheddar, bacon e maionese da casa', price: 34.9, category: 'Burgers', popular: true },
    { name: 'Smash Duplo', description: 'Duas carnes smash e cheddar', price: 36.9, category: 'Burgers', popular: true },
    { name: 'Chicken Crispy', description: 'Frango empanado crocante', price: 31.9, category: 'Burgers' },
    { name: 'Barbecue', description: 'Molho BBQ, onion e cheddar', price: 35.9, category: 'Burgers' },
    { name: 'Vegetariano', description: 'Hambúrguer de grão-de-bico', price: 29.9, category: 'Burgers' },
    { name: 'Triple Smash', description: 'Três carnes e queijo', price: 42.9, category: 'Burgers' },
    { name: 'Picanha Burger', description: 'Blend de picanha 180g', price: 39.9, category: 'Burgers' },
    { name: 'Hot Dog Tradicional', description: 'Salsicha, molho e batata palha', price: 18.9, category: 'Hot Dogs' },
    { name: 'Hot Dog Especial', description: 'Bacon, cheddar e milho', price: 22.9, category: 'Hot Dogs' },
    { name: 'Batata Frita', description: 'Porção média', price: 14.9, category: 'Acompanhamentos', popular: true },
    { name: 'Batata Cheddar Bacon', description: 'Coberta e crocante', price: 22.9, category: 'Acompanhamentos' },
    { name: 'Onion Rings', description: 'Anéis empanados', price: 16.9, category: 'Acompanhamentos' },
    { name: 'Nuggets (8un)', description: 'Com molho', price: 17.9, category: 'Acompanhamentos' },
    { name: 'Milkshake Chocolate', description: '400ml', price: 16.9, category: 'Bebidas', popular: true },
    { name: 'Milkshake Morango', description: '400ml', price: 16.9, category: 'Bebidas' },
    { name: 'Refrigerante Lata', description: '350ml', price: 6.9, category: 'Bebidas' },
    { name: 'Suco Natural', description: '500ml', price: 9.9, category: 'Bebidas' },
    { name: 'Água 500ml', description: 'Sem gás', price: 3.9, category: 'Bebidas' },
    { name: 'Combo Smash + Batata + Refri', description: 'Combo completo', price: 44.9, category: 'Combos', popular: true, promo: 39.9 },
    { name: 'Brownie', description: 'Fatia de chocolate', price: 12.9, category: 'Sobremesas' },
    { name: 'Sundae', description: 'Sorvete com calda', price: 11.9, category: 'Sobremesas' },
  ],
  PHOTOS.burger
);

const REST_MENU = productsFrom(
  [
    { name: 'PF Executivo', description: 'Arroz, feijão, carne, salada e fritas', price: 28.9, category: 'Pratos', popular: true },
    { name: 'Feijoada Completa', description: 'Com farofa, couve e laranja', price: 36.9, category: 'Pratos', popular: true },
    { name: 'Strogonoff de Frango', description: 'Arroz e batata palha', price: 32.9, category: 'Pratos', popular: true },
    { name: 'Bife à Parmegiana', description: 'Filé, molho e queijo', price: 39.9, category: 'Pratos' },
    { name: 'Filé de Frango Grelhado', description: 'Com legumes', price: 29.9, category: 'Pratos' },
    { name: 'Lasanha Bolonhesa', description: 'Queijo gratinado', price: 34.9, category: 'Massas' },
    { name: 'Espaguete Alho e Óleo', description: 'Massa al dente', price: 26.9, category: 'Massas' },
    { name: 'Nhoque ao Sugo', description: 'Molho de tomate caseiro', price: 27.9, category: 'Massas' },
    { name: 'Risoto de Camarão', description: 'Cremoso', price: 48.9, category: 'Pratos' },
    { name: 'Yakissoba de Carne', description: 'Legumes e molho oriental', price: 33.9, category: 'Pratos' },
    { name: 'Salada Caesar', description: 'Com croutons', price: 24.9, category: 'Saladas' },
    { name: 'Salada Tropical', description: 'Folhas e frutas', price: 22.9, category: 'Saladas' },
    { name: 'Porção de Pastéis (6un)', description: 'Carne e queijo', price: 24.9, category: 'Entradas' },
    { name: 'Coxinha (4un)', description: 'Frango com catupiry', price: 18.9, category: 'Entradas' },
    { name: 'Pudim de Leite', description: 'Calda de caramelo', price: 12.9, category: 'Sobremesas', popular: true },
    { name: 'Brownie com Sorvete', description: 'Chocolate', price: 18.9, category: 'Sobremesas' },
    { name: 'Açaí 500ml', description: 'Granola e banana', price: 21.9, category: 'Sobremesas' },
    { name: 'Suco Natural 500ml', description: 'Vários sabores', price: 9.9, category: 'Bebidas', popular: true },
    { name: 'Refrigerante Lata', description: '350ml', price: 6.9, category: 'Bebidas' },
    { name: 'Refrigerante 2L', description: 'Para mesa', price: 12.9, category: 'Bebidas' },
    { name: 'Água 500ml', description: 'Sem gás', price: 3.9, category: 'Bebidas' },
    { name: 'Cerveja Long Neck', description: 'Gelada', price: 9.9, category: 'Bebidas' },
    { name: 'Combo Família', description: '4 pratos + refri 2L', price: 119.9, category: 'Combos', popular: true, promo: 99.9 },
  ],
  [...PHOTOS.prato, ...PHOTOS.sobremesa]
);

const DIST_MENU = productsFrom(
  [
    { name: 'Cerveja Long Neck (6un)', description: 'Pack 355ml', price: 29.9, category: 'Cervejas', popular: true },
    { name: 'Cerveja Lata 350ml (12un)', description: 'Caixa', price: 36.9, category: 'Cervejas', popular: true },
    { name: 'Cerveja 600ml (6un)', description: 'Garrafa', price: 34.9, category: 'Cervejas' },
    { name: 'Cerveja IPA 473ml (6un)', description: 'Artesanal', price: 49.9, category: 'Cervejas' },
    { name: 'Refrigerante 2L (6un)', description: 'Mix de sabores', price: 48.9, category: 'Refrigerantes' },
    { name: 'Refrigerante Lata (12un)', description: 'Pack', price: 32.9, category: 'Refrigerantes', popular: true },
    { name: 'Água 1,5L (12un)', description: 'Sem gás', price: 18.9, category: 'Águas' },
    { name: 'Água com Gás 500ml (12un)', description: 'Pack', price: 28.9, category: 'Águas' },
    { name: 'Energético 250ml (6un)', description: 'Pack', price: 34.9, category: 'Energéticos', promo: 29.9 },
    { name: 'Energético 473ml (4un)', description: 'Lata grande', price: 27.9, category: 'Energéticos' },
    { name: 'Suco de Uva 1L (6un)', description: 'Integral', price: 69.9, category: 'Sucos' },
    { name: 'Suco de Laranja 1L (6un)', description: 'Néctar', price: 42.9, category: 'Sucos' },
    { name: 'Vinho Tinto 750ml', description: 'Seleção da casa', price: 39.9, category: 'Vinhos', popular: true },
    { name: 'Vinho Branco 750ml', description: 'Suave', price: 34.9, category: 'Vinhos' },
    { name: 'Espumante Brut 750ml', description: 'Celebração', price: 54.9, category: 'Vinhos' },
    { name: 'Whisky 1L', description: 'Blended', price: 99.9, category: 'Destilados' },
    { name: 'Vodka 1L', description: 'Premium', price: 69.9, category: 'Destilados' },
    { name: 'Gin 750ml', description: 'Botânicos', price: 89.9, category: 'Destilados' },
    { name: 'Gelo 5kg', description: 'Saco para festa', price: 12.9, category: 'Extras' },
    { name: 'Copos Descartáveis (50un)', description: '300ml', price: 9.9, category: 'Extras' },
    { name: 'Isotônico 500ml (6un)', description: 'Mix', price: 29.9, category: 'Isotônicos' },
    { name: 'Chá Gelado 1,5L (6un)', description: 'Limão e pêssego', price: 39.9, category: 'Chás' },
  ],
  PHOTOS.bebida
);

function shop(name, description, category, tags, products, i, storePool) {
  return {
    name,
    description,
    category,
    tags,
    plan: i % 3 === 0 ? 'destaque' : i % 2 === 0 ? 'alta' : 'rua',
    isOpen: true,
    rating: Math.round((4.3 + (i % 7) * 0.1) * 10) / 10,
    reviewCount: 60 + i * 17,
    distanceKm: 0.4 + (i % 12) * 0.18,
    deliveryTime: `${20 + (i % 5) * 5}-${35 + (i % 5) * 5} min`,
    image: pick(storePool, i),
    coverImage: pick(storePool, i + 1),
    products,
  };
}

const shops = [];

const restaurantes = [
  ['Cantina do Morro', 'Comida caseira da Chapada'],
  ['Fogão de Lenha Mucugê', 'Pratos regionais e PF'],
  ['Tempero da Serra', 'Almoço executivo e jantar'],
  ['Casa do Garimpo', 'Culinária baiana contemporânea'],
  ['Quintal Diamantino', 'Pratos generosos e sobremesas'],
  ['Sabor da Estrada Real', 'Tradicional e familiar'],
  ['Cozinha do Vale', 'Menu diário e massas'],
  ['Portal Gourmet', 'Pratos elaborados e risotos'],
];
restaurantes.forEach(([name, desc], i) => {
  shops.push(
    shop(name, desc, 'restaurante', ['Restaurante', 'Teste'], REST_MENU, i, PHOTOS.storeRest)
  );
});

const pizzarias = [
  ['Pizza do Fogo', 'Forno a lenha'],
  ['Pizzaria Diamante', 'Massas finas'],
  ['Forneria Chapada', 'Tradicional e doce'],
  ['Pizza & Cia Mucugê', 'Delivery rápido'],
  ['La Piazza Local', 'Italiana leve'],
  ['Brotinho Express', 'Individuais e combos'],
  ['Napolitana da Serra', 'Bordas recheadas'],
];
pizzarias.forEach(([name, desc], i) => {
  shops.push(
    shop(name, desc, 'restaurante', ['Pizzaria', 'Pizza', 'Teste'], PIZZA_MENU, i + 10, PHOTOS.storePizza)
  );
});

const burgers = [
  ['Smash Mucugê', 'Smash e batata'],
  ['Burger da Chapada', 'Blend artesanal'],
  ['Dog & Burger Hub', 'Lanches e hot dog'],
  ['Green Burger Lab', 'Clássicos e veggie'],
  ['Bacon House', 'Bacon e cheddar'],
  ['Picanha Burger Spot', 'Carnes premium'],
  ['Combo Lanches Já', 'Combos e milkshake'],
];
burgers.forEach(([name, desc], i) => {
  shops.push(
    shop(name, desc, 'restaurante', ['Hamburgueria', 'Burger', 'Teste'], BURGER_MENU, i + 20, PHOTOS.storeBurger)
  );
});

const dists = [
  ['Depósito Gelado Mucugê', 'Cervejas e refrigerantes'],
  ['Adega da Serra', 'Vinhos e destilados'],
  ['Distribuidora Portal', 'Atacado de bebidas'],
  ['Geladas da Chapada', 'Packs e gelo'],
  ['Bebidas Express Mucugê', 'Delivery de drinks'],
  ['Atacado Diamantino', 'Caixas fechadas'],
  ['Distribuidora Vale Gelado', 'Festas e eventos'],
];
dists.forEach(([name, desc], i) => {
  shops.push(
    shop(name, desc, 'distribuidora', ['Bebidas', 'Distribuidora', 'Teste'], DIST_MENU, i + 30, PHOTOS.storeDist)
  );
});

if (shops.length !== 29) {
  console.error('Esperado 29 lojas, veio', shops.length);
  process.exit(1);
}

for (const s of shops) {
  if (!s.products || s.products.length < 20) {
    console.error(s.name, 'tem menos de 20 itens');
    process.exit(1);
  }
}

const body = `/**
 * CATÁLOGO DE TESTE — 29 lojas ativas (não versionar).
 * Gerado por scripts/generate-test-catalog-29.mjs
 * ENABLE=true liga o pack sem depender só do .env (export web).
 */
import type { MucugeShop } from '@/data/mucugeMerchants';

export const TEST_CATALOG_29_ENABLE = true as const;

export const TEST_SHOPS_29: MucugeShop[] = ${JSON.stringify(shops, null, 2)};
`;

fs.writeFileSync(out, body, 'utf8');
console.log('Wrote', out, 'shops=', shops.length);
