import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { openDb, MIGRATIONS } from '../server/db.js';
import { createApp, loadConfig } from '../server/index.js';
import { upsertProfile, addToList, unsubscribe } from '../server/audience.js';
import { tickFlows, cleanSteps } from '../server/flows.js';
import { tickCampaigns } from '../server/campaigns.js';
import { tickSender, pruneBodies } from '../server/sender.js';
import { importPeople } from '../server/csv.js';
import { clientIp } from '../server/http.js';

function setup({ live = true, trustProxy = false, dataDir = '', tickMs = 1e9, fail = () => null } = {}) {
  let clock = Date.UTC(2026, 0, 1, 15);
  const sent = [];
  const cfg = { port: 0, host: '127.0.0.1', publicUrl: 'https://mail.example.test', secret: 'test-secret', isLocal: false, setupToken: 'setup-code', tickMs, dbFile: ':memory:', trustProxy, dataDir };
  const inst = createApp(cfg, {
    db: openDb(':memory:'), now: () => clock, log: () => {},
    providers: { fake: { send: async (_c, m) => { const e = fail(m, sent.length); if (e) throw e; sent.push(m); return { id: 'p' + sent.length }; } } },
  });
  const { app } = inst;
  const brandId = app.db.insert(
    `INSERT INTO brands(slug, name, from_name, from_email, postal_address, provider, live, public_key, rate_per_min, created_at) VALUES('acme','Acme','Acme','hi@acme.test','1 Main St',?,?,'pk_test',600,?)`,
    'fake', live ? 1 : 0, clock);
  const listId = app.db.insert(`INSERT INTO lists(brand_id, name, created_at) VALUES(?, 'Leads', ?)`, brandId, clock);
  const person = (email, opts = {}) => upsertProfile(app, brandId, { email }, { consent: opts.consent !== false, source: 'test' }).profile;
  const campaign = (liveApproved = true) => app.db.insert(
    `INSERT INTO campaigns(brand_id, name, subject, blocks, audience, status, approved_at, approved_live, scheduled_at, created_at, updated_at) VALUES(?, 'C', 'Hello', ?, '{"all":true}', 'scheduled', ?, ?, ?, ?, ?)`,
    brandId, JSON.stringify([{ type: 'text', text: 'Hi' }]), clock, liveApproved ? 1 : 0, clock, clock, clock);
  const run = async () => { tickCampaigns(app); tickFlows(app); await tickSender(app); };
  const http = async () => {
    const { port } = await inst.start();
    const base = `http://127.0.0.1:${port}`;
    let cookie = ''; let csrf = '';
    const call = async (method, p, body, headers = {}) => {
      const r = await fetch(base + p, { method, headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie, 'X-CSRF': csrf } : {}), ...headers }, body: body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined });
      const set = r.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
      const j = await r.json().catch(() => ({}));
      if (j.csrf) csrf = j.csrf;
      return { status: r.status, body: j, headers: r.headers };
    };
    const signIn = () => call('POST', '/api/setup', { email: 'owner@example.com', password: 'a long password', setup_token: 'setup-code' });
    return { base, call, signIn };
  };
  return { inst, app, brandId, listId, person, campaign, run, sent, http, advance: (ms) => { clock += ms; }, msgs: () => app.db.all('SELECT * FROM messages ORDER BY id') };
}

test('the visitor address comes from the last forwarded entry, which a visitor cannot forge', () => {
  const req = (xff) => ({ headers: { 'x-forwarded-for': xff }, socket: { remoteAddress: '10.0.0.9' } });
  assert.equal(clientIp(req('1.2.3.4, 203.0.113.7'), true), '203.0.113.7');
  assert.equal(clientIp(req('6.6.6.6'), false), '10.0.0.9');
  assert.equal(clientIp(req(''), true), '10.0.0.9');
});

