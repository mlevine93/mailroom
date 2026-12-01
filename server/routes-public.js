// Endpoints that the outside world reaches: your website's API calls, sign-up forms, tracking links, unsubscribe, provider webhooks.
import crypto from 'node:crypto';
import { fail, sendHtml, sendJson } from './http.js';
import { parse } from './db.js';
import { sha } from './crypto.js';
import { upsertProfile, addToList, trackEvent, unsubscribe, resubscribe, suppress } from './audience.js';
import { esc, themeOf } from './render.js';

const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Max-Age': '86400' };

function page(brand, title, bodyHtml) {
  const t = themeOf(brand || {});
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title>
<style>body{margin:0;background:${t.bg};color:${t.text};font-family:${t.font};line-height:1.55}main{max-width:440px;margin:9vh auto;padding:32px;background:${t.card};border-radius:${t.radius}px}
h1{font-size:22px;margin:0 0 10px}p{margin:0 0 16px}button{font:inherit;font-weight:700;background:${t.primary};color:${t.button_text};border:0;border-radius:${Math.min(t.radius, 24)}px;padding:12px 22px;cursor:pointer}
button.quiet{background:transparent;color:${t.muted};text-decoration:underline;font-weight:400;padding:12px 0}input{font:inherit;width:100%;box-sizing:border-box;padding:11px 12px;margin:0 0 12px;border:1px solid #cfd4dc;border-radius:8px}
label{display:block;font-size:14px;margin:0 0 4px}.muted{color:${t.muted};font-size:13px}.hp{position:absolute;left:-9999px}button:focus-visible,input:focus-visible{outline:3px solid ${t.primary};outline-offset:2px}</style></head><body><main>${bodyHtml}</main></body></html>`;
}

export function publicRoutes(r, app) {
  const { db } = app;

  const keyBrand = (req) => {
    const m = /^Bearer\s+(\S+)$/i.exec(String(req.headers.authorization || ''));
    if (!m) fail(401, 'Send your API key as: Authorization: Bearer <key>');
    const k = db.get('SELECT * FROM api_keys WHERE key_hash = ?', sha(m[1]));
    if (!k) fail(401, 'That API key is not valid.');
    db.run('UPDATE api_keys SET last_used_at = ? WHERE id = ?', app.now(), k.id);
    return db.get('SELECT * FROM brands WHERE id = ?', k.brand_id);
  };
  const listIds = (brand, lists) => (Array.isArray(lists) ? lists : []).slice(0, 20).map((l) => {
    const row = typeof l === 'number' || /^\d+$/.test(String(l))
      ? db.get('SELECT id FROM lists WHERE id = ? AND brand_id = ?', Number(l), brand.id)
      : db.get('SELECT id FROM lists WHERE name = ? COLLATE NOCASE AND brand_id = ?', String(l), brand.id);
    return row?.id || fail(400, `There is no list called "${l}".`);
  });

  // ---- site API (secret key) ----
  // POST /api/v1/identify { email, first_name, last_name, props, lists: [id or name], consent: bool, consent_source }
  r.post('/api/v1/identify', ({ req, body }) => {
    const brand = keyBrand(req);
    return db.tx(() => {
      const ids = listIds(brand, body.lists);
      const { profile, created } = upsertProfile(app, brand.id, body, { consent: body.consent === true, resubscribe: body.resubscribe === true, source: String(body.consent_source || 'api') });
      for (const id of ids) addToList(app, brand.id, id, profile.id, { source: 'api' });
      return { ok: true, created, id: profile.id, status: profile.status };
    });
  }, { public: true, limit: [600, 60e3] });

  // POST /api/v1/track { email, event, props, value, time (ms or ISO), dedupe_key, profile: { first_name, ... } }
  r.post('/api/v1/track', ({ req, body }) => {
    const brand = keyBrand(req);
    return db.tx(() => {
      const { profile } = upsertProfile(app, brand.id, { email: body.email, ...(body.profile && typeof body.profile === 'object' ? body.profile : {}) }, {});
      const ts = body.time == null ? null : typeof body.time === 'number' ? body.time : Date.parse(String(body.time));
      const res = trackEvent(app, brand.id, profile.id, { name: body.event, props: body.props, value: body.value, ts, dedupe_key: body.dedupe_key });
      return { ok: true, recorded: res.recorded };
    });
  }, { public: true, limit: [1200, 60e3] });

  // POST /api/v1/unsubscribe { email }  — for opt-outs that arrive some other way (a reply, a phone call).
  r.post('/api/v1/unsubscribe', ({ req, body }) => {
    const brand = keyBrand(req);
    const p = db.get('SELECT * FROM profiles WHERE brand_id = ? AND email = ?', brand.id, String(body.email || '').trim().toLowerCase());
    if (!p) {
      upsertProfile(app, brand.id, { email: body.email }, { status: 'unsubscribed' });
      return { ok: true, changed: true };
    }
    return { ok: true, changed: unsubscribe(app, p, 'api') };
  }, { public: true, limit: [600, 60e3] });

  // ---- sign-up forms ----
  const formByToken = (token) => db.get('SELECT * FROM forms WHERE token = ?', token) || fail(404, 'This form no longer exists.');
  r.options('/api/v1/forms/:token', ({ res }) => { res.writeHead(204, CORS); res.end(); return null; }, { public: true });
  r.post('/api/v1/forms/:token', ({ params, body, res }) => {
    const f = formByToken(params.token);
    const cfg = parse(f.config, {});
    // The hidden "website" field is a trap for bots. Real people never fill it in.
    if (!body.website) {
      try {
        db.tx(() => {
          const { profile } = upsertProfile(app, f.brand_id, { email: body.email, first_name: body.first_name }, { consent: true, source: `form: ${f.name}` });
          addToList(app, f.brand_id, f.list_id, profile.id, { source: `form: ${f.name}` });
        });
      } catch (e) {
        if (e.status === 400) { sendJson(res, 400, { error: e.message }, CORS); return null; }
        throw e;
      }
    }
    sendJson(res, 200, { ok: true, message: cfg.success || 'You are on the list.' }, CORS);
    return null;
  }, { public: true, limit: [12, 60e3] });

  r.get('/f/:token', ({ params, res }) => {
    const f = formByToken(params.token);
    const brand = db.get('SELECT * FROM brands WHERE id = ?', f.brand_id);
    const c = parse(f.config, {});
    const html = page(brand, c.headline || brand.name, `
<h1>${esc(c.headline || `Get email from ${brand.name}`)}</h1>${c.text ? `<p>${esc(c.text)}</p>` : ''}
<form id="f" novalidate>
${c.ask_name ? '<label for="n">First name</label><input id="n" name="first_name" autocomplete="given-name">' : ''}
<label for="e">Email</label><input id="e" name="email" type="email" autocomplete="email" required>
<div class="hp" aria-hidden="true"><label>Website<input name="website" tabindex="-1" autocomplete="off"></label></div>
<p id="err" role="alert" style="color:#b42318;display:none"></p>
<button type="submit">${esc(c.button || 'Sign up')}</button>
<p class="muted" style="margin-top:14px">${esc(c.consent_text || `You will get email from ${brand.name}. Unsubscribe any time.`)}</p>
</form>
<script>
const f=document.getElementById('f'),err=document.getElementById('err');
f.addEventListener('submit',async e=>{e.preventDefault();err.style.display='none';const b=f.querySelector('button');b.disabled=true;
try{const r=await fetch(${JSON.stringify(`/api/v1/forms/${f.token}`)},{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(Object.fromEntries(new FormData(f)))});
const j=await r.json();if(!r.ok)throw new Error(j.error||'Something went wrong. Please try again.');
const h=document.createElement('h1');h.textContent=j.message;h.tabIndex=-1;f.replaceWith(h);h.focus();}
catch(x){err.textContent=x.message;err.style.display='block';b.disabled=false;}});
</script>`);
    sendHtml(res, 200, html, { 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src https: data:" });
    return null;
  }, { public: true, frame: true });

  // ---- tracking ----
  r.get('/t/o/:file', ({ params, res }) => {
    const token = params.file.replace(/\.gif$/, '');
    const m = db.get('SELECT id, brand_id, profile_id, opened_at, subject FROM messages WHERE token = ?', token);
    if (m) {
      db.run('UPDATE messages SET opens = opens + 1, opened_at = COALESCE(opened_at, ?) WHERE id = ?', app.now(), m.id);
      if (!m.opened_at) {
        db.run(`INSERT INTO message_events(message_id, brand_id, type, ts) VALUES(?,?,'open',?)`, m.id, m.brand_id, app.now());
        if (m.profile_id) trackEvent(app, m.brand_id, m.profile_id, { name: 'Opened Email', props: { subject: m.subject, message_id: m.id }, dedupe_key: `open:${m.id}` });
      }
    }
    res.writeHead(200, { 'Content-Type': 'image/gif', 'Content-Length': GIF.length, 'Cache-Control': 'no-store, private' });
    res.end(GIF);
    return null;
  }, { public: true, limit: [600, 60e3] });

  r.get('/t/c/:token', ({ params, query, res }) => {
    let url = '';
    try { url = Buffer.from(String(query.get('u') || ''), 'base64url').toString('utf8'); } catch { /* handled below */ }
    if (!/^https?:\/\//i.test(url) || !app.secrets.verify(params.token + '|' + url, query.get('s'))) fail(400, 'This link is not valid.');
    const m = db.get('SELECT id, brand_id, profile_id, clicked_at, subject FROM messages WHERE token = ?', params.token);
    if (m) {
      db.run('UPDATE messages SET clicks = clicks + 1, clicked_at = COALESCE(clicked_at, ?), opened_at = COALESCE(opened_at, ?) WHERE id = ?', app.now(), app.now(), m.id);
      db.run(`INSERT INTO message_events(message_id, brand_id, type, url, ts) VALUES(?,?,'click',?,?)`, m.id, m.brand_id, url.slice(0, 1000), app.now());
      if (m.profile_id && !m.clicked_at) trackEvent(app, m.brand_id, m.profile_id, { name: 'Clicked Email', props: { subject: m.subject, url, message_id: m.id }, dedupe_key: `click:${m.id}` });
    }
    res.writeHead(302, { Location: url, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
    res.end();
    return null;
  }, { public: true, limit: [600, 60e3] });

  // ---- unsubscribe ----
  const person = (token) => (token === 'sample' ? null : db.get('SELECT * FROM profiles WHERE token = ?', token));
  r.get('/u/:token', ({ params, query, res }) => {
    const p = person(params.token);
    const brand = p ? db.get('SELECT * FROM brands WHERE id = ?', p.brand_id) : null;
    if (!p) {
      sendHtml(res, params.token === 'sample' ? 200 : 404, page(null, 'Unsubscribe', params.token === 'sample'
        ? '<h1>Unsubscribe preview</h1><p>This is where the unsubscribe link in a real email leads. In a preview or test it does nothing.</p>'
        : '<h1>This link has expired</h1><p>Reply to the email you received and ask to be removed.</p>'));
      return null;
    }
    const m = esc(String(query.get('m') || '').slice(0, 60));
    // A button rather than an instant unsubscribe, so mail scanners that open every link do not remove people by accident.
    sendHtml(res, 200, page(brand, 'Unsubscribe', p.status === 'unsubscribed'
      ? `<h1>You are unsubscribed</h1><p>${esc(p.email)} will not get marketing email from ${esc(brand.name)}.</p><form method="post"><input type="hidden" name="action" value="resubscribe"><button class="quiet">That was a mistake, sign me back up</button></form>`
      : `<h1>Unsubscribe from ${esc(brand.name)}?</h1><p>${esc(p.email)} will stop getting marketing email from us.</p><form method="post"><input type="hidden" name="m" value="${m}"><button>Yes, unsubscribe me</button></form>`));
    return null;
  }, { public: true, limit: [60, 60e3] });

  r.post('/u/:token', ({ params, query, body, res }) => {
    const p = person(params.token);
    if (!p) fail(404, 'This link has expired.');
    const brand = db.get('SELECT * FROM brands WHERE id = ?', p.brand_id);
    if (body.action === 'resubscribe') {
      resubscribe(app, p);
      sendHtml(res, 200, page(brand, 'Welcome back', `<h1>You are back on the list</h1><p>${esc(p.email)} will get email from ${esc(brand.name)} again.</p>`));
      return null;
    }
    const changed = unsubscribe(app, p, body['List-Unsubscribe'] ? 'one-click' : 'link');
    const mt = String(body.m || query.get('m') || '');
    const msg = mt && db.get('SELECT id FROM messages WHERE token = ? AND brand_id = ?', mt, p.brand_id);
    if (changed && msg) db.run(`INSERT INTO message_events(message_id, brand_id, type, ts) VALUES(?,?,'unsubscribe',?)`, msg.id, p.brand_id, app.now());
    sendHtml(res, 200, page(brand, 'Unsubscribed', `<h1>Done. You are unsubscribed.</h1><p>${esc(p.email)} will not get marketing email from ${esc(brand.name)}.</p><form method="post"><input type="hidden" name="action" value="resubscribe"><button class="quiet">That was a mistake, sign me back up</button></form>`));
    return null;
  }, { public: true, limit: [60, 60e3] });

  // ---- Resend webhooks: bounces and spam complaints ----
  // Signed with the Svix scheme: HMAC-SHA256 over "<id>.<timestamp>.<body>" using the endpoint's signing secret.
  r.post('/hooks/resend/:key', ({ req, params, body }) => {
    const brand = db.get('SELECT * FROM brands WHERE public_key = ?', params.key) || fail(404, 'Unknown endpoint.');
    const secret = app.secrets.decrypt(brand.provider_config).webhook_secret;
    if (!secret) fail(400, 'No webhook signing secret is saved for this brand.');
    const id = String(req.headers['svix-id'] || '');
    const ts = String(req.headers['svix-timestamp'] || '');
    const raw = body.__raw || Buffer.alloc(0);
    if (!id || !ts || Math.abs(app.now() / 1000 - Number(ts)) > 300) fail(400, 'Stale or unsigned webhook.');
    const want = crypto.createHmac('sha256', Buffer.from(secret.replace(/^whsec_/, ''), 'base64')).update(`${id}.${ts}.${raw.toString('utf8')}`).digest();
    const ok = String(req.headers['svix-signature'] || '').split(' ').some((part) => {
      const got = Buffer.from(part.split(',')[1] || '', 'base64');
      return got.length === want.length && crypto.timingSafeEqual(got, want);
    });
    if (!ok) fail(401, 'Bad webhook signature.');
    const d = body.data || {};
    let msg = d.email_id ? db.get('SELECT * FROM messages WHERE provider_id = ? AND brand_id = ?', String(d.email_id), brand.id) : null;
    if (!msg) {
      // The report can arrive a moment before we have stored the service's id. Fall back to a recent email from this brand to that address.
      const addr = String(Array.isArray(d.to) ? d.to[0] : d.to || '').trim().toLowerCase();
      if (addr) msg = db.get(`SELECT * FROM messages WHERE brand_id = ? AND to_email = ? AND status IN ('sent','sending') AND created_at >= ? ORDER BY id DESC LIMIT 1`, brand.id, addr, app.now() - 3 * 86400e3);
    }
    // Only act on mail this brand sent. An event for another brand's message (shared sending account) is ignored here.
    if (!msg) return { ok: true, ignored: true };
    const to = msg.to_email;
    const record = (type) => { if (msg) db.run('INSERT INTO message_events(message_id, brand_id, type, ts) VALUES(?,?,?,?)', msg.id, brand.id, type, app.now()); };
    if (body.type === 'email.complained') { record('complaint'); if (to) suppress(app, brand.id, to, 'complaint'); }
    else if (body.type === 'email.bounced') {
      record('bounce');
      const kind = String(d.bounce?.type || '').toLowerCase();
      // Only a permanent failure blocks the address. A full inbox or a temporary error does not.
      if (to && !/transient|temporary|soft/.test(kind)) suppress(app, brand.id, to, 'bounce');
      if (msg) db.run(`UPDATE messages SET reason = ? WHERE id = ?`, 'bounced: ' + String(d.bounce?.message || kind || 'rejected by the receiving server').slice(0, 300), msg.id);
    } else if (body.type === 'email.delivered') record('delivered');
    return { ok: true };
  }, { public: true, limit: [1200, 60e3] });
}
