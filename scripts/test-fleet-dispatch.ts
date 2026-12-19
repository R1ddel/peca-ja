/**
 * Teste de hardening da fila justa (claim atômico / multi-driver).
 * Rode: npx --yes tsx scripts/test-fleet-dispatch.ts
 */
import type { Order } from '../types';
import {
  applyDispatchPatches,
  canDriverClaimRide,
  computeFairDispatchPatchesSync,
  DRIVER_OFFER_SECONDS,
  isBroadcastOffer,
  isOfferActive,
  listBroadcastJobs,
  type DriverCandidate,
} from '../utils/driverDispatchCore';

function kitchenReady(id: string, minsAgo = 5, city = 'Mucugê — BA'): Order {
  const now = Date.now();
  return {
    id,
    userId: 'u1',
    businessId: 'b1',
    businessName: 'Loja Teste',
    items: [],
    subtotal: 40,
    deliveryFee: 8,
    discount: 0,
    total: 48,
    status: 'preparando',
    address: 'Rua A, 1',
    city,
    paymentMethod: 'pix',
    createdAt: new Date(now - minsAgo * 60_000).toISOString(),
    updatedAt: new Date(now - minsAgo * 60_000).toISOString(),
    estimatedDelivery: new Date(now + 30 * 60_000).toISOString(),
    paymentConfirmed: true,
    kitchenReadyAt: new Date(now - minsAgo * 60_000).toISOString(),
  };
}

function assert(cond: boolean, msg: string) {
  if (!cond) throw new Error(`FAIL: ${msg}`);
  console.log(`OK · ${msg}`);
}

