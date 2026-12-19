# Uptime, health e planos — Peça Já API

## O que já está blindado no código

| Peça | Comportamento |
|------|----------------|
| `GET /live` · `GET /healthz` | Processo vivo (não depende do Postgres) |
| `GET /ready` | Postgres + persistência postgres em produção |
| `GET /health` | Compatível com Railway; ping DB com **retry 3x** |
| Docker `HEALTHCHECK` | Chama `/ready` a cada 20s |
| Railway `restartPolicyType=ALWAYS` | Reinicia até 10 vezes se cair |
| Railway `healthcheckPath=/ready` | Tira do tráfego se DB/API não responder |
| OSRM (rotas) | 3 tentativas + **fallback local** (nunca quebra o mapa) |
| Mercado Pago `mpFetch` | Retry em 502/503/429 e falha de rede |
| Platform / Payments HTTP | Erro transitório → **503 + retryAfter** (não 500 “morto”) |
| Watchdog | `npm run uptime:watch` + webhook de alerta |

## O que os planos típicos cobrem (Railway + Neon/Postgres)

**Coberto se configurado corretamente:**
- Reinício automático do container da API (Railway Always On + restart ALWAYS)
- Health check de deploy (não recebe tráfego se `/ready` falhar)
- Postgres gerenciado com backups (Neon/Railway Postgres — ver plano contratado)
- App Expo hosting (expo.app) separado da API — queda do site estático ≠ queda de Pix

**Não é “zero downtime multi-região” no plano básico:**
- Uma única réplica da API = um restart = alguns segundos de 503
- Postgres single-primary: failover do provedor pode levar minutos
- OSRM público (`router.project-osrm.org`) não tem SLA nosso — por isso há fallback local
- Mercado Pago fora do ar = Pix/cartão 503 até a MP voltar (retry ajuda em blips)

## Upgrade recomendado (se o Iago quiser SLA “banco”)

1. **Railway:** 2+ réplicas / região próxima + App Sleeping **OFF**
2. **Postgres:** plano com HA / réplica (Neon Scale ou Railway HA)
3. **Uptime externo:** Better Stack / UptimeRobot / Checkly batendo `https://API/ready` a cada 1 min + alerta WhatsApp/e-mail  
   (ou rodar `npm run uptime:watch` num VPS/Railway cron com `UPTIME_ALERT_WEBHOOK`)
4. **OSRM próprio** (container) se o público limitar — opcional
5. **Status page** pública para lojistas/entregadores

## Como validar agora

```bash
curl -sS "$EXPO_PUBLIC_API_URL/live"
curl -sS "$EXPO_PUBLIC_API_URL/ready"
curl -sS "$EXPO_PUBLIC_API_URL/health"
npm run uptime:watch
```

Esperado: `live` e `ready` com `"ok":true`. Se `ready` = 503, a API está de pé mas o Postgres não — Railway deve reiniciar/isolar.
