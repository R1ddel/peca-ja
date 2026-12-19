/**
 * E-mails transacionais via Resend (reset + boas-vindas).
 * Sem RESEND_API_KEY o envio falha em silêncio (log) — auth/reset continua 200 genérico.
 */
import { readFileSync, existsSync } from 'fs';
import path from 'path';
import { emailKey } from '@/services/platformCrypto';

const DEFAULT_FROM = 'Peça Já <nao-responda@pecaja.app>';
const DEFAULT_LOGO_URL = 'https://peca-ja.expo.app/pecaja-logo-email.jpg';

function resendKey(): string {
  return (process.env.RESEND_API_KEY || '').trim();
}

function mailFrom(): string {
  return (process.env.RESET_MAIL_FROM || DEFAULT_FROM).trim();
}

function logoUrl(): string {
  return (process.env.MAIL_LOGO_URL || DEFAULT_LOGO_URL).trim();
}

/** Lê a logo do disco (Railway/API) para anexo inline; se falhar, usa só URL pública. */
function loadLogoAttachment():
  | { filename: string; content: string; contentId: string; contentType: string }
  | null {
  const candidates = [
    path.join(process.cwd(), 'public', 'pecaja-logo-email.jpg'),
    path.join(process.cwd(), 'assets', 'pecaja-logo-email.jpg'),
  ];
  for (const file of candidates) {
    try {
      if (!existsSync(file)) continue;
      const buf = readFileSync(file);
      if (!buf.length) continue;
      return {
        filename: 'pecaja-logo-email.jpg',
        content: buf.toString('base64'),
        contentId: 'pecaja-logo',
        contentType: 'image/jpeg',
      };
    } catch {
      /* tenta próximo */
    }
  }
  return null;
}

function emailShell(opts: { title: string; bodyHtml: string; bodyText: string }): {
  html: string;
  text: string;
} {
  const logo = logoUrl();
  const html = `<!DOCTYPE html>
<html lang="pt-BR">
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width" /></head>
<body style="margin:0;padding:0;background:#F3F4F6;font-family:Arial,Helvetica,sans-serif;color:#0F172A;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#F3F4F6;padding:24px 12px;">
    <tr><td align="center">
      <table role="presentation" width="100%" style="max-width:560px;background:#ffffff;border-radius:12px;overflow:hidden;">
        <tr>
          <td align="center" style="padding:28px 24px 12px;background:#ffffff;">
            <img src="cid:pecaja-logo" alt="Peça Já!" width="220" style="display:block;max-width:220px;height:auto;border:0;" />
            <!-- fallback se o CID não carregar -->
            <div style="display:none;max-height:0;overflow:hidden;">
              <img src="${logo}" alt="Peça Já!" width="220" />
            </div>
          </td>
        </tr>
        <tr>
          <td style="padding:8px 28px 28px;">
            <h1 style="margin:0 0 12px;font-size:20px;line-height:1.3;color:#1E3A2F;">${opts.title}</h1>
            ${opts.bodyHtml}
            <p style="margin:24px 0 0;font-size:12px;line-height:1.5;color:#64748B;">
              Peça Já · delivery local<br/>
              Este é um e-mail automático — não responda.
            </p>
          </td>
        </tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
  return { html, text: opts.bodyText };
}

async function sendResendEmail(input: {
  to: string;
  subject: string;
  html: string;
  text: string;
}): Promise<boolean> {
  const key = resendKey();
  if (!key) {
    console.error('[mail] RESEND_API_KEY ausente; e-mail não enviado.', emailKey(input.to));
    return false;
  }
  const attachment = loadLogoAttachment();
  const payload: Record<string, unknown> = {
    from: mailFrom(),
    to: [input.to],
    subject: input.subject,
    html: attachment
      ? input.html
      : input.html.replace('cid:pecaja-logo', logoUrl()),
    text: input.text,
  };
  if (attachment) {
    payload.attachments = [
      {
        filename: attachment.filename,
        content: attachment.content,
        content_id: attachment.contentId,
        content_type: attachment.contentType,
      },
    ];
  }
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      console.error('[mail] Resend falhou', res.status, emailKey(input.to));
      return false;
    }
    return true;
  } catch (err) {
    console.error(
      '[mail] Falha de envio',
      emailKey(input.to),
      (err as { message?: string })?.message
    );
    return false;
  }
}

export async function sendPasswordResetEmail(email: string, token: string): Promise<boolean> {
  const { html, text } = emailShell({
    title: 'Redefinir sua senha',
    bodyHtml: `
      <p style="margin:0 0 12px;font-size:15px;line-height:1.55;">Seu código de recuperação é:</p>
      <p style="margin:0 0 16px;font-size:28px;letter-spacing:4px;font-weight:700;color:#00A86B;">${token}</p>
      <p style="margin:0;font-size:14px;line-height:1.55;color:#334155;">
        Ele vale <strong>15 minutos</strong> e só pode ser usado uma vez.<br/>
        Se você não pediu isso, ignore este e-mail.
      </p>
    `,
    bodyText:
      `Seu código de recuperação é: ${token}\n\n` +
      `Ele vale 15 minutos e só pode ser usado uma vez.\n` +
      `Se você não pediu isso, ignore este e-mail.`,
  });
  return sendResendEmail({
    to: email,
    subject: 'Código para redefinir sua senha — Peça Já',
    html,
    text,
  });
}

export type PartnerWelcomeRole = 'merchant' | 'driver';

/** Boas-vindas / cadastro ativo para comerciante ou entregador. */
export async function sendPartnerWelcomeEmail(opts: {
  email: string;
  name?: string;
  role: PartnerWelcomeRole;
  kind?: 'received' | 'active';
}): Promise<boolean> {
  const name = (opts.name || '').trim() || 'olá';
  const roleLabel = opts.role === 'merchant' ? 'comerciante' : 'entregador';
  const kind = opts.kind ?? 'received';
  const title =
    kind === 'active'
      ? `Cadastro de ${roleLabel} ativo`
      : `Bem-vindo ao Peça Já, ${name.split(/\s+/)[0]}!`;
  const bodyHtml =
    kind === 'active'
      ? `
      <p style="margin:0 0 12px;font-size:15px;line-height:1.55;">
        Seu cadastro de <strong>${roleLabel}</strong> está <strong>ativo</strong> no Peça Já.
      </p>
      <p style="margin:0;font-size:14px;line-height:1.55;color:#334155;">
        Entre no app com o e-mail <strong>${opts.email}</strong> para começar.
      </p>
    `
      : `
      <p style="margin:0 0 12px;font-size:15px;line-height:1.55;">
        Recebemos seu cadastro de <strong>${roleLabel}</strong>. Nossa equipe vai analisar e te avisar por aqui.
      </p>
      <p style="margin:0;font-size:14px;line-height:1.55;color:#334155;">
        Enquanto isso, guarde este e-mail: <strong>${opts.email}</strong>.
      </p>
    `;
  const bodyText =
    kind === 'active'
      ? `Seu cadastro de ${roleLabel} está ativo no Peça Já.\nEntre no app com ${opts.email}.`
      : `Recebemos seu cadastro de ${roleLabel} no Peça Já.\nVamos analisar e te avisar por e-mail.\nConta: ${opts.email}`;
  const { html, text } = emailShell({ title, bodyHtml, bodyText });
  return sendResendEmail({
    to: opts.email,
    subject:
      kind === 'active'
        ? `Cadastro ativo — Peça Já (${roleLabel})`
        : `Bem-vindo ao Peça Já — cadastro de ${roleLabel}`,
    html,
    text,
  });
}
