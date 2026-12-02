// The outbox. Everything that might be emailed becomes a row in `messages` first; the worker sends from there.
// A brand that is not switched to live never sends: its messages are rendered and kept as "dry" so you can read them.
import { rand } from './crypto.js';
import { parse } from './db.js';
import { buildEmail, applyTracking, contextFor } from './render.js';
import { findStep } from './flows.js';
import { isSuppressed, trackEvent } from './audience.js';
import { sendResend } from './providers/resend.js';
import { sendSmtp } from './providers/smtp.js';

export const PROVIDERS = {
  resend: { label: 'Resend', fields: ['api_key'], secret: ['api_key'], send: sendResend },
  smtp: { label: 'SMTP (Google Workspace, Fastmail, any mail host)', fields: ['host', 'port', 'secure', 'user', 'pass'], secret: ['pass'], send: sendSmtp },
};

export function enqueue(app, m) {
  const now = app.now();
  const r = app.db.run(
    `INSERT OR IGNORE INTO messages(brand_id, profile_id, kind, campaign_id, flow_id, step_id, run_id, to_email, subject, html, text, from_name, reply_to, status, token, created_at, send_after)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,'queued',?,?,?)`,
    m.brand_id, m.profile_id ?? null, m.kind, m.campaign_id ?? null, m.flow_id ?? null, m.step_id ?? null, m.run_id ?? null,
    m.to_email, m.subject || '', m.html || '', m.text || '', m.from_name || '', m.reply_to || '', rand(18), now, m.send_after || now);
  return Number(r.changes) ? Number(r.lastInsertRowid) : null;
}

function contentFor(app, msg) {
  if (msg.kind === 'campaign') {
    const c = app.db.get('SELECT * FROM campaigns WHERE id = ?', msg.campaign_id);
    return c ? { content: c, marketing: true, campaign: c } : null;
  }
  if (msg.kind === 'flow') {
    const f = app.db.get('SELECT * FROM flows WHERE id = ?', msg.flow_id);
    const found = f && findStep(parse(f.steps, []), msg.step_id);
    return found ? { content: found.step, marketing: f.kind === 'marketing', flow: f, run: app.db.get('SELECT * FROM flow_runs WHERE id = ?', msg.run_id) } : null;
  }
  return null;
}