function main() {
  const now = Date.now();
  const city = 'Mucugê — BA';
  const drivers: DriverCandidate[] = [
    {
      fleetId: 'da_a',
      applicationId: 'a',
      name: 'Ana',
      phone: '1',
      deliveriesToday: 0,
      lastOfferAt: 0,
      city,
    },
    {
      fleetId: 'da_b',
      applicationId: 'b',
      name: 'Bia',
      phone: '2',
      deliveriesToday: 2,
      lastOfferAt: 0,
      city,
    },
    {
      fleetId: 'da_c',
      applicationId: 'c',
      name: 'Cris',
      phone: '3',
      deliveriesToday: 1,
      lastOfferAt: 100,
      city,
    },
  ];

  const orders = [
    kitchenReady('o1', 10),
    kitchenReady('o2', 8),
    kitchenReady('o3', 6),
  ];

  const { patches, offeredFleetIds } = computeFairDispatchPatchesSync(
    orders,
    drivers,
    now
  );
  assert(patches.length === 3, 'fase 1: 3 ofertas exclusivas em paralelo');
  assert(offeredFleetIds.length === 3, 'fase 1: 3 motoboys distintos receberam oferta');
  assert(
    new Set(patches.map((p) => p.offeredToDriverId)).size === 3,
    'sem oferta duplicada no mesmo driver'
  );
  assert(
    patches.find((p) => p.orderId === 'o1')?.offeredToDriverId === 'da_a',
    'pedido mais antigo vai para quem tem menos entregas'
  );
  assert(
    patches.every((p) => !p.offerOpenAt),
    'fase 1 ainda não abre a corrida para a cidade'
  );

  let next = applyDispatchPatches(orders, patches);
  const offer = next.find((o) => o.id === 'o1')!;
  assert(isOfferActive(offer, now), 'oferta exclusiva ativa agora');
  assert(
    !isOfferActive(offer, now + (DRIVER_OFFER_SECONDS + 1) * 1000),
    'oferta exclusiva expira após 45s'
  );
  assert(!isBroadcastOffer(offer, now), 'antes de 45s a corrida não está aberta');
  assert(
    canDriverClaimRide(offer, 'da_a', city, now).ok,
    'fase 1: só o motoboy escolhido pode aceitar'
  );
  assert(
    !canDriverClaimRide(offer, 'da_b', city, now).ok,
    'fase 1: outro motoboy da cidade é recusado'
  );
  assert(
    listBroadcastJobs(next, city, now).length === 0,
    'fase 1: painel geral ainda não lista a corrida'
  );

  const expiredAt = now + (DRIVER_OFFER_SECONDS + 1) * 1000;
  const opened = computeFairDispatchPatchesSync(next, drivers, expiredAt);
  assert(
    opened.patches.filter((p) => p.offerOpenAt).length === 3,
    'fase 2: as 3 ofertas expiradas abrem para a cidade'
  );
  assert(
    opened.offeredFleetIds.length === 0,
    'fase 2: não escolhe outro motoboy exclusivo'
  );
  next = applyDispatchPatches(next, opened.patches);
  const openRide = next.find((o) => o.id === 'o1')!;
  assert(isBroadcastOffer(openRide, expiredAt), 'corrida aberta depois dos 45s');
  assert(
    listBroadcastJobs(next, city, expiredAt).some((o) => o.id === 'o1'),
    'painel geral da cidade lista a corrida aberta'
  );
  assert(
    canDriverClaimRide(openRide, 'da_a', city, expiredAt).ok &&
      canDriverClaimRide(openRide, 'da_b', city, expiredAt).ok,
    'fase 2: qualquer motoboy online da mesma cidade pode aceitar'
  );
  assert(
    !canDriverClaimRide(openRide, 'da_x', 'Lençóis — BA', expiredAt).ok,
    'fase 2: motoboy de outra cidade não aceita'
  );

  const firstWins: Order = {
    ...openRide,
    driverId: 'da_b',
    driverName: 'Bia',
    driverPhone: '2',
    offeredToDriverId: null,
    offerExpiresAt: null,
    offerOpenAt: null,
    updatedAt: new Date().toISOString(),
  };
  assert(
    !canDriverClaimRide(firstWins, 'da_a', city, expiredAt).ok,
    'fase 2: o segundo aceite perde porque a corrida já tem dono'
  );

  const supportNow = Date.now();
  const supportOrder: Order = {
    ...kitchenReady('support', 2),
    offeredToDriverId: 'da_a',
    offerExpiresAt: new Date(supportNow + 10 * 60_000).toISOString(),
  };
  assert(
    isOfferActive(supportOrder, supportNow + (DRIVER_OFFER_SECONDS + 1) * 1000),
    'oferta de suporte de 10 min continua exclusiva depois de 45s'
  );
  assert(
    !canDriverClaimRide(
      supportOrder,
      'da_b',
      city,
      supportNow + (DRIVER_OFFER_SECONDS + 1) * 1000
    ).ok,
    'suporte: outro motoboy não pega enquanto a oferta de 10 min vale'
  );
  const supportStill = computeFairDispatchPatchesSync(
    [supportOrder],
    drivers,
    supportNow + (DRIVER_OFFER_SECONDS + 1) * 1000
  );
  assert(
    supportStill.patches.length === 0,
    'suporte: despacho não abre a corrida enquanto a oferta exclusiva vale'
  );

  const declined: Order = {
    ...offer,
    offeredToDriverId: null,
    offerExpiresAt: null,
    offerOpenAt: new Date(now).toISOString(),
  };
  const afterDecline = computeFairDispatchPatchesSync([declined], drivers, now + 1000);
  assert(
    afterDecline.offeredFleetIds.length === 0 && !afterDecline.patches.some((p) => p.offeredToDriverId),
    'recusa da oferta exclusiva abre a corrida sem nova oferta individual'
  );
  assert(
    canDriverClaimRide(declined, 'da_c', city, now + 1000).ok,
    'depois da recusa, outro motoboy da cidade pode aceitar'
  );

  // Simula claim da fase 1: só o offeredToDriverId pode pegar
  const claimed: Order = {
    ...offer,
    driverId: offer.offeredToDriverId!,
    driverName: 'Ana',
    driverPhone: '1',
    offeredToDriverId: null,
    offerExpiresAt: null,
    offerOpenAt: null,
    updatedAt: new Date().toISOString(),
  };
  next = applyDispatchPatches(orders, patches).map((o) => (o.id === 'o1' ? claimed : o));

  const round2 = computeFairDispatchPatchesSync(next, drivers, now + 1000);
  assert(
    !round2.offeredFleetIds.includes('da_a'),
    'driver com corrida ativa não recebe nova oferta'
  );

  console.log('\nTodos os testes de fila justa passaram.');
}

main();
