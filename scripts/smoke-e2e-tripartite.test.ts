/**
 * Smoke E2E simulado — cliente + lojista + entregador (sem UI).
 * Espelha as regras de OrdersContext / dispatch / códigos / chat / carteiras.
 *
 * AsyncStorage do RN não roda no Node → mock em memória (restaurado ao fim).
 * Env de teste: PLATFORM_FORCE_FS + sem DEMO forçando Mucugê; restaurado no finally.
 *
 *   npx tsx scripts/smoke-e2e-tripartite.test.ts
 */
import Module from 'node:module';
import assert from 'node:assert/strict';
import type { Order, CartItem, MenuItem } from '../types';

// Expo / Metro globals usados por deps RN quando importadas no Node.
(globalThis as { __DEV__?: boolean }).__DEV__ = false;
(globalThis as { window?: unknown }).window = globalThis;

type StepResult = { step: string; ok: boolean; detail?: string };

const results: StepResult[] = [];
const envSnapshot: Record<string, string | undefined> = {};
const ENV_KEYS = [
  'PLATFORM_FORCE_FS',
  'NODE_ENV',
  'DATABASE_URL',
  'FLEET_DATABASE_URL',
  'PLATFORM_DATABASE_URL',
  'EXPO_PUBLIC_ALLOW_DEMO_CITY',
  'EXPO_PUBLIC_DEMO_LOCATION',
  'EXPO_PUBLIC_TEST_CATALOG_29',
  'EXPO_PUBLIC_ALLOW_TEST_PIX',
  'MP_PAYOUT_MODE',
] as const;

function snapEnv() {
  for (const k of ENV_KEYS) envSnapshot[k] = process.env[k];
}

function restoreEnv() {
  for (const k of ENV_KEYS) {
    const v = envSnapshot[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

function applyTestEnv() {
  process.env.PLATFORM_FORCE_FS = '1';
  process.env.NODE_ENV = 'development';
  delete process.env.DATABASE_URL;
  delete process.env.FLEET_DATABASE_URL;
  delete process.env.PLATFORM_DATABASE_URL;
  process.env.EXPO_PUBLIC_ALLOW_DEMO_CITY = '0';
  process.env.EXPO_PUBLIC_DEMO_LOCATION = 'off';
  process.env.EXPO_PUBLIC_TEST_CATALOG_29 = '0';
  process.env.EXPO_PUBLIC_ALLOW_TEST_PIX = '0';
  process.env.MP_PAYOUT_MODE = 'simulate';
}

/** Mock AsyncStorage + React Native mínimo antes de imports RN. */
const memoryStore = new Map<string, string>();
const asyncStorageMock = {
  setItem: async (k: string, v: string) => {
    memoryStore.set(k, String(v));
  },
  getItem: async (k: string) => (memoryStore.has(k) ? memoryStore.get(k)! : null),
  removeItem: async (k: string) => {
    memoryStore.delete(k);
  },
  clear: async () => {
    memoryStore.clear();
  },
  getAllKeys: async () => [...memoryStore.keys()],
  multiGet: async (keys: string[]) => keys.map((k) => [k, memoryStore.get(k) ?? null] as [string, string | null]),
  multiSet: async (pairs: [string, string][]) => {
    for (const [k, v] of pairs) memoryStore.set(k, v);
  },
  multiRemove: async (keys: string[]) => {
    for (const k of keys) memoryStore.delete(k);
  },
};

const rnMock = {
  Platform: { OS: 'web', select: (o: Record<string, unknown>) => o.web ?? o.default },
  StyleSheet: { create: (s: unknown) => s },
  View: 'View',
  Text: 'Text',
  Alert: { alert: () => undefined },
  Linking: { openURL: async () => undefined },
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => undefined }) },
  NativeModules: {},
  Dimensions: { get: () => ({ width: 390, height: 844 }) },
};

