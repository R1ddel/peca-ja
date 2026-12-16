# Fila de aprovações — Peça Já

Responda no briefing ou aqui mesmo: **APROVO** / **NÃO APROVO** / **AJUSTE:** …

Modelo (copie o bloco):

```
[URGÊNCIA: alta/média/baixa] [AGENTE: nome]
O QUE QUER FAZER:
POR QUÊ (impacto esperado):
RISCO / CUSTO:
RECOMENDAÇÃO:
PRAZO PARA DECIDIR:
Responda: APROVO / NÃO APROVO / AJUSTE: ...
```

---

## Pendentes

```
[URGÊNCIA: alta] [AGENTE: DevOps]
O QUE QUER FAZER:
No Railway (API), setar RESEND_API_KEY + RESET_MAIL_FROM=Peça Já <nao-responda@pecajaa.com> (domínio verificado no Resend) e redeploy da API. Sem isso o “esqueci a senha” responde OK e não manda e-mail.

POR QUÊ:
Entrada do app: recuperação de senha está quebrada em produção (código não chega).

RISCO / CUSTO:
Baixo. Conta Resend + DNS do domínio. Sem custo alto no free tier.

RECOMENDAÇÃO:
APROVO. Confirmar domínio pecajaa.com (ou o de envio) verificado no painel Resend antes do redeploy.

PRAZO PARA DECIDIR:
Hoje — bloqueia login recuperável.

Responda: APROVO / NÃO APROVO / AJUSTE: ...
```

```
[URGÊNCIA: alta] [AGENTE: Criativo]
O QUE QUER FAZER:
Publicar o carrossel guia cadastro lojista (`pecaja-guia-00` a `06`), com a legenda do LEGENDAS. Sem anúncio pago.

POR QUÊ:
Parte da foto 3 e leva o comerciante pelas telas reais: Sou comércio → Loja → Horário → Pagamento → Planos.

RISCO / CUSTO:
Zero de mídia. A linha do 1º mês incluso na legenda depende da oferta ainda valer.

RECOMENDAÇÃO:
APROVO o carrossel. Confirmar se o 1º mês Já na Rua incluso continua na legenda.

PRAZO PARA DECIDIR:
14/11.
Responda: APROVO / NÃO APROVO / AJUSTE: ...
```

```
[URGÊNCIA: alta] [AGENTE: Criativo]
O QUE QUER FAZER:
Publicar a série caixa limpo, um post por vez, nesta ordem: caixa-02, caixa-01, caixa-03. Sem anúncio pago.

POR QUÊ:
São as três artes de lojista pedidas em 13/11. O gancho “já saiu?” fala a dor do WhatsApp em Mucugê. O preço e o mapa sustentam a conversa no direct.

RISCO / CUSTO:
Zero de mídia. Se postar os três no mesmo dia, o alcance cai. A oferta do plano (1º mês ou 7 dias) continua de fora até você cravar.

RECOMENDAÇÃO:
APROVO publicar só o caixa-02 amanhã. Os outros dois ficam na fila, com um dia de intervalo.

PRAZO PARA DECIDIR:
14/11 de manhã.
Responda: APROVO / NÃO APROVO / AJUSTE: ...
```

```
[URGÊNCIA: média] [AGENTE: DevOps]
O QUE QUER FAZER:
Fase 2 passo 2: agregar 5xx/4xx das últimas 6 h e checar Keep API alive (instalar gh ou print). Sem deploy.

POR QUÊ:
Painel mostrou 23× 5xx e muitos 4xx. Ainda não sabemos se é varredura, keep-alive ou falha real.

RISCO / CUSTO:
Zero. Só leitura.

RECOMENDAÇÃO:
APROVO seguir no passo 2.

PRAZO PARA DECIDIR:
05/11.
Responda: APROVO / NÃO APROVO / AJUSTE: ...
```

---

## Histórico

| Data | Agente | Pedido | Decisão |
|------|--------|--------|---------|
| 2026-11-04 | DevOps | Ligar PITR Postgres Railway | APROVO (Deploy pelo CEO). CLI: enabled=true, bucketWired=true |
| 2026-11-13 | Criativo | Produzir 3 artes de lojista para aprovação antes de postar | CEO: “pode”. Publicação ainda não autorizada |
