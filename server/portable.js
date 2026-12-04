// Copy a brand's setup between installs: settings, look, lists, segments, saved emails, automations and forms.
// People, history, sending-service keys and API keys are never included.
import { parse } from './db.js';
import { rand } from './crypto.js';
import { cleanRules } from './rules.js';
import { cleanSteps, cleanTrigger, walkSteps } from './flows.js';
import { themeOf, cleanBlocks } from './render.js';
import { cleanRichHtml, cleanSigName } from '../web/richtext.js';

const FORMAT = 'mailroom-brand';
const LIMITS = { lists: 200, segments: 200, templates: 500, flows: 200, forms: 100, signatures: 50 };
const MAX_BYTES = 24 * 1024 * 1024;
// A condition on someone's name or address, or a value that looks like an email or phone number, can single out a real person.
const PERSONAL_FIELDS = ['email', 'first_name', 'last_name'];
const looksPersonal = (c) => c?.type === 'prop' && !['set', 'unset'].includes(c.op) && (
  PERSONAL_FIELDS.includes(String(c.field)) || /@/.test(String(c.value ?? '')) || /(\d\D?){7,}/.test(String(c.value ?? '')));
// Its stand-in never matches anyone, so a rule can only get narrower, never wider, after it travels.
const PLACEHOLDER = { type: 'prop', field: 'props.__removed_personal_condition', op: 'set', value: '' };

function scrubRules(rules, dropped) {
  const r = rules && typeof rules === 'object' ? rules : {};
  const conditions = (Array.isArray(r.conditions) ? r.conditions : []).map((c) => {
    if (!looksPersonal(c)) return c;
    dropped.n++;
    return { ...PLACEHOLDER };
  });
  return { ...r, conditions };
}
function scrubSteps(steps, dropped) {
  return (Array.isArray(steps) ? steps : []).map((s) => (s?.type === 'split' ? { ...s, rules: scrubRules(s.rules, dropped), yes: scrubSteps(s.yes, dropped), no: scrubSteps(s.no, dropped) } : s));
}
const str = (v, max) => String(v ?? '').slice(0, max);

// Point every list reference at the matching list in the other install.
function mapRules(rules, map) {
  const r = cleanRules(rules);
  r.conditions = r.conditions.map((c) => {
    if (c.type !== 'list') return c;
    const id = map.get(Number(c.list_id));
    if (!id) throw Object.assign(new Error('The file has a rule that points at a list that is not in the file. Export the brand again.'), { status: 400 });
    return { ...c, list_id: id };
  });
  return r;
}
// Signature blocks point at signature ids, which are new in the imported brand. Unknown ones fall back to the default.
function mapSigBlocks(blocks, sigMap) {
  for (const b of blocks) if (b.type === 'signature') b.signature_id = sigMap.get(Number(b.signature_id)) || 0;
  return blocks;
}
function mapSteps(steps, map, sigMap = new Map()) {
  const out = cleanSteps(steps);
  walkSteps(out, (s) => { if (s.type === 'split') s.rules = mapRules(s.rules, map); if (s.type === 'email') mapSigBlocks(s.blocks, sigMap); });
  return out;
}
function mapTrigger(t, map) {
  const c = cleanTrigger(t);
  if (c.type === 'list_join' && Number(c.list_id)) {
    c.list_id = map.get(Number(c.list_id));
    if (!c.list_id) throw Object.assign(new Error('An automation in the file starts from a list that is not in the file. Export the brand again.'), { status: 400 });
  }
  if (c.type === 'event') c.filter = mapRules(c.filter, map);
  return c;
}

