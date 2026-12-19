/**
 * Comparação do PIN de suporte em tempo constante.
 * Só no servidor / rotas de API — nunca no bundle do app.
 */
import { tokensMatch } from '@/services/platformCrypto';

export function supportPinMatches(pin?: string | null): boolean {
  const expected = (process.env.SUPPORT_PIN || '').trim();
  const got = String(pin || '').trim();
  if (!expected || !got) return false;
  if (got.length !== expected.length) return false;
  return tokensMatch(got, expected);
}