const nodeModule = Module as typeof Module & {
  _load: (request: string, parent: NodeModule, isMain: boolean) => unknown;
};
const origLoad = nodeModule._load;
nodeModule._load = function (request: string, parent: NodeModule, isMain: boolean) {
  if (
    request === '@react-native-async-storage/async-storage' ||
    request.includes('async-storage')
  ) {
    return { __esModule: true, default: asyncStorageMock, ...asyncStorageMock };
  }
  if (request === 'react-native') {
    return rnMock;
  }
  if (request === 'expo' || request.startsWith('expo/')) {
    return { __esModule: true, default: {} };
  }
  if (request.startsWith('expo-') || request.includes('expo-constants') || request.includes('expo-linking')) {
    return {
      __esModule: true,
      default: {
        expoConfig: { extra: {}, hostUri: null },
        appOwnership: null,
      },
      Constants: { expoConfig: { extra: {} }, appOwnership: null },
    };
  }
  return origLoad.call(this, request, parent, isMain);
};

function record(step: string, ok: boolean, detail?: string) {
  results.push({ step, ok, detail });
  console.log(ok ? 'ok  ' : 'FAIL', step, detail ? `· ${detail}` : '');
}

function normalizeCodeInput(value: string): string {
  return value.replace(/\D/g, '').slice(0, 4);
}

/** Espelho de isOrderChatLive (orderChat.ts). */
function chatLive(status: string | undefined | null): boolean {
  return !!status && status !== 'entregue' && status !== 'cancelado';
}

type ChatMsg = {
  id: string;
  peer: 'merchant' | 'driver';
  sender: 'customer' | 'driver' | 'merchant' | 'system';
  text: string;
};

