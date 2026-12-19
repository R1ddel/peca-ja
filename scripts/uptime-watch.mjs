#!/usr/bin/env node
/**
 * Watchdog de uptime da API Peça Já.
 *
 * Uso:
 *   node scripts/uptime-watch.mjs
 *   API_URL=https://seu.up.railway.app node scripts/uptime-watch.mjs
 *
 * Variáveis:
 *   API_URL / EXPO_PUBLIC_API_URL — base da API
 *   UPTIME_INTERVAL_MS — padrão 60000
 *   UPTIME_FAILS_ALERT — falhas seguidas antes de alertar (padrão 3)
 *   UPTIME_ALERT_WEBHOOK — URL POST JSON (Slack/Discord/Resend webhook)
 *   UPTIME_ALERT_EMAIL_HOOK — opcional: URL que aceita { subject, text }
 */
import 'dotenv/config';

const BASE = (process.env.API_URL || process.env.EXPO_PUBLIC_API_URL || '').replace(/\/$/, '');
const INTERVAL = Math.max(15_000, Number(process.env.UPTIME_INTERVAL_MS || 60_000));
const FAILS_ALERT = Math.max(1, Number(process.env.UPTIME_FAILS_ALERT || 3));
const WEBHOOK = (process.env.UPTIME_ALERT_WEBHOOK || '').trim();
const EMAIL_HOOK = (process.env.UPTIME_ALERT_EMAIL_HOOK || '').trim();

if (!BASE) {
  console.error('[uptime] Defina API_URL ou EXPO_PUBLIC_API_URL');
  process.exit(1);
}

let fails = 0;
let lastOk = null;
let alerted = false;

async function ping() {
  const url = `${BASE}/ready`;
  const started = Date.now();
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 10_000);
    const res = await fetch(url, { signal: ctrl.signal });
    clearTimeout(t);
    const ms = Date.now() - started;
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    fails = 0;
    lastOk = new Date().toISOString();
    if (alerted) {
      await notify(`✅ Peça Já API voltou (${BASE}) · ${ms}ms`, 'recovery');
      alerted = false;
    }
    console.log(`[uptime] OK ${ms}ms · ${lastOk}`);
  } catch (err) {
    fails += 1;
    console.error(`[uptime] FAIL ${fails}/${FAILS_ALERT}`, err?.message || err);
    if (fails >= FAILS_ALERT && !alerted) {
      alerted = true;
      await notify(
        `🚨 Peça Já API DOWN (${BASE}/ready) · ${fails} falhas · ${err?.message || err}`,
        'down'
      );
    }
  }
}

async function notify(text, kind) {
  console.log(`[uptime:alert] ${kind}: ${text}`);
  const payload = {
    text,
    content: text,
    kind,
    api: BASE,
    at: new Date().toISOString(),
  };
  if (WEBHOOK) {
    try {
      await fetch(WEBHOOK, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
    } catch (e) {
      console.error('[uptime] webhook falhou', e?.message || e);
    }
  }
  if (EMAIL_HOOK) {
    try {
      await fetch(EMAIL_HOOK, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subject: kind === 'down' ? '[Peça Já] API DOWN' : '[Peça Já] API recovery',
          text,
        }),
      });
    } catch (e) {
      console.error('[uptime] email hook falhou', e?.message || e);
    }
  }
}

console.log(`[uptime] watching ${BASE}/ready every ${INTERVAL}ms`);
void ping();
setInterval(() => void ping(), INTERVAL);