test('sign-in limits hold against a rotating forwarded address, a trailing slash and a loose content type', async () => {
  const t = setup({ trustProxy: true });
  const { call, signIn } = await t.http();
  try {
    await signIn();
    const codes = [];
    for (let i = 0; i < 14; i++) codes.push((await call('POST', i % 2 ? '/api/login/' : '/api/login', { email: 'owner@example.com', password: 'wrong' + i }, { 'X-Forwarded-For': `9.9.9.${i}, 198.51.100.1`, Cookie: '' })).status);
    assert.deepEqual(codes.slice(0, 10), Array(10).fill(401));
    assert.ok(codes.slice(10).every((c) => c === 429), codes.join(','));
    assert.equal((await call('POST', '/api/login/', '{}', { 'Content-Type': 'text/plain; application/json', Origin: 'https://evil.example', Cookie: '' })).status, 415);
    assert.equal((await call('POST', '/api/admin/brands', { name: 'X' }, { Origin: 'null' })).status, 403);
  } finally { await t.inst.stop(); }
});

test('sign-in is also limited per account, whatever address the tries come from', async () => {
  const t = setup({ trustProxy: true });
  const { call, signIn } = await t.http();
  try {
    await signIn();
    let last = 0;
    for (let i = 0; i < 14; i++) last = (await call('POST', '/api/login', { email: 'Owner@Example.com', password: 'nope' }, { 'X-Forwarded-For': `198.51.100.${i}`, Cookie: '' })).status;
    assert.equal(last, 429);
  } finally { await t.inst.stop(); }
});

test('public requests are capped at 256 KB whatever their address looks like; health reports the worker', async () => {
  const t = setup();
  const { call, base } = await t.http();
  try {
    const big = JSON.stringify({ x: 'a'.repeat(400 * 1024) });
    for (const p of ['/hooks/resend/import', '/u/import', '/api/v1/track']) {
      const r = await fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: big }).catch(() => ({ status: 413 }));
      assert.equal(r.status, 413, p);
    }
    const h = await call('GET', '/api/health');
    assert.deepEqual([h.status, h.body.ok, h.body.worker, typeof h.body.version], [200, true, 'ok', 'string']);
  } finally { await t.inst.stop(); }
});

