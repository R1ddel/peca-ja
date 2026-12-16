# Mercado Pago — Orders API (branch `feat/mp-orders-api`)

Pix do Peça Já nesta branch usa **POST `/v1/orders`** (Checkout Transparente / Orders), não `/v1/payments`.

## App no Developers

1. Criar aplicação → **Checkout Transparente** → **API de Orders**
2. Credenciais de produção → `MP_ACCESS_TOKEN`
3. Webhooks → URL  
   `https://api-production-8092.up.railway.app/api/payments/webhook`  
   Tópicos: **orders** (e **payment** enquanto houver cobranças legadas)
4. Secret → `MP_WEBHOOK_SECRET` no Railway

## Vars

| Var | Valor |
|-----|--------|
| `MP_USE_ORDERS_API` | `1` (default) — Pix Orders. `0` volta Payments |
| `MP_ACCESS_TOKEN` | `APP_USR-...` da app Orders |
| `MP_WEBHOOK_SECRET` | secret do painel |
| `MP_PAYOUT_MODE` | `live` (saque continua em `/v1/payouts`) |

## O que já migrou

- Criar Pix (pedido + assinatura) → Orders
- Cartão real (pedido + assinatura) → Orders
- Consulta `GET /api/payments/:id` → `ORD…` via `/v1/orders/{id}`
- Webhook topic `order` / `orders`
- Estorno de id `ORD…` → `/v1/orders/{id}/refund`

## Ainda no Payments (de propósito)

- **Marketplace split 1:1** (`application_fee` + OAuth loja) — Orders ainda sem equivalente documentado
- **Payouts** Pix-out — outro produto (`/v1/payouts`), independente

## Fallback

`MP_USE_ORDERS_API=0` força o fluxo antigo `/v1/payments` sem redeploy de código (só restart).
