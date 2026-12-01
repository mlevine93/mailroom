// People, lists, events and consent. Every function is scoped to one brand.
import { rand } from './crypto.js';
import { parse } from './db.js';
import { triggerFlows } from './flows.js';

export const normEmail = (e) => String(e || '').trim().toLowerCase();
export const validEmail = (e) => e.length <= 254 && /^[^\s@<>(),;:"\\]+@[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i.test(e);

// Statuses: subscribed (may get marketing), none (no marketing consent on record; transactional only),
// unsubscribed, bounced, complained.
const BLOCKED = ['bounced', 'complained'];

function cleanProps(props) {
  const out = {};
  if (!props || typeof props !== 'object') return out;
  for (const [k, v] of Object.entries(props).slice(0, 100)) {
    const key = String(k).trim().slice(0, 80);
    if (!key || v == null || typeof v === 'object') continue;
    out[key] = typeof v === 'string' ? v.slice(0, 2000) : v;
  }
  return out;
}

export const getProfile = (app, brandId, id) => app.db.get('SELECT * FROM profiles WHERE id = ? AND brand_id = ?', id, brandId);
export const isSuppressed = (app, brandId, email) => !!app.db.get('SELECT 1 AS x FROM suppressions WHERE brand_id = ? AND email = ?', brandId, email);

// Create or update a person. consent: true means they asked for marketing email just now (form, checkout tick box).
// resubscribe: true only when the person themself opted back in.
export function upsertProfile(app, brandId, data, { consent = false, source = '', resubscribe = false, status = null } = {}) {
  const email = normEmail(data.email);
  if (!validEmail(email)) throw Object.assign(new Error('That email address does not look right.'), { status: 400 });
  const now = app.now();
  const existing = app.db.get('SELECT * FROM profiles WHERE brand_id = ? AND email = ?', brandId, email);
  const suppressed = isSuppressed(app, brandId, email);
  if (!existing) {
    let st = status || (consent ? 'subscribed' : 'none');
    if (suppressed && st === 'subscribed') st = 'none';
    const id = app.db.insert(
      `INSERT INTO profiles(brand_id, email, first_name, last_name, props, status, consent_source, consent_at, token, created_at, updated_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
      brandId, email, String(data.first_name || '').slice(0, 120), String(data.last_name || '').slice(0, 120),
      JSON.stringify(cleanProps(data.props)), st, st === 'subscribed' ? String(source).slice(0, 200) : '',
      st === 'subscribed' ? now : null, rand(18), data.created_at || now, now);
    return { profile: getProfile(app, brandId, id), created: true };
  }
  const props = { ...parse(existing.props, {}), ...cleanProps(data.props) };
  let st = existing.status;
  if (status && !BLOCKED.includes(existing.status)) {
    // An imported status never downgrades protection: unsubscribed stays unsubscribed unless import says subscribed AND it was 'none'.
    if (status === 'unsubscribed') st = 'unsubscribed';
    else if (status === 'subscribed' && existing.status === 'none') st = 'subscribed';
  } else if (consent && !suppressed) {
    if (existing.status === 'none') st = 'subscribed';
    else if (existing.status === 'unsubscribed' && resubscribe) st = 'subscribed';
  }
  const gained = st === 'subscribed' && existing.status !== 'subscribed';
  app.db.run(
    `UPDATE profiles SET first_name = ?, last_name = ?, props = ?, status = ?, consent_source = ?, consent_at = ?, updated_at = ? WHERE id = ?`,
    data.first_name != null && data.first_name !== '' ? String(data.first_name).slice(0, 120) : existing.first_name,
    data.last_name != null && data.last_name !== '' ? String(data.last_name).slice(0, 120) : existing.last_name,
    JSON.stringify(props), st, gained ? String(source).slice(0, 200) : existing.consent_source,
    gained ? now : existing.consent_at, now, existing.id);
  return { profile: getProfile(app, brandId, existing.id), created: false };
}

export function addToList(app, brandId, listId, profileId, { source = '', trigger = true } = {}) {
  const list = app.db.get('SELECT id FROM lists WHERE id = ? AND brand_id = ?', listId, brandId);
  if (!list) throw Object.assign(new Error('List not found.'), { status: 404 });
  const r = app.db.run('INSERT OR IGNORE INTO list_members(list_id, profile_id, added_at, source) VALUES(?,?,?,?)', listId, profileId, app.now(), String(source).slice(0, 200));
  const added = Number(r.changes) > 0;
  if (added && trigger) triggerFlows(app, brandId, profileId, { type: 'list_join', list_id: listId });
  return added;
}

// Record something a person did. dedupe_key makes retried webhooks safe: the same key is stored once.
export function trackEvent(app, brandId, profileId, { name, props = {}, value = null, ts = null, dedupe_key = null }, { trigger = true } = {}) {
  const n = String(name || '').trim().slice(0, 120);
  if (!n) throw Object.assign(new Error('Event name is required.'), { status: 400 });
  const when = Number.isFinite(Number(ts)) && Number(ts) > 0 ? Number(ts) : app.now();
  const p = props && typeof props === 'object' && !Array.isArray(props) ? props : {};
  const json = JSON.stringify(p);
  if (json.length > 16000) throw Object.assign(new Error('The event details are too large (16,000 characters at most).'), { status: 400 });
  const r = app.db.run(
    'INSERT OR IGNORE INTO events(brand_id, profile_id, name, props, value, ts, dedupe_key) VALUES(?,?,?,?,?,?,?)',
    brandId, profileId, n, json, value == null || value === '' || !Number.isFinite(Number(value)) ? null : Number(value),
    when, dedupe_key ? String(dedupe_key).slice(0, 200) : null);
  if (Number(r.changes) === 0) return { recorded: false };
  if (trigger) triggerFlows(app, brandId, profileId, { type: 'event', name: n, props: p });
  return { recorded: true, id: Number(r.lastInsertRowid) };
}

// Stop anything still on its way to this person.
function cancelPending(app, profileId, reason, { marketingOnly }) {
  const now = app.now();
  if (marketingOnly) {
    app.db.run(
      `UPDATE messages SET status = 'skipped', reason = ? WHERE profile_id = ? AND status = 'queued'
         AND (kind = 'campaign' OR (kind = 'flow' AND flow_id IN (SELECT id FROM flows WHERE kind = 'marketing')))`, reason, profileId);
    app.db.run(
      `UPDATE flow_runs SET status = 'exited', exit_reason = ?, finished_at = ?, next_at = NULL
        WHERE profile_id = ? AND status = 'active' AND flow_id IN (SELECT id FROM flows WHERE kind = 'marketing')`, reason, now, profileId);
  } else {
    app.db.run(`UPDATE messages SET status = 'skipped', reason = ? WHERE profile_id = ? AND status = 'queued'`, reason, profileId);
    app.db.run(`UPDATE flow_runs SET status = 'exited', exit_reason = ?, finished_at = ?, next_at = NULL WHERE profile_id = ? AND status = 'active'`, reason, now, profileId);
  }
}

export function unsubscribe(app, profile, source = 'link') {
  if (profile.status === 'unsubscribed') return false;
  app.db.tx(() => {
    if (!BLOCKED.includes(profile.status)) app.db.run(`UPDATE profiles SET status = 'unsubscribed', updated_at = ? WHERE id = ?`, app.now(), profile.id);
    cancelPending(app, profile.id, 'unsubscribed', { marketingOnly: true });
    trackEvent(app, profile.brand_id, profile.id, { name: 'Unsubscribed', props: { source } }, { trigger: false });
  });
  return true;
}

export function resubscribe(app, profile, source = 'resubscribe page') {
  if (profile.status !== 'unsubscribed' || isSuppressed(app, profile.brand_id, profile.email)) return false;
  app.db.run(`UPDATE profiles SET status = 'subscribed', consent_source = ?, consent_at = ?, updated_at = ? WHERE id = ?`, source, app.now(), app.now(), profile.id);
  return true;
}

// Hard bounce or spam complaint: never mail this address again from this brand, by any path.
export function suppress(app, brandId, email, reason) {
  const e = normEmail(email);
  if (!e) return;
  const status = reason === 'complaint' ? 'complained' : reason === 'bounce' ? 'bounced' : null;
  app.db.tx(() => {
    app.db.run('INSERT OR IGNORE INTO suppressions(brand_id, email, reason, ts) VALUES(?,?,?,?)', brandId, e, String(reason).slice(0, 60), app.now());
    const p = app.db.get('SELECT * FROM profiles WHERE brand_id = ? AND email = ?', brandId, e);
    if (!p) return;
    if (status) app.db.run('UPDATE profiles SET status = ?, updated_at = ? WHERE id = ?', status, app.now(), p.id);
    cancelPending(app, p.id, reason, { marketingOnly: false });
    trackEvent(app, brandId, p.id, { name: reason === 'complaint' ? 'Marked as Spam' : reason === 'bounce' ? 'Bounced' : 'Suppressed', props: {} }, { trigger: false });
  });
}
