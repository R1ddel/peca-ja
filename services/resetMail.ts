/**
 * Envio de código de reset — o token NUNCA vai na resposta HTTP.
 * Sem RESEND_API_KEY o pedido ainda responde 200 genérico e só loga o hash do e-mail.
 */
import { emailKey } from '@/services/platformCrypto';

export type ResetMailResult = {
  ok: boolean;
  /** true quando a chave Resend está presente (não prova entrega). */
  configured: boolean;
  status?: number;
  error?: string;
};

export function isResetMailConfigured(): boolean {
  return Boolean((process.env.RESEND_API_KEY || '').trim());
}

export async function sendPasswordResetEmail(
  email: string,
  token: string
): Promise<ResetMailResult> {
  const key = (process.env.RESEND_API_KEY || '').trim();
  const from = (
    process.env.RESET_MAIL_FROM ||
    'Peça Já <nao-responda@pecajaa.com>'
  ).trim();
  const ek = emailKey(email);

  if (!key) {
    console.error('[mail] RESEND_API_KEY ausente; reset não enviado.', ek);
    return { ok: false, configured: false, error: 'RESEND_API_KEY ausente' };
  }

  const text =
    `Seu código de recuperação é: ${token}\n\n` +
    `Ele vale 15 minutos e só pode ser usado uma vez.\n` +
    `Se você não pediu isso, ignore este e-mail.`;

  const html = `<!DOCTYPE html>
<html lang="pt-BR">
<body style="font-family:system-ui,-apple-system,sans-serif;background:#0b3d2e;color:#f5f3ee;padding:32px 16px;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:480px;margin:0 auto;background:#f5f3ee;border-radius:16px;overflow:hidden;">
    <tr><td style="padding:28px 24px 8px;color:#10241c;">
      <p style="margin:0 0 8px;font-size:13px;letter-spacing:0.08em;text-transform:uppercase;color:#1f7a4c;">Peça Já</p>
      <h1 style="margin:0 0 12px;font-size:22px;line-height:1.25;">Código para redefinir sua senha</h1>
      <p style="margin:0 0 20px;font-size:15px;line-height:1.5;color:#3a4a42;">Use o código abaixo no app. Ele vale <strong>15 minutos</strong> e só pode ser usado uma vez.</p>
      <p style="margin:0 0 24px;font-size:32px;font-weight:800;letter-spacing:0.18em;text-align:center;color:#0b3d2e;background:#e7f3ec;border-radius:12px;padding:16px 12px;">${token}</p>
      <p style="margin:0;font-size:13px;line-height:1.45;color:#6a7870;">Se você não pediu a recuperação, ignore este e-mail. Sua senha continua a mesma.</p>
    </td></tr>
  </table>
</body>
</html>`;

  async function attempt(): Promise<ResetMailResult> {
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from,
          to: [email],
          subject: 'Código para redefinir sua senha — Peça Já',
          text,
          html,
        }),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        console.error('[mail] Resend falhou', res.status, ek, body.slice(0, 240));
        return {
          ok: false,
          configured: true,
          status: res.status,
          error: `Resend HTTP ${res.status}`,
        };
      }
      return { ok: true, configured: true, status: res.status };
    } catch (err) {
      console.error('[mail] Falha de envio', ek, (err as { message?: string })?.message);
      return {
        ok: false,
        configured: true,
        error: (err as { message?: string })?.message || 'fetch failed',
      };
    }
  }

  const first = await attempt();
  if (first.ok) return first;
  // Uma retentativa rápida (rede/instabilidade).
  return attempt();
}
