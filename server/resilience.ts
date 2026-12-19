/**
 * Resiliência da API Peça Já — retry, health detalhado, processos.
 * Não depende de Reanimated; só Node.
 */

/** Tipagem mínima — evita depender de @types/node no tsconfig do app Expo. */
type HttpResLike = {
  headersSent: boolean;
  writeHead: (status: number, headers?: Record<string, string>) => void;
  end: (body?: string) => void;
};

export type RetryOpts = {
  attempts?: number;
  baseMs?: number;
  label?: string;
  /** Se retornar true, não tenta de novo. */
  isFatal?: (err: unknown) => boolean;
};

export async function withRetry<T>(fn: () => Promise<T>, opts: RetryOpts = {}): Promise<T> {
  const attempts = Math.max(1, opts.attempts ?? 3);
  const baseMs = opts.baseMs ?? 280;
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (opts.isFatal?.(err) || i === attempts - 1) break;
      const wait = baseMs * Math.pow(2, i) + Math.floor(Math.random() * 80);
      if (opts.label) {
        console.warn(
          `[pecaja-retry] ${opts.label} falhou (${i + 1}/${attempts}), nova tentativa em ${wait}ms`
        );
      }
      await new Promise((r) => setTimeout(r, wait));
    }
  }
  throw lastErr;
}

export function isTransientError(err: unknown): boolean {
  const msg = String((err as any)?.message || err || '').toLowerCase();
  const code = String((err as any)?.code || '').toUpperCase();
  if (
    code === 'ECONNRESET' ||
    code === 'ETIMEDOUT' ||
    code === 'ECONNREFUSED' ||
    code === 'ENOTFOUND' ||
    code === 'EAI_AGAIN' ||
    code === '57P01' || // admin_shutdown
    code === '53300' // too_many_connections
  ) {
    return true;
  }
  return (
    msg.includes('timeout') ||
    msg.includes('temporar') ||
    msg.includes('econnreset') ||
    msg.includes('socket hang up') ||
    msg.includes('fetch failed') ||
    msg.includes('network') ||
    msg.includes('503') ||
    msg.includes('502') ||
    msg.includes('429')
  );
}

let startedAt = Date.now();
let lastReadyOkAt: number | null = null;
let consecutiveHealthFails = 0;

export function markProcessStarted() {
  startedAt = Date.now();
}

export function markReadyOk() {
  lastReadyOkAt = Date.now();
  consecutiveHealthFails = 0;
}

export function markReadyFail() {
  consecutiveHealthFails += 1;
}

export function getUptimeSeconds() {
  return Math.floor((Date.now() - startedAt) / 1000);
}

export function getHealthMeta() {
  return {
    uptimeSec: getUptimeSeconds(),
    lastReadyOkAt: lastReadyOkAt ? new Date(lastReadyOkAt).toISOString() : null,
    consecutiveHealthFails,
    pid: process.pid,
  };
}

/** Evita crash silencioso — Railway ALWAYS restart ainda assim. */
export function installProcessGuards(label = 'pecaja-api') {
  markProcessStarted();
  process.on('uncaughtException', (err: Error) => {
    console.error(`[${label}] uncaughtException`, err?.stack || err);
    // Não exit imediato em erro de request isolado; deixa Railway matar se ficar zumbi.
  });
  process.on('unhandledRejection', (reason: unknown) => {
    console.error(`[${label}] unhandledRejection`, reason);
  });
  const shutdown = (signal: string) => {
    console.log(`[${label}] ${signal} — encerrando…`);
    // Railway espera exit; dá tempo de flush
    const timer = setTimeout(() => process.exit(0), 400) as {
      unref?: () => void;
    };
    timer.unref?.();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

export function jsonError(
  res: HttpResLike,
  status: number,
  body: Record<string, unknown>
) {
  if (!res.headersSent) {
    res.writeHead(status, { 'Content-Type': 'application/json' });
  }
  res.end(JSON.stringify(body));
}

/** Fetch com timeout + retry para deps externas (OSRM, MP, etc.). */
export async function fetchWithRetry(
  url: string,
  init: RequestInit & { timeoutMs?: number } = {},
  retry: RetryOpts = {}
): Promise<Response> {
  const timeoutMs = init.timeoutMs ?? 8_000;
  const { timeoutMs: _t, ...rest } = init;
  return withRetry(async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { ...rest, signal: controller.signal });
      if (res.status === 502 || res.status === 503 || res.status === 429) {
        throw new Error(`HTTP ${res.status}`);
      }
      return res;
    } finally {
      clearTimeout(timer);
    }
  }, { attempts: 3, baseMs: 320, label: retry.label || url.slice(0, 48), ...retry });
}