export function fromHeader(brand, override = '') {
  const name = String(override || brand.from_name || brand.name || '').replace(/["\r\n<>]/g, '').trim();
  if (!name) return brand.from_email;
  // A name with a comma or other punctuation must be quoted, or mail servers read it as several addresses.
  return /[^\w\s'&!-]/.test(name) ? `"${name.replace(/\\/g, '')}" <${brand.from_email}>` : `${name} <${brand.from_email}>`;
}

// Decide and prepare one message. Returns { action: 'skip' | 'fail' | 'dry' | 'send', ... }.
export function prepare(app, msg) {
  const { db } = app;
  const brand = db.get('SELECT * FROM brands WHERE id = ?', msg.brand_id);
  if (!brand) return { action: 'fail', reason: 'brand no longer exists' };
  const base = app.cfg.publicUrl;

  if (msg.kind === 'test') {
    if (isSuppressed(app, brand.id, msg.to_email)) return { action: 'skip', reason: 'address is on the never-email list' };
    return { action: brand.provider !== 'none' && brand.from_email ? 'send' : 'dry', brand, subject: msg.subject, html: msg.html, text: msg.text, headers: {}, fromName: msg.from_name || '', replyTo: msg.reply_to || '' };
  }
  const profile = msg.profile_id ? db.get('SELECT * FROM profiles WHERE id = ?', msg.profile_id) : null;
  if (!profile) return { action: 'skip', reason: 'person was deleted' };
  const src = contentFor(app, msg);
  if (!src) return { action: 'skip', reason: 'the email was removed before it could send' };
  if (src.campaign && src.campaign.status !== 'sending') return { action: 'skip', reason: 'campaign was cancelled' };
  if (src.flow) {
    // A paused automation holds its mail; an exit event or an ended run cancels it.
    if (src.flow.status !== 'live') return { action: 'hold' };
    if (!src.run || src.run.status === 'exited') return { action: 'skip', reason: src.run?.exit_reason || 'left the automation' };
    if (src.flow.exit_event && hasExited(app, src.flow, src.run)) return { action: 'skip', reason: `did "${src.flow.exit_event}"` };
  }

  if (isSuppressed(app, brand.id, profile.email) || ['bounced', 'complained'].includes(profile.status)) return { action: 'skip', reason: 'address is suppressed' };
  if (src.marketing && profile.status !== 'subscribed') return { action: 'skip', reason: profile.status === 'unsubscribed' ? 'unsubscribed' : 'no marketing consent on record' };
  if (!brand.from_email) return { action: 'fail', reason: 'brand has no From address yet' };
  if (src.marketing && !brand.postal_address.trim()) return { action: 'fail', reason: 'brand has no postal address (required on marketing email)' };
  if (!String(src.content.subject || '').trim()) return { action: 'fail', reason: 'email has no subject line' };

  const unsubscribe_url = `${base}/u/${profile.token}?m=${msg.token}`;
  const ctx = contextFor(brand, profile, { event: parse(src.run?.context, {}).event, unsubscribe_url, now: app.now() });
  const built = buildEmail(withSignatures(app, brand), src.content, ctx, { marketing: src.marketing });
  const html = applyTracking(built.html, { base, token: msg.token, sign: app.secrets.sign, opens: !!brand.track_opens, clicks: !!brand.track_clicks });
  const headers = src.marketing
    ? { 'List-Unsubscribe': `<${unsubscribe_url}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' }
    : {};
  // A campaign approved as a test run stays a test run, even if the brand goes live while it is still working through its queue.
  const live = !!brand.live && brand.provider !== 'none' && (!src.campaign || !!src.campaign.approved_live);
  return { action: live ? 'send' : 'dry', brand, profile, subject: built.subject, html, text: built.text, headers, fromName: src.content.from_name || '', replyTo: src.content.reply_to || '' };
}

const windows = new Map(); // brand id -> { start, count } : simple per-minute send budget

function budget(app, brand) {
  const now = app.now();
  let w = windows.get(brand.id);
  if (!w || now - w.start >= 60e3) { w = { start: now, count: 0 }; windows.set(brand.id, w); }
  return Math.max(0, Math.max(1, Number(brand.rate_per_min) || 30) - w.count);
}

async function deliver(app, msg) {
  const { db } = app;
  let plan;
  try { plan = prepare(app, msg); } catch (e) { plan = { action: 'fail', reason: 'could not build the email: ' + e.message }; }
  const now = app.now();
  if (plan.action === 'hold') {
    db.run(`UPDATE messages SET send_after = ? WHERE id = ? AND status = 'queued'`, now + 5 * 60e3, msg.id);
    return 'hold';
  }
  if (plan.action === 'skip' || plan.action === 'fail') {
    db.run(`UPDATE messages SET status = ?, reason = ? WHERE id = ? AND status = 'queued'`, plan.action === 'skip' ? 'skipped' : 'failed', plan.reason, msg.id);
    return plan.action;
  }
  if (plan.action === 'dry') {
    db.run(`UPDATE messages SET status = 'dry', subject = ?, html = ?, text = ?, sent_at = ?, reason = ? WHERE id = ? AND status = 'queued'`,
      plan.subject, plan.html, plan.text, now, 'brand is in test mode, nothing was emailed', msg.id);
    return 'dry';
  }
  const provider = (app.providers || PROVIDERS)[plan.brand.provider];
  if (!provider) {
    db.run(`UPDATE messages SET status = 'failed', reason = ? WHERE id = ?`, `unknown sending service "${plan.brand.provider}"`, msg.id);
    return 'fail';
  }
  // Claim the row before the network call. If the process dies mid-send the row stays "sending" and is never retried blindly.
  const claimed = db.run(`UPDATE messages SET status = 'sending', subject = ?, html = ?, text = ?, attempts = attempts + 1 WHERE id = ? AND status = 'queued'`,
    plan.subject, plan.html, plan.text, msg.id);
  if (!Number(claimed.changes)) return 'skip';
  const w = windows.get(plan.brand.id);
  if (w) w.count++;
  let res;
  try {
    res = await provider.send(app.secrets.decrypt(plan.brand.provider_config), {
      from: fromHeader(plan.brand, plan.fromName), to: msg.to_email, replyTo: plan.replyTo || plan.brand.reply_to || '',
      subject: plan.subject, html: plan.html, text: plan.text, headers: plan.headers, idempotencyKey: msg.token,
    });
  } catch (e) {
    const attempts = msg.attempts + 1;
    const reason = String(e.message || e).slice(0, 500);
    if (e.ambiguous) {
      db.run(`UPDATE messages SET status = 'failed', reason = ? WHERE id = ?`, 'The connection dropped after the email was handed over, so it may or may not have arrived. Not retried, to avoid a duplicate. ' + reason, msg.id);
      return 'fail';
    }
    if (e.permanent || attempts >= 4) {
      db.run(`UPDATE messages SET status = 'failed', reason = ? WHERE id = ?`, reason, msg.id);
      return 'fail';
    }
    // A clear "did not send" answer from the service: safe to try again later.
    db.run(`UPDATE messages SET status = 'queued', reason = ?, send_after = ? WHERE id = ?`, 'will retry: ' + reason, app.now() + 2 ** attempts * 60e3, msg.id);
    return 'retry';
  }
  // From here the email is out. A failure to record that must never put it back in the queue.
  try {
    db.run(`UPDATE messages SET status = 'sent', sent_at = ?, provider = ?, provider_id = ?, reason = '' WHERE id = ?`, app.now(), plan.brand.provider, String(res?.id || ''), msg.id);
    if (plan.profile) {
      trackEvent(app, plan.brand.id, plan.profile.id, { name: 'Received Email', props: { subject: plan.subject, message_id: msg.id } }, { trigger: false });
    }
  } catch (e) {
    app.log('sent but could not record it; message stays marked "sending" and will not be retried', msg.id, e.message);
  }
  return 'sent';
}

function hasExited(app, flow, run) {
  const after = parse(run.context, {})._eid;
  return after != null
    ? !!app.db.get('SELECT 1 AS x FROM events WHERE profile_id = ? AND name = ? AND id > ?', run.profile_id, flow.exit_event, after)
    : !!app.db.get('SELECT 1 AS x FROM events WHERE profile_id = ? AND name = ? AND ts > ?', run.profile_id, flow.exit_event, run.started_at);
}
export { hasExited };

let busy = false;
export async function tickSender(app) {
  if (busy) return 0;
  busy = true;
  let handled = 0;
  try {
    const now = app.now();
    for (const brand of app.db.all(`SELECT * FROM brands WHERE id IN (SELECT DISTINCT brand_id FROM messages WHERE status = 'queued' AND send_after <= ?)`, now)) {
      const live = !!brand.live && brand.provider !== 'none';
      const room = live ? budget(app, brand) : 200; // dry runs are free, live sends respect the per-minute pace
      if (!room) continue;
      const batch = app.db.all(`SELECT * FROM messages WHERE brand_id = ? AND status = 'queued' AND send_after <= ? ORDER BY send_after, id LIMIT ?`, brand.id, now, Math.min(room, 200));
      for (const msg of batch) { await deliver(app, msg); handled++; }
    }
  } finally {
    busy = false;
  }
  return handled;
}

// On startup: anything left "sending" was interrupted mid-call. We do not know if it went out, so we do not resend it.
export function recoverInterrupted(app) {
  return Number(app.db.run(
    `UPDATE messages SET status = 'failed', reason = 'interrupted while sending; not retried so nobody gets it twice' WHERE status = 'sending'`).changes);
}

// The brand row plus its saved signatures, which signature blocks and {% signature %} tags read.
export function withSignatures(app, brand) {
  return { ...brand, signatures: app.db.all('SELECT id, name, html, is_default FROM signatures WHERE brand_id = ?', brand.id).map((s) => ({ ...s, is_default: !!s.is_default })) };
}

export async function sendTest(app, brand, content, to, sampleProfile) {
  const profile = sampleProfile || { email: to, first_name: 'Sam', last_name: 'Sample', props: {} };
  const ctx = contextFor(brand, profile, { unsubscribe_url: `${app.cfg.publicUrl}/u/sample`, event: content.sample_event || {}, now: app.now() });
  const built = buildEmail(withSignatures(app, brand), content, ctx, { marketing: content.marketing !== false });
  // The test carries the email's own From name and reply-to, kept on the message so a retry uses them too.
  const id = enqueue(app, { brand_id: brand.id, kind: 'test', to_email: to, subject: '[Test] ' + built.subject, html: built.html, text: built.text, from_name: content.from_name || '', reply_to: content.reply_to || '' });
  const msg = app.db.get('SELECT * FROM messages WHERE id = ?', id);
  const result = await deliver(app, msg);
  return { result, message: app.db.get('SELECT id, status, reason FROM messages WHERE id = ?', id) };
}