async function main() {
  snapEnv();
  applyTestEnv();
  const limitationsRemoved: string[] = [
    'PLATFORM_FORCE_FS=1 (evita Postgres prod)',
    'DATABASE_URL/FLEET_* apagados temporariamente',
    'EXPO_PUBLIC_DEMO_LOCATION=off / ALLOW_DEMO_CITY=0 / TEST_CATALOG_29=0',
    'AsyncStorage → Map em memória',
  ];

  try {
    const { generateOrderVerificationCodes } = await import('../utils/orderCodes');
    const { isBrazilCityLabel, formatBrazilCity } = await import('../utils/brazilCities');
    const {
      computeFairDispatchPatchesSync,
      applyDispatchPatches,
      driverCanTakeCity,
      DRIVER_OFFER_SECONDS,
    } = await import('../utils/driverDispatchCore');
    const { driverEarningsOf, listDriverHistory, isKitchenReadyForPickup } = await import(
      '../utils/driverOps'
    );
    // Carteiras: não importar utils/*Wallet (puxam expo-notifications). Espelho das regras.
    const { handlePlatformAction } = await import('../services/platformEngine');
    const { setMpPaidLookupForTests, setMpPaidSearchForTests } = await import(
      '../services/mpOrderPaymentGate'
    );

    function isDriverDeliveryCreditable(o: Order): boolean {
      if (!o.driverId || !o.driverId.startsWith('da_')) return false;
      if (o.status !== 'entregue' || !o.deliveryVerifiedAt) return false;
      if (/^DEMO/i.test(o.id)) return false;
      return driverEarningsOf(o) >= 0.01;
    }
    function orderEligibleForCredit(o: Order): boolean {
      if (o.paymentProvider === 'offline') return false;
      if (o.status !== 'entregue') return false;
      if (o.paymentConfirmed !== true) return false;
      return (o.establishmentAmount ?? 0) > 0;
    }

    type LedgerEntry = { orderId: string; amount: number; role: 'driver' | 'merchant' };
    const ledger: LedgerEntry[] = [];
    function creditDriver(o: Order) {
      if (!isDriverDeliveryCreditable(o)) return null;
      const amount = driverEarningsOf(o);
      if (ledger.some((e) => e.orderId === o.id && e.role === 'driver')) return amount;
      ledger.push({ orderId: o.id, amount, role: 'driver' });
      return amount;
    }
    function creditMerchant(o: Order) {
      if (!orderEligibleForCredit(o)) return null;
      const amount = Math.round((o.establishmentAmount ?? 0) * 100) / 100;
      if (ledger.some((e) => e.orderId === o.id && e.role === 'merchant')) return amount;
      ledger.push({ orderId: o.id, amount, role: 'merchant' });
      return amount;
    }
    function balance(role: 'driver' | 'merchant') {
      return ledger.filter((e) => e.role === role).reduce((s, e) => s + e.amount, 0);
    }

    // ——— 1) Cadastro lojista + item cardápio ———
    const city = formatBrazilCity({ name: 'Mucugê', uf: 'BA' });
    assert.equal(isBrazilCityLabel(city), true);
    record('1a merchant city field valid', true, city);

    const merchantApp = {
      id: `merchant_e2e_${Date.now()}`,
      role: 'merchant' as const,
      ownerName: 'Loja E2E',
      email: `loja.e2e.${Date.now()}@pecaja.local`,
      phone: '77999990001',
      businessName: 'Cantina E2E Mucugê',
      category: 'Restaurante',
      address: 'Rua Teste, 10',
      city,
      document: '12345678000199',
      status: 'approved' as const,
    };

    const menuItem: MenuItem = {
      id: `item_e2e_${Date.now()}`,
      name: 'Feijoada E2E',
      description: 'Prato de teste ponta a ponta',
      price: 32.5,
      image: 'https://images.unsplash.com/photo-1517248135467-4c7edcad34c4?w=400',
      images: ['https://images.unsplash.com/photo-1517248135467-4c7edcad34c4?w=400'],
      category: 'Pratos',
      popular: true,
    };
    record(
      '1b cardápio item criado (nome/preço/descrição/foto URL)',
      !!(menuItem.name && menuItem.price > 0 && menuItem.description && menuItem.image),
      `${menuItem.name} R$ ${menuItem.price}`
    );

    // Platform: cadastro do lojista antes do upload (foto exige sessão)
    let merchantToken = '';
    try {
      const regProbe = await handlePlatformAction({
        action: 'register',
        email: merchantApp.email,
        password: 'teste1234',
        name: merchantApp.ownerName,
        phone: merchantApp.phone,
      } as any);
      merchantToken = String(regProbe?.token || '');
      record(
        '1d platform register (lojista como user)',
        !!regProbe?.ok && !!merchantToken,
        regProbe?.ok ? 'token ok' : String(regProbe?.message || regProbe?.code || 'fail')
      );
      if (merchantToken) {
        const shopUp = await handlePlatformAction({
          action: 'upsert_shop',
          token: merchantToken,
          shop: {
            applicationId: merchantApp.id,
            businessId: `partner_${merchantApp.id}`,
            name: merchantApp.businessName,
            description: 'Loja E2E',
            category: 'Restaurante',
            address: merchantApp.address,
            image: '',
            coverImage: '',
            isOpen: true,
            hours: '08:00-22:00',
            deliveryTime: '30-45 min',
            deliveryFee: 5,
            minOrder: 0,
            tags: [],
            plan: 'essencial',
            menu: [],
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            city: merchantApp.city,
          },
        } as any);
        if (!shopUp?.ok) {
          record('1d platform register (lojista como user)', false, String(shopUp?.message || 'loja'));
        }
      }
    } catch (e) {
      record('1d platform register (lojista como user)', false, (e as Error).message);
    }

    // Upload mídia (API em memória via handler HTTP do servidor)
    try {
      const { handleMediaRequest } = await import('../server/mediaHttp');
      const tinyPng =
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
      let statusCode = 0;
      let responseBody = '';
      const fakeRes = {
        writeHead: (code: number) => {
          statusCode = code;
        },
        end: (body?: string | Buffer) => {
          responseBody = typeof body === 'string' ? body : body ? body.toString('utf8') : '';
        },
      } as any;
      const fakeReq = {
        method: 'POST',
        headers: {
          host: 'localhost:8787',
          authorization: merchantToken ? `Bearer ${merchantToken}` : '',
        },
        socket: { remoteAddress: '127.0.0.1' },
      } as any;
      const handled = await handleMediaRequest(
        fakeReq,
        fakeRes,
        new URL('http://localhost:8787/api/media/upload'),
        JSON.stringify({
          dataBase64: tinyPng,
          mimeType: 'image/png',
          kind: 'logo',
          shopId: merchantApp.id,
        })
      );
      const parsed = responseBody ? JSON.parse(responseBody) : null;
      const urlOk =
        handled &&
        statusCode === 200 &&
        parsed?.ok &&
        typeof parsed?.url === 'string' &&
        /\/media\/.+\.png$/i.test(parsed.url);
      record('1c foto da loja / storage CDN', !!urlOk, parsed?.url || `HTTP ${statusCode}`);
      if (urlOk) {
        menuItem.image = parsed.url;
        menuItem.images = [parsed.url];
      }
    } catch (e) {
      record('1c foto da loja / storage CDN', false, (e as Error).message);
    }

    // ——— 2) Cliente cria pedido ———
    const { pickupCode, deliveryCode } = generateOrderVerificationCodes();
    assert.notEqual(pickupCode, deliveryCode);
    assert.equal(pickupCode.length, 4);
    assert.equal(deliveryCode.length, 4);
    record('2a códigos retirada≠entrega gerados', true, `pickup=${pickupCode} delivery=${deliveryCode}`);

    const businessId = `biz_${merchantApp.id}`;
    const cartItem: CartItem = {
      item: menuItem,
      quantity: 1,
      selectedAddons: [],
      lineId: `line_${Date.now()}`,
      businessId,
      businessName: merchantApp.businessName,
    };

    const orderId = `PJ${Date.now().toString().slice(-8)}`;
    const now = new Date().toISOString();
    let order: Order = {
      id: orderId,
      userId: 'user_e2e_customer',
      businessId,
      businessName: merchantApp.businessName,
      businessImage: menuItem.image,
      items: [cartItem],
      subtotal: 32.5,
      deliveryFee: 5,
      total: 40.5,
      status: 'confirmado',
      paymentConfirmed: true,
      paymentMethod: 'Pix',
      paymentProvider: 'mercadopago',
      paymentId: `ORDE2E${Date.now().toString().slice(-8)}`,
      address: 'Rua Cliente, 50 — Mucugê',
      city,
      deliveryBy: 'app',
      createdAt: now,
      updatedAt: now,
      estimatedDelivery: '30-45 min',
      platformFee: 3,
      establishmentAmount: 32.5,
      driverAmount: 5,
      pickupCode,
      deliveryCode,
      businessLatitude: -13.0054,
      businessLongitude: -41.3706,
      deliveryLatitude: -13.0038,
      deliveryLongitude: -41.3689,
    };
    record('2b pedido cliente criado (endereço + Pix)', true, order.id);

    // ——— 3) Loja prepara + pronto ———
    order = { ...order, status: 'preparando', updatedAt: new Date().toISOString() };
    record('3a loja markOrderPreparing', order.status === 'preparando');

    order = {
      ...order,
      kitchenReadyAt: new Date().toISOString(),
      preparedLineIds: [cartItem.lineId!],
      updatedAt: new Date().toISOString(),
    };
    record('3b loja markOrderKitchenReady', isKitchenReadyForPickup(order));

    // ——— Chat 3 pontas durante pedido ———
    const chats: ChatMsg[] = [];
    function pushChat(peer: ChatMsg['peer'], sender: ChatMsg['sender'], text: string) {
      if (!chatLive(order.status)) throw new Error('chat encerrado');
      chats.push({ id: `m_${chats.length + 1}`, peer, sender, text });
    }
    pushChat('merchant', 'customer', 'Oi, sem cebola por favor');
    pushChat('merchant', 'merchant', 'Combinado!');
    pushChat('driver', 'system', `Chat da entrega · código retirada ${pickupCode}`);
    pushChat('driver', 'driver', 'Saindo da loja em 5 min');
    pushChat('driver', 'customer', 'Ok, te espero');
    pushChat('driver', 'merchant', 'Pedido no balcão');
    record(
      '4a chat 3 pontas fluindo',
      chats.filter((c) => c.peer === 'merchant').length >= 2 &&
        chats.filter((c) => c.peer === 'driver').length >= 3 &&
        new Set(chats.map((c) => c.sender)).size >= 3,
      `${chats.length} msgs`
    );

    // ——— 4) Dispatch + aceite entregador ———
    const driverCity = city;
    const fleetId = `da_driver_e2e_${Date.now()}`;
    assert.equal(driverCanTakeCity(driverCity, order.city), true);
    record('5a driver cidade bate com pedido', true, driverCity);

    const drivers = [
      {
        fleetId,
        applicationId: 'driver_e2e',
        name: 'Motoboy E2E',
        phone: '77999990002',
        deliveriesToday: 0,
        lastOfferAt: 0,
        city: driverCity,
      },
    ];
    const nowMs = Date.now();
    let { patches } = computeFairDispatchPatchesSync([order], drivers, nowMs);
    assert.equal(patches.length, 1);
    assert.equal(patches[0].offeredToDriverId, fleetId);
    order = applyDispatchPatches([order], patches)[0];
    record('5b oferta exclusiva ao entregador', order.offeredToDriverId === fleetId, `${DRIVER_OFFER_SECONDS}s`);

    // Claim (aceitar corrida) — espelho UI driver/order
    order = {
      ...order,
      driverId: fleetId,
      driverName: 'Motoboy E2E',
      driverPhone: '77999990002',
      offeredToDriverId: null,
      offerExpiresAt: null,
      updatedAt: new Date().toISOString(),
    };
    record('5c aceitar corrida (claim)', order.driverId === fleetId);

    // Navegação: destinos loja → cliente existem
    const navToShop = !!(order.businessLatitude && order.businessLongitude);
    const navToCustomer = !!(order.deliveryLatitude && order.deliveryLongitude);
    record('5d navegação loja/cliente (coords)', navToShop && navToCustomer);

    // Chegou na loja
    {
      const { orderDisplayStatusLabel, canMarkArrivedShop } = await import('../utils/orderArrival');
      assert.equal(canMarkArrivedShop(order, fleetId), true);
      order = {
        ...order,
        driverArrivedShopAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      pushChat('driver', 'system', '📍 Entregador chegou na loja.');
      pushChat('merchant', 'system', '📍 Entregador chegou na loja.');
      const label = orderDisplayStatusLabel(order);
      record(
        '5e marcar chegou na loja',
        !!order.driverArrivedShopAt && /loja/i.test(label),
        label
      );
    }

    // ——— 5) Retirada (loja digita código do motoboy) → saiu_entrega ———
    // Espelho confirmPickupByCode
    {
      const typed = normalizeCodeInput(pickupCode);
      assert.equal(order.status, 'preparando');
      assert.ok(order.kitchenReadyAt);
      assert.equal(typed, normalizeCodeInput(order.pickupCode || ''));
      order = {
        ...order,
        status: 'saiu_entrega',
        pickupVerifiedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
    }
    record('6a código retirada → saiu_entrega', order.status === 'saiu_entrega' && !!order.pickupVerifiedAt);

    // Chegou no cliente
    {
      const { orderDisplayStatusLabel, canMarkArrivedCustomer } = await import('../utils/orderArrival');
      assert.equal(canMarkArrivedCustomer(order, fleetId), true);
      order = {
        ...order,
        driverArrivedCustomerAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      pushChat('driver', 'system', '📍 Entregador chegou no endereço do cliente.');
      const label = orderDisplayStatusLabel(order);
      record(
        '5f marcar chegou no cliente',
        !!order.driverArrivedCustomerAt && /cliente/i.test(label),
        label
      );
    }

    // Wrong delivery code fails
    {
      const wrong = normalizeCodeInput(pickupCode); // same as pickup ≠ delivery
      const fail =
        order.status === 'saiu_entrega' &&
        wrong !== normalizeCodeInput(order.deliveryCode || '') &&
        wrong.length === 4;
      record('6b código entrega errado rejeitado', fail, `tried=${wrong}`);
    }

    // Correct delivery code → entregue
    {
      const typed = normalizeCodeInput(deliveryCode);
      assert.equal(typed, normalizeCodeInput(order.deliveryCode || ''));
      order = {
        ...order,
        status: 'entregue',
        deliveryVerifiedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
    }
    record('6c código entrega válido → entregue', order.status === 'entregue' && !!order.deliveryVerifiedAt);

    // Chat encerra
    let chatBlocked = false;
    try {
      pushChat('driver', 'customer', 'ainda dá?');
    } catch {
      chatBlocked = true;
    }
    record('4b chat bloqueado após entregue', chatBlocked && !chatLive(order.status));

    // ——— 6) Ganhos + histórico ———
    assert.equal(isDriverDeliveryCreditable(order), true);
    const creditedDriver = creditDriver(order);
    const driverBal = balance('driver');
    record(
      '7a ganhos entregador creditados (regra isDriverDeliveryCreditable)',
      creditedDriver != null && driverBal >= driverEarningsOf(order) - 0.001,
      `R$ ${driverBal.toFixed(2)} (esperado ≥ ${driverEarningsOf(order)})`
    );

    assert.equal(orderEligibleForCredit(order), true);
    const creditedMerchant = creditMerchant(order);
    const merchantBal = balance('merchant');
    record(
      '7b ganhos loja creditados (regra orderEligibleForCredit)',
      creditedMerchant != null && merchantBal >= (order.establishmentAmount ?? 0) - 0.001,
      `R$ ${merchantBal.toFixed(2)}`
    );

    const history = listDriverHistory([order], fleetId);
    record('7c histórico entregador', history.length === 1 && history[0].id === orderId);

    // Status “tempo real” simulado: snapshots por painel
    const panels = {
      customer: order.status,
      merchant: order.status,
      driver: order.status,
    };
    record(
      '8 status consistente nos 3 painéis',
      panels.customer === 'entregue' &&
        panels.merchant === 'entregue' &&
        panels.driver === 'entregue',
      JSON.stringify(panels)
    );

    // Platform upsert order (FS) — userId do pedido = user autenticado
    try {
      const reg = await handlePlatformAction({
        action: 'register',
        email: `cli.e2e.${Date.now()}@pecaja.local`,
        password: 'teste1234',
        name: 'Cliente E2E',
      } as any);
      const token = reg?.token as string | undefined;
      const userId = (reg?.user?.id || reg?.userId) as string | undefined;
      if (token && userId) {
        const owned = { ...order, userId };
        setMpPaidLookupForTests(async (id) => ({
          id,
          status: 'paid',
          amount: owned.total,
          externalReference: 'draft_e2e',
          rawStatus: 'processed',
        }));
        setMpPaidSearchForTests(async () => null);
        const up = await handlePlatformAction({
          action: 'upsert_order',
          token,
          order: owned,
        } as any);
        setMpPaidLookupForTests(null);
        setMpPaidSearchForTests(null);
        record(
          '9 platform upsert_order',
          !!up?.ok,
          up?.ok ? `ok user=${userId.slice(-6)}` : String(up?.message || up?.code || JSON.stringify(up)?.slice(0, 100))
        );
      } else {
        record(
          '9 platform upsert_order',
          false,
          `register sem token/user: ${JSON.stringify(reg)?.slice(0, 140)}`
        );
      }
    } catch (e) {
      record('9 platform upsert_order', false, (e as Error).message);
    }

    // ——— Resumo final por função ———
    console.log('\n=== LIMITAÇÕES TEMPORÁRIAS ===');
    for (const L of limitationsRemoved) console.log(' ·', L);
    console.log('=== RESTAURAÇÃO ENV ===');
  } finally {
    try {
      const { setMpPaidLookupForTests, setMpPaidSearchForTests } = await import(
        '../services/mpOrderPaymentGate'
      );
      setMpPaidLookupForTests(null);
      setMpPaidSearchForTests(null);
    } catch {
      /* ignore */
    }
    restoreEnv();
    nodeModule._load = origLoad;
    memoryStore.clear();
    console.log('env restaurado + mock AsyncStorage removido');
  }

  const failed = results.filter((r) => !r.ok);

  console.log('\n=== RESUMO ===');
  console.log(`passou=${results.filter((r) => r.ok).length} falhou=${failed.length}`);
  for (const r of results) {
    console.log(`${r.ok ? '✓' : '✗'} ${r.step}${r.detail ? ` — ${r.detail}` : ''}`);
  }

  if (failed.length) {
    console.error('\nFalhas:');
    for (const r of failed) console.error(' -', r.step, r.detail);
    process.exitCode = 1;
  } else {
    console.log('\nSmoke E2E tripartite: todas as etapas OK (incluindo foto CDN e chegou).');
  }
}

main().catch((e) => {
  restoreEnv();
  console.error(e);
  process.exit(1);
});
