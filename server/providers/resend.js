// Resend (https://resend.com). One HTTPS call per email.
export async function sendResend(cfg, mail) {
  if (!cfg.api_key) throw Object.assign(new Error('Resend API key is missing.'), { permanent: true });
  const res = await fetch(cfg.endpoint || 'https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${cfg.api_key}`, 'Content-Type': 'application/json', 'Idempotency-Key': mail.idempotencyKey },
    body: JSON.stringify({
      from: mail.from, to: [mail.to], subject: mail.subject, html: mail.html, text: mail.text,
      ...(mail.replyTo ? { reply_to: mail.replyTo } : {}),
      ...(Object.keys(mail.headers || {}).length ? { headers: mail.headers } : {}),
    }),
    signal: AbortSignal.timeout(30000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(`Resend said no (${res.status}): ${body.message || body.name || 'unknown error'}`);
    // 4xx other than rate limiting means the request itself is wrong; retrying will not help.
    err.permanent = res.status >= 400 && res.status < 500 && res.status !== 429 && res.status !== 409;
    throw err;
  }
  return { id: body.id || '' };
}