export function exportBrand(app, brandId) {
  const { db } = app;
  const b = db.get('SELECT * FROM brands WHERE id = ?', brandId);
  const dropped = { n: 0 };
  const out = {
    format: FORMAT, version: 1, exported_at: new Date(app.now()).toISOString(),
    brand: {
      name: b.name, from_name: b.from_name, from_email: b.from_email, reply_to: b.reply_to, postal_address: b.postal_address,
      website: b.website, logo_url: b.logo_url, theme: themeOf(b), rate_per_min: b.rate_per_min, track_opens: !!b.track_opens, track_clicks: !!b.track_clicks,
    },
    lists: db.all('SELECT id, name, description FROM lists WHERE brand_id = ? ORDER BY id', brandId),
    segments: db.all('SELECT name, rules FROM segments WHERE brand_id = ? ORDER BY id', brandId).map((s) => ({ name: s.name, rules: scrubRules(parse(s.rules, {}), dropped) })),
    templates: db.all('SELECT name, subject, preheader, mode, blocks, html, from_name, reply_to FROM templates WHERE brand_id = ? ORDER BY id', brandId).map((t) => ({ ...t, blocks: parse(t.blocks, []) })),
    flows: db.all('SELECT name, kind, trigger_def, reentry, exit_event, steps FROM flows WHERE brand_id = ? ORDER BY id', brandId)
      .map((f) => {
        const t = parse(f.trigger_def, {});
        if (t.filter) t.filter = scrubRules(t.filter, dropped);
        return { name: f.name, kind: f.kind, trigger: t, reentry: f.reentry, exit_event: f.exit_event, steps: scrubSteps(parse(f.steps, []), dropped) };
      }),
    forms: db.all('SELECT name, list_id, config FROM forms WHERE brand_id = ? ORDER BY id', brandId).map((f) => ({ name: f.name, list_id: f.list_id, config: parse(f.config, {}) })),
    signatures: db.all('SELECT id, name, html, is_default FROM signatures WHERE brand_id = ? ORDER BY id', brandId).map((s) => ({ ...s, is_default: !!s.is_default })),
  };
  out.notes = dropped.n ? [`${dropped.n} rule condition(s) that could single out a real person were replaced with one that matches nobody. Rebuild them after importing.`] : [];
  for (const [k, max] of Object.entries(LIMITS)) if (out[k].length > max) throw Object.assign(new Error(`This brand has more ${k} than a brand file can carry (${max}).`), { status: 400 });
  if (Buffer.byteLength(JSON.stringify(out), 'utf8') > MAX_BYTES) throw Object.assign(new Error('This brand is too large to export as one file (over 24 MB of email content).'), { status: 400 });
  return out;
}

