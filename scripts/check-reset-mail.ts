/**
 * Só leitura: diz se a API de produção declara resetMailConfigured.
 * Não envia e-mail e não altera banco.
 *
 *   npx tsx scripts/check-reset-mail.ts
 *   npx tsx scripts/check-reset-mail.ts https://api-production-8092.up.railway.app
 */
const base = (process.argv[2] || process.env.EXPO_PUBLIC_API_URL || 'https://api-production-8092.up.railway.app')
  .trim()
  .replace(/\/$/, '');

async function main() {
  const res = await fetch(`${base}/api/platform`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'health' }),
  });
  const json = (await res.json()) as {
    ok?: boolean;
    resetMailConfigured?: boolean;
    code?: string;
  };
  console.log('API:', base);
  console.log('HTTP:', res.status);
  console.log('health:', json);
  if (!json.ok) {
    console.error('API unhealthy — não dá pra testar mail.');
    process.exit(2);
  }
  if (json.resetMailConfigured !== true) {
    console.error(
      'resetMailConfigured=false → RESEND_API_KEY ausente no Railway (ou health antigo sem o campo). E-mail de reset NÃO sai.'
    );
    process.exit(1);
  }
  console.log('OK: Resend configurado na API (não prova DNS/from — só presença da chave).');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
