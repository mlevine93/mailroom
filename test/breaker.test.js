// The circuit breaker: too many hard bounces or spam reports stop marketing mail until someone resumes it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.js';
import { createApp } from '../server/index.js';
import { upsertProfile } from '../server/audience.js';
import { tickFlows } from '../server/flows.js';
import { tickCampaigns } from '../server/campaigns.js';
import { tickSender } from '../server/sender.js';
import { verdict, reportsStatus, BREAKER, onReport } from '../server/breaker.js';

function setup() {
  let clock = Date.UTC(2026, 0, 1, 15);
  const sent = [];
  const cfg = { port: 0, host: '127.0.0.1', publicUrl: 'https://mail.example.test', secret: 'test-secret', isLocal: false, setupToken: 'setup-code', tickMs: 1e9, dbFile: ':memory:', trustProxy: false, dataDir: '' };
  const inst = createApp(cfg, {
    db: openDb(':memory:'), now: () => clock, log: () => {},
    providers: { fake: { send: async (_c, m) => { sent.push(m); return { id: 'p' + sent.length }; } } },
  });
  const { app } = inst;
  const brandId = app.db.insert(
    `INSERT INTO brands(slug, name, from_name, from_email, postal_address, provider, live, public_key, rate_per_min, created_at) VALUES('acme','Acme','Acme','hi@acme.test','1 Main St','fake',1,'pk_test',600,?)`, clock);
  const person = (email) => upsertProfile(app, brandId, { email }, { consent: true, source: 'test' }).profile;
  const campaign = () => app.db.insert(
    `INSERT INTO campaigns(brand_id, name, subject, blocks, audience, status, approved_at, approved_live, scheduled_at, created_at, updated_at) VALUES(?, 'C', 'Hello', ?, '{"all":true}', 'scheduled', ?, 1, ?, ?, ?)`,
    brandId, JSON.stringify([{ type: 'text', text: 'Hi' }]), clock, clock, clock, clock);
  const run = async () => { tickCampaigns(app); tickFlows(app); await tickSender(app); };
  const event = (msgId, type) => app.db.run(`INSERT INTO message_events(message_id, brand_id, type, ts) VALUES(?,?,?,?)`, msgId, brandId, type, clock);
  const http = async () => {
    const { port } = await inst.start();
    const base = `http://127.0.0.1:${port}`;
    let cookie = ''; let csrf = '';
    const call = async (method, p, body) => {
      const r = await fetch(base + p, { method, headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie, 'X-CSRF': csrf } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
      const set = r.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
      const j = await r.json().catch(() => ({}));
      if (j.csrf) csrf = j.csrf;
      return { status: r.status, body: j };
    };
    await call('POST', '/api/setup', { email: 'owner@example.com', password: 'a long password', setup_token: 'setup-code' });
    return call;
  };
  return { inst, app, brandId, person, campaign, run, event, sent, http, advance: (ms) => { clock += ms; }, msgs: () => app.db.all('SELECT * FROM messages ORDER BY id') };
}

test('breaker limits: enough mail to judge, more than one report, strictly over the line', () => {
  assert.equal(verdict({ sent: 99, bounces: 50, complaints: 50 }), null); // too few to judge
  assert.equal(verdict({ sent: 100, bounces: 2, complaints: 1 }), null); // 2% is not over; one complaint is never enough
  assert.match(verdict({ sent: 100, bounces: 3, complaints: 0 }), /3 of the last 100 emails went to addresses that do not exist \(3\.0%/);
  assert.equal(verdict({ sent: 3000, bounces: 3, complaints: 3 }), null); // 0.1% exactly
  assert.match(verdict({ sent: 3000, bounces: 0, complaints: 4 }), /4 people marked your emails as spam, out of 3000 sent \(0\.13%/);
  assert.equal(BREAKER.hardBounceRate, 0.02);
  assert.equal(BREAKER.complaintRate, 0.001);
});

test('breaker: a campaign that bounces stops early, holds the rest, and resumes on the owner\'s word', async () => {
  const t = setup();
  const call = await t.http();
  try {
    for (let i = 0; i < 300; i++) t.person(`p${i}@x.test`);
    const c1 = t.campaign();
    await t.run(); // queues 300, sends the first 200
    assert.equal(t.sent.length, 200);
    // Soft bounces (full inboxes) never count.
    for (const m of t.msgs().filter((x) => x.status === 'sent').slice(0, 20)) t.event(m.id, 'soft_bounce');
    t.advance(60e3); await t.run();
    assert.equal(t.sent.length, 300);
    await t.run(); // the campaign is closed out on the next pass
    assert.equal(t.app.db.get('SELECT status FROM campaigns WHERE id = ?', c1).status, 'sent');

    // A second campaign to the same 300, and this time 5 of the first 200 do not exist.
    const c2 = t.campaign();
    t.advance(60e3); await t.run();
    assert.equal(t.sent.length, 500);
    for (const m of t.msgs().filter((x) => x.campaign_id === c2 && x.status === 'sent').slice(0, 5)) t.event(m.id, 'bounce');
    t.advance(60e3); await t.run();
    const c = t.app.db.get('SELECT * FROM campaigns WHERE id = ?', c2);
    assert.equal(c.status, 'paused');
    assert.match(c.paused_reason, /5 of the last 200 emails in this campaign/);
    assert.equal(t.sent.length, 500, 'nobody else gets it while paused');
    assert.equal(t.msgs().filter((m) => m.campaign_id === c2 && m.status === 'queued').length, 100);
    assert.ok(t.app.db.get(`SELECT 1 AS x FROM audit WHERE action = 'campaign.paused'`));
    assert.equal((await call('GET', `/api/admin/b/${t.brandId}/campaigns/${c2}`)).body.campaign.status, 'paused');
    assert.equal((await call('POST', `/api/admin/b/${t.brandId}/campaigns/${c2}/retry-failed`, {})).status, 400);
    // Resume: the rest go out, and the campaign's count starts again from the resume.
    assert.equal((await call('POST', `/api/admin/b/${t.brandId}/campaigns/${c2}/resume`, {})).status, 200);
    t.advance(60e3); await t.run(); t.advance(60e3); await t.run();
    assert.equal(t.sent.length, 600);
    assert.equal(t.app.db.get('SELECT status FROM campaigns WHERE id = ?', c2).status, 'sent');
    assert.equal((await call('POST', `/api/admin/b/${t.brandId}/campaigns/${c2}/resume`, {})).status, 400);
  } finally { await t.inst.stop(); }
});

test('breaker: a paused campaign can be cancelled, which skips the rest', async () => {
  const t = setup();
  const call = await t.http();
  try {
    for (let i = 0; i < 300; i++) t.person(`p${i}@x.test`);
    const cid = t.campaign();
    await t.run();
    for (const m of t.msgs().filter((x) => x.status === 'sent').slice(0, 10)) t.event(m.id, 'bounce');
    t.advance(60e3); await t.run();
    assert.equal(t.app.db.get('SELECT status FROM campaigns WHERE id = ?', cid).status, 'paused');
    assert.equal((await call('POST', `/api/admin/b/${t.brandId}/campaigns/${cid}/cancel`, {})).status, 200);
    assert.equal(t.msgs().filter((m) => m.status === 'skipped').length, 100);
    assert.equal(t.app.db.get('SELECT status FROM campaigns WHERE id = ?', cid).status, 'cancelled');
  } finally { await t.inst.stop(); }
});

test('breaker: spam reports pause the brand\'s marketing mail, not its tests, until resumed', async () => {
  const t = setup();
  const call = await t.http();
  try {
    for (let i = 0; i < 150; i++) t.person(`p${i}@x.test`);
    t.campaign();
    await t.run(); t.advance(60e3); await t.run();
    assert.equal(t.sent.length, 150);
    const ids = t.msgs().map((m) => m.id);
    t.event(ids[0], 'complaint'); t.event(ids[1], 'complaint');
    t.event(ids[1], 'complaint'); // the same report twice for one email counts once
    t.advance(60e3);
    const c2 = t.campaign();
    await t.run();
    assert.equal(t.sent.length, 150, 'marketing mail is held');
    const held = t.msgs().filter((m) => m.campaign_id === c2);
    assert.equal(held.length, 150);
    assert.ok(held.every((m) => m.status === 'queued' && /^waiting: Marketing email is paused: 2 people marked your emails as spam/.test(m.reason)), held[0].reason);
    const brand = (await call('GET', `/api/admin/b/${t.brandId}`)).body.brand;
    assert.match(brand.send_paused, /2 people marked/);
    const health = (await call('GET', `/api/admin/b/${t.brandId}/health`)).body;
    assert.equal(health.complaints, 2);
    assert.equal(health.sent, 150);
    // A test email still goes.
    assert.equal((await call('POST', `/api/admin/b/${t.brandId}/test-send`, { content: { subject: 'Hi', blocks: [{ type: 'text', text: 'x' }] }, to: 'me@x.test' })).status, 200);
    await t.run();
    assert.equal(t.sent.at(-1).to, 'me@x.test');
    // Resume: the held mail goes, and the old reports do not pause it again.
    assert.equal((await call('POST', `/api/admin/b/${t.brandId}/health/resume`, {})).status, 200);
    await t.run(); t.advance(60e3); await t.run();
    assert.equal(t.msgs().filter((m) => m.campaign_id === c2 && m.status === 'sent').length, 150);
    assert.equal(t.app.db.get('SELECT send_paused FROM brands WHERE id = ?', t.brandId).send_paused, '');
    assert.ok(t.app.db.get(`SELECT 1 AS x FROM audit WHERE action = 'sending.resumed'`));
    assert.equal((await call('POST', `/api/admin/b/${t.brandId}/health/resume`, {})).status, 400);
  } finally { await t.inst.stop(); }
});

test('breaker: confirmation emails to made-up addresses never count', async () => {
  const t = setup();
  try {
    for (let i = 0; i < 150; i++) {
      const id = t.app.db.insert(`INSERT INTO messages(brand_id, kind, to_email, subject, html, text, status, token, created_at, send_after, sent_at) VALUES(?, 'confirm', ?, 'Confirm', '', '', 'sent', ?, ?, ?, ?)`,
        t.brandId, `fake${i}@x.test`, 'tok' + i, t.app.now(), t.app.now(), t.app.now());
      t.event(id, 'bounce');
    }
    for (let i = 0; i < 10; i++) t.person(`p${i}@x.test`);
    t.campaign();
    await t.run();
    assert.equal(t.sent.length, 10);
    assert.equal(t.app.db.get('SELECT send_paused FROM brands WHERE id = ?', t.brandId).send_paused, '');
  } finally { await t.inst.stop(); }
});

test('breaker: reports status says whether bounces and spam reports can arrive', () => {
  const app = { cfg: { managed: { webhookSecret: 'x' } } };
  assert.equal(reportsStatus(app, { provider: 'managed' }, {}), 'on');
  assert.equal(reportsStatus({ cfg: {} }, { provider: 'managed' }, {}), 'off');
  assert.equal(reportsStatus(app, { provider: 'resend' }, {}), 'off');
  assert.equal(reportsStatus(app, { provider: 'resend' }, { webhook_secret: 'whsec_x' }), 'on');
  assert.equal(reportsStatus(app, { provider: 'smtp' }, {}), 'partial');
  assert.equal(reportsStatus(app, { provider: 'none' }, {}), null);
});

test('breaker review: a report after the queue drains pauses at once; a finished campaign is not paused; a paused one cannot be deleted', async () => {
  const t = setup();
  const call = await t.http();
  try {
    for (let i = 0; i < 120; i++) t.person(`p${i}@x.test`);
    const cid = t.campaign();
    await t.run();
    assert.equal(t.sent.length, 120);
    // Reports land after every email is out, through the same hook the webhook calls.
    for (const m of t.msgs().slice(0, 4)) { t.event(m.id, 'bounce'); onReport(t.app, t.brandId); }
    assert.match(t.app.db.get('SELECT send_paused FROM brands WHERE id = ?', t.brandId).send_paused, /3 of the last 120/); // trips on the third report, the moment it crosses
    t.advance(60e3); await t.run();
    assert.equal(t.app.db.get('SELECT status FROM campaigns WHERE id = ?', cid).status, 'sent');
    assert.equal((await call('POST', `/api/admin/b/${t.brandId}/health/resume`, {})).status, 200);
    for (let i = 120; i < 400; i++) t.person(`p${i}@x.test`);
    const c2 = t.campaign();
    t.advance(60e3); await t.run();
    for (const m of t.msgs().filter((x) => x.campaign_id === c2 && x.status === 'sent').slice(0, 10)) t.event(m.id, 'bounce');
    t.advance(60e3); await t.run();
    assert.equal(t.app.db.get('SELECT status FROM campaigns WHERE id = ?', c2).status, 'paused');
    assert.equal((await call('DELETE', `/api/admin/b/${t.brandId}/campaigns/${c2}`)).status, 400);
  } finally { await t.inst.stop(); }
});