// Creates a NEW brand from an export. Automations arrive switched off and the brand arrives in test mode.
export function importBrand(app, data) {
  const { db } = app;
  if (!data || data.format !== FORMAT || data.version !== 1) throw Object.assign(new Error('That is not an Own Your Email brand file.'), { status: 400 });
  for (const [k, max] of Object.entries(LIMITS)) {
    if (data[k] != null && !Array.isArray(data[k])) throw Object.assign(new Error(`The brand file's ${k} section is damaged.`), { status: 400 });
    if ((data[k] || []).length > max) throw Object.assign(new Error(`The brand file has more ${k} than Own Your Email accepts (${max}).`), { status: 400 });
  }
  const src = data.brand || {};
  const name = str(src.name, 80).trim() || 'Imported brand';
  const now = app.now();
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'brand';
  let slug = base;
  for (let i = 2; db.get('SELECT 1 AS x FROM brands WHERE slug = ?', slug); i++) slug = `${base}-${i}`;
  const email = (v) => { const e = str(v, 254).trim().toLowerCase(); return /^[^\s@<>]+@[^\s@<>]+\.[a-z]{2,}$/.test(e) ? e : ''; };
  const httpsUrl = (v) => (/^https:\/\//i.test(String(v || '')) ? str(v, 1000) : '');
  return db.tx(() => {
    const id = db.insert(
      `INSERT INTO brands(slug, name, from_name, from_email, reply_to, postal_address, website, logo_url, theme, rate_per_min, track_opens, track_clicks, public_key, created_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      slug, name, str(src.from_name, 120), email(src.from_email), email(src.reply_to), str(src.postal_address, 400), str(src.website, 300),
      httpsUrl(src.logo_url), JSON.stringify(themeOf({ theme: src.theme || {} })), Math.max(1, Math.min(600, Number(src.rate_per_min) || 30)),
      src.track_opens === false ? 0 : 1, src.track_clicks === false ? 0 : 1, 'pk_' + rand(15), now);
    const map = new Map();
    for (const l of (data.lists || [])) {
      map.set(Number(l.id), db.insert('INSERT INTO lists(brand_id, name, description, created_at) VALUES(?,?,?,?)', id, str(l.name, 120) || 'List', str(l.description, 300), now));
    }
    for (const s of (data.segments || [])) {
      db.run('INSERT INTO segments(brand_id, name, rules, created_at) VALUES(?,?,?,?)', id, str(s.name, 120) || 'Segment', JSON.stringify(mapRules(s.rules, map)), now);
    }
    const sigMap = new Map();
    const taken = new Set();
    const wanted = new Set((data.signatures || []).map((s) => cleanSigName(s.name).toLowerCase())); // a suffix must not take a later signature's own name
    let firstDefault = true;
    for (const s of (data.signatures || [])) {
      const def = !!s.is_default && firstDefault;
      if (def) firstDefault = false;
      // Names must stay unique (case aside), because {% signature "Name" %} picks by name.
      const given = cleanSigName(s.name);
      const base = given || 'Signature';
      let name = base;
      for (let n = 2; taken.has(name.toLowerCase()) || (name !== given && wanted.has(name.toLowerCase())); n++) { const end = ` (${n})`; name = base.slice(0, 80 - end.length) + end; }
      taken.add(name.toLowerCase());
      const sid = db.insert('INSERT INTO signatures(brand_id, name, html, is_default, created_at, updated_at) VALUES(?,?,?,?,?,?)', id, name, cleanRichHtml(str(s.html, 50000)), def ? 1 : 0, now, now);
      if (Number(s.id)) sigMap.set(Number(s.id), sid);
    }
    for (const t of (data.templates || [])) {
      db.run('INSERT INTO templates(brand_id, name, subject, preheader, mode, blocks, html, from_name, reply_to, created_at, updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
        id, str(t.name, 120) || 'Email', str(t.subject, 300), str(t.preheader, 300), t.mode === 'html' ? 'html' : 'blocks',
        JSON.stringify(mapSigBlocks(cleanBlocks(t.blocks), sigMap)), str(t.html, 400000), str(t.from_name, 120).replace(/["\r\n<>]/g, '').trim(), email(t.reply_to), now, now);
    }
    let flows = 0;
    for (const f of (data.flows || [])) {
      db.run(`INSERT INTO flows(brand_id, name, status, kind, trigger_def, reentry, exit_event, steps, created_at, updated_at) VALUES(?,?,'draft',?,?,?,?,?,?,?)`,
        id, str(f.name, 120) || 'Automation', f.kind === 'transactional' ? 'transactional' : 'marketing', JSON.stringify(mapTrigger(f.trigger, map)),
        ['once', 'one_at_a_time', 'always'].includes(f.reentry) ? f.reentry : 'once', str(f.exit_event, 120), JSON.stringify(mapSteps(f.steps, map, sigMap)), now, now);
      flows++;
    }
    for (const f of (data.forms || [])) {
      const listId = map.get(Number(f.list_id));
      if (!listId) throw Object.assign(new Error(`The sign-up form "${str(f.name, 120)}" adds people to a list that is not in the file. Export the brand again.`), { status: 400 });
      db.run('INSERT INTO forms(brand_id, list_id, name, config, token, created_at) VALUES(?,?,?,?,?,?)', id, listId, str(f.name, 120) || 'Form', (() => { const j = JSON.stringify(f.config && typeof f.config === 'object' && !Array.isArray(f.config) ? { double_optin: true, ...f.config } : { double_optin: true }); return j.length <= 5000 ? j : JSON.stringify({ double_optin: true }); })(), rand(12), now);
    }
    db.run('INSERT INTO audit(brand_id, action, detail, ts) VALUES(?,?,?,?)', id, 'brand.import', `${map.size} lists, ${flows} automations`, now);
    return { id, lists: map.size, flows };
  });
}