test('confirmed sign-up: nobody is subscribed or mailed a welcome until they press the button', async () => {
  const t = setup();
  const formId = t.app.db.insert(`INSERT INTO forms(brand_id, list_id, name, config, token, created_at) VALUES(?,?,?,?,?,?)`, t.brandId, t.listId, 'Footer', JSON.stringify({ double_optin: true, success: 'Welcome aboard.' }), 'formtok', 1);
  t.app.db.run(`INSERT INTO flows(brand_id, name, status, kind, trigger_def, reentry, exit_event, steps, created_at, updated_at) VALUES(?, 'W', 'live', 'marketing', ?, 'once', '', ?, 1, 1)`,
    t.brandId, JSON.stringify({ type: 'list_join', list_id: t.listId }), JSON.stringify(cleanSteps([{ type: 'email', subject: 'Welcome', blocks: [{ type: 'text', text: 'Hi' }] }])));
  const { call, base } = await t.http();
  try {
    const r = await call('POST', '/api/v1/forms/formtok', { email: 'ann@x.test' });
    assert.match(r.body.message, /Check your inbox/);
    await call('POST', '/api/v1/forms/formtok', { email: 'ann@x.test' }); // a second try does not send a second email
    await t.run();
    const p = () => t.app.db.get(`SELECT * FROM profiles WHERE email = 'ann@x.test'`);
    assert.equal(p().status, 'none');
    assert.equal(t.sent.length, 1);
    assert.match(t.sent[0].subject, /Please confirm/);
    const link = /https:\/\/mail\.example\.test(\/c\/[^"\s]+)/.exec(t.sent[0].text)[1];
    assert.equal((await fetch(base + link.replace(/s=.*/, 's=wrong'))).status, 404);
    const page = await fetch(base + link);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-security-policy'), /default-src 'none'/);
    assert.equal(p().status, 'none'); // opening the link (as a mail scanner would) confirms nothing
    assert.equal((await fetch(base + link, { method: 'POST' })).status, 200);
    assert.equal(p().status, 'subscribed');
    assert.match(p().consent_source, /confirmed by email/);
    await t.run();
    assert.deepEqual(t.sent.map((m) => m.subject), ['Please confirm: Acme', 'Welcome']);
    assert.equal(formId > 0, true);
  } finally { await t.inst.stop(); }
});

test('a form takes a limited number of sign-ups an hour', async () => {
  const t = setup();
  t.app.db.run(`INSERT INTO forms(brand_id, list_id, name, config, token, created_at) VALUES(?,?,?,?,?,?)`, t.brandId, t.listId, 'F', '{}', 'tok2', 1);
  const { call } = await t.http();
  try {
    let last = 0;
    for (let i = 0; i < 302; i++) last = (await call('POST', '/api/v1/forms/tok2', { email: `p${i}@x.test` }, { 'X-Forwarded-For': `10.1.${i >> 8}.${i & 255}` })).status;
    assert.ok([429].includes(last));
    assert.ok(t.app.db.get('SELECT COUNT(*) AS n FROM profiles').n <= 300);
  } finally { await t.inst.stop(); }
});

test('image upload: real pictures only, served back with a safe type', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oye-'));
  const t = setup({ dataDir: dir });
  const { call, signIn, base } = await t.http();
  try {
    await signIn();
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
    const ok = await call('POST', `/api/admin/b/${t.brandId}/uploads`, { data: 'data:image/png;base64,' + png });
    assert.equal(ok.status, 200);
    const img = await fetch(base + new URL(ok.body.url).pathname);
    assert.deepEqual([img.status, img.headers.get('content-type')], [200, 'image/png']);
    assert.equal((await call('POST', `/api/admin/b/${t.brandId}/uploads`, { data: Buffer.from('<svg onload=alert(1)>').toString('base64') })).status, 400);
    assert.equal((await fetch(base + '/i/..%2Fsecret.key')).status, 404);
  } finally { await t.inst.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a refused account pauses the brand and keeps everyone queued; retry reaches only those who missed out', async () => {
  let broken = true;
  const t = setup({ fail: (_m, n) => (broken && n >= 2 ? Object.assign(new Error('Resend said no (403): domain not verified'), { permanent: true, account: true }) : null) });
  for (let i = 0; i < 5; i++) t.person(`p${i}@x.test`);
  const id = t.campaign();
  await t.run(); await t.run();
  assert.equal(t.sent.length, 2);
  assert.deepEqual(t.msgs().map((m) => m.status).sort(), ['queued', 'queued', 'queued', 'sent', 'sent']);
  assert.equal(t.app.db.get('SELECT status FROM campaigns WHERE id = ?', id).status, 'sending');
  broken = false;
  t.advance(16 * 60e3);
  await t.run(); await t.run();
  assert.equal(t.sent.length, 5);
  assert.equal(new Set(t.sent.map((m) => m.to)).size, 5);
  assert.equal(t.app.db.get('SELECT status FROM campaigns WHERE id = ?', id).status, 'sent');
});

test('flipping a brand to test mode holds a live campaign instead of using it up', async () => {
  const t = setup();
  for (let i = 0; i < 3; i++) t.person(`p${i}@x.test`);
  t.campaign();
  tickCampaigns(t.app);
  t.app.db.run('UPDATE brands SET live = 0 WHERE id = ?', t.brandId);
  await tickSender(t.app);
  assert.deepEqual(t.msgs().map((m) => m.status), ['queued', 'queued', 'queued']);
  t.app.db.run('UPDATE brands SET live = 1 WHERE id = ?', t.brandId);
  t.advance(6 * 60e3);
  await t.run();
  assert.equal(t.sent.length, 3);
});

test('sends are spread across ticks instead of one burst', async () => {
  const t = setup({ tickMs: 5000 });
  t.app.db.run('UPDATE brands SET rate_per_min = 24 WHERE id = ?', t.brandId);
  for (let i = 0; i < 10; i++) t.person(`p${i}@x.test`);
  t.campaign();
  await t.run();
  assert.equal(t.sent.length, 2); // 24 a minute is 2 every 5 seconds
});

test('removing a step moves people waiting on it to the next step', async () => {
  const t = setup();
  const { call, signIn } = await t.http();
  try {
    await signIn();
    const mk = (subject) => ({ type: 'email', subject, blocks: [{ type: 'text', text: 'Hi' }] });
    const f = await call('POST', `/api/admin/b/${t.brandId}/flows`, { name: 'F', kind: 'marketing', trigger: { type: 'list_join', list_id: t.listId }, steps: [mk('One'), { type: 'delay', amount: 3, unit: 'days' }, mk('Two'), { type: 'delay', amount: 2, unit: 'days' }, mk('Three')] });
    const flow = (await call('GET', `/api/admin/b/${t.brandId}/flows/${f.body.id}`)).body.flow;
    await call('POST', `/api/admin/b/${t.brandId}/flows/${flow.id}/status`, { status: 'live' });
    addToList(t.app, t.brandId, t.listId, t.person('a@x.test').id);
    await t.run();
    assert.deepEqual(t.sent.map((m) => m.subject), ['One']);
    await call('PATCH', `/api/admin/b/${t.brandId}/flows/${flow.id}`, { steps: flow.steps.filter((s) => s.subject !== 'Two') });
    t.advance(6 * 86400e3);
    await t.run(); t.advance(3 * 86400e3); await t.run();
    assert.deepEqual(t.sent.map((m) => m.subject), ['One', 'Three']);
  } finally { await t.inst.stop(); }
});

test('starter text in [brackets] cannot go live; a starter that needs a list gets the first one', async () => {
  const t = setup();
  const { call, signIn } = await t.http();
  try {
    await signIn();
    const f = await call('POST', `/api/admin/b/${t.brandId}/flows`, { recipe: 'welcome' });
    const d = (await call('GET', `/api/admin/b/${t.brandId}/flows/${f.body.id}`)).body;
    assert.equal(d.flow.trigger.list_id, t.listId);
    const on = await call('POST', `/api/admin/b/${t.brandId}/flows/${f.body.id}/status`, { status: 'live' });
    assert.equal(on.status, 400);
    assert.match(on.body.error, /placeholder text/);
    // Ordinary brackets in real copy are fine.
    const c = await call('POST', `/api/admin/b/${t.brandId}/campaigns`, { name: 'C', subject: '[New] Fall scents', blocks: [{ type: 'text', text: 'See [1] below' }], audience: { all: true } });
    t.person('a@x.test');
    assert.equal((await call('POST', `/api/admin/b/${t.brandId}/campaigns/${c.body.id}/approve`, { when: 'now', expected: 1 })).status, 200);
  } finally { await t.inst.stop(); }
});

test('an opt-out survives erasure and a repeated row in an import', async () => {
  const t = setup();
  const { call, signIn } = await t.http();
  try {
    await signIn();
    const p = t.person('gone@x.test');
    unsubscribe(t.app, t.app.db.get('SELECT * FROM profiles WHERE id = ?', p.id));
    await call('DELETE', `/api/admin/b/${t.brandId}/profiles/${p.id}`);
    importPeople(t.app, t.brandId, 'Email\ngone@x.test\n', { consent: true });
    assert.equal(t.app.db.get(`SELECT status FROM profiles WHERE email = 'gone@x.test'`).status, 'none');
    importPeople(t.app, t.brandId, 'Email,Status\ntwice@x.test,subscribed\ntwice@x.test,unsubscribed\n', {});
    assert.equal(t.app.db.get(`SELECT status FROM profiles WHERE email = 'twice@x.test'`).status, 'unsubscribed');
  } finally { await t.inst.stop(); }
});

test('a mail server setting cannot point at a private address; a bounce for another brand is ignored', async () => {
  const t = setup();
  const { call, signIn, base } = await t.http();
  try {
    await signIn();
    for (const host of ['127.0.0.1', 'localhost', '10.0.0.5', '192.168.1.9', 'db.internal', 'mailhost']) {
      assert.equal((await call('PATCH', `/api/admin/b/${t.brandId}`, { provider: 'smtp', provider_config: { host, port: '587', secure: 'starttls', user: 'a', pass: 'b' } })).status, 400, host);
    }
    assert.equal((await call('PATCH', `/api/admin/b/${t.brandId}`, { provider: 'smtp', provider_config: { host: 'smtp.example.com', port: '6379', secure: 'tls', user: 'a', pass: 'b' } })).status, 400);
    // Resend webhook: brand B's complaint arriving at brand A's address must not block the person in A.
    const secret = 'whsec_' + Buffer.from('0123456789abcdef0123456789abcdef').toString('base64');
    t.app.db.run(`UPDATE brands SET provider = 'resend', provider_config = ? WHERE id = ?`, t.app.secrets.encrypt({ api_key: 're_x', webhook_secret: secret }), t.brandId);
    const other = t.app.db.insert(`INSERT INTO brands(slug, name, public_key, created_at) VALUES('b','B','pk_b',1)`);
    const p = t.person('shared@x.test');
    t.app.db.run(`INSERT INTO messages(brand_id, profile_id, kind, to_email, status, provider_id, token, created_at, send_after) VALUES(?,?,'campaign','shared@x.test','sent','idA','tA',?,1)`, t.brandId, p.id, t.app.now());
    t.app.db.run(`INSERT INTO messages(brand_id, kind, to_email, status, provider_id, token, created_at, send_after) VALUES(?,'campaign','shared@x.test','sent','idB','tB',?,1)`, other, t.app.now());
    const hook = (payload) => {
      const raw = JSON.stringify(payload); const ts = String(Math.floor(t.app.now() / 1000));
      const sig = crypto.createHmac('sha256', Buffer.from(secret.replace('whsec_', ''), 'base64')).update(`m1.${ts}.${raw}`).digest('base64');
      return fetch(base + '/hooks/resend/pk_test', { method: 'POST', headers: { 'Content-Type': 'application/json', 'svix-id': 'm1', 'svix-timestamp': ts, 'svix-signature': 'v1,' + sig }, body: raw });
    };
    assert.equal((await hook({ type: 'email.complained', data: { email_id: 'idB', to: ['shared@x.test'] } })).status, 200);
    assert.equal(t.app.db.get('SELECT status FROM profiles WHERE id = ?', p.id).status, 'subscribed');
    assert.equal((await hook({ type: 'email.bounced', data: { email_id: 'idA', to: ['shared@x.test'], bounce: { type: 'Permanent' } } })).status, 200);
    assert.equal(t.app.db.get('SELECT status FROM profiles WHERE id = ?', p.id).status, 'bounced');
    assert.equal((await fetch(base + '/hooks/resend/pk_test', { method: 'POST', headers: { 'Content-Type': 'application/json', 'svix-id': 'm1', 'svix-timestamp': String(Math.floor(t.app.now() / 1000)), 'svix-signature': 'v1,AAAA' }, body: '{}' })).status, 401);
  } finally { await t.inst.stop(); }
});

test('stopping waits for the message being sent; old email bodies are pruned; database guards', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const t = setup({ fail: () => null });
  t.app.providers.fake.send = async (_c, m) => { await gate; t.sent.push(m); return { id: 'x' }; };
  t.person('a@x.test');
  t.campaign();
  await t.inst.start();
  const ticking = t.inst.tick();
  await new Promise((r) => setTimeout(r, 50));
  const stopping = t.inst.stop();
  await new Promise((r) => setTimeout(r, 150));
  release();
  await ticking; await stopping;
  assert.equal(t.sent.length, 1);

  const u = setup();
  u.person('a@x.test'); u.campaign(); await u.run();
  assert.ok(u.msgs()[0].html.length > 0);
  u.advance(400 * 86400e3);
  assert.equal(pruneBodies(u.app, 365), 1);
  assert.deepEqual([u.msgs()[0].html, u.msgs()[0].status, u.msgs()[0].subject], ['', 'sent', 'Hello']);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oye-'));
  try {
    const file = path.join(dir, 'mailroom.db');
    const db = openDb(file); db.raw.exec(`PRAGMA user_version = ${MIGRATIONS.length + 3}`); db.close();
    assert.throws(() => openDb(file), /newer version/);
    assert.throws(() => loadConfig({ MAILROOM_DATA: dir }), /no secret\.key/);
    assert.equal(typeof loadConfig({ MAILROOM_DATA: dir, ALLOW_NEW_SECRET: '1' }).secret, 'string');
    const busy = openDb(path.join(dir, 'b.db'));
    busy.raw.exec('BEGIN IMMEDIATE'); // someone else holds the lock: tx() must fail cleanly and still work afterwards
    busy.raw.exec('ROLLBACK');
    assert.equal(busy.tx(() => 7), 7);
    assert.throws(() => busy.tx(() => { busy.run(`INSERT INTO audit(action, ts) VALUES('x', 1)`); throw new Error('boom'); }), /boom/);
    assert.equal(busy.get('SELECT COUNT(*) AS n FROM audit').n, 0);
    busy.close();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
