import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { openDb } from '../server/db.js';
import { createApp } from '../server/index.js';
import { importHtml } from '../server/routes-public.js';

async function setup() {
  const cfg = { port: 0, host: '127.0.0.1', publicUrl: 'https://mail.example.test', secret: 'test-secret', isLocal: false, setupToken: 'setup-code', tickMs: 1e9, dbFile: ':memory:' };
  const inst = createApp(cfg, { db: openDb(':memory:'), now: () => Date.UTC(2026, 0, 1, 15), log: () => {} });
  const { app } = inst;
  const brand = (slug) => app.db.insert(`INSERT INTO brands(slug, name, from_email, postal_address, public_key, created_at) VALUES(?,?,'hi@x.test','1 Main St',?,1)`, slug, slug.toUpperCase(), 'pk_' + slug);
  const a = brand('acme'); const b = brand('other');
  app.db.run(`INSERT INTO lists(brand_id, name, created_at) VALUES(?, 'VIP', 1), (?, 'Club', 1), (?, 'Secret', 1)`, a, a, b);
  const key = 'sk_ext_' + 'a'.repeat(24);
  app.db.run(`INSERT INTO api_keys(brand_id, name, prefix, key_hash, created_at) VALUES(?, 'browser', 'sk_ext', ?, 1)`, a, crypto.createHash('sha256').update(key).digest('hex'));
  const { port } = await inst.start();
  const call = async (method, path, body, auth = key) => {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { ...(auth ? { Authorization: `Bearer ${auth}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, json: await res.json().catch(() => ({})) };
  };
  return { inst, app, a, b, call };
}

test('extension: the key shows its own brand and lists only', async () => {
  const t = await setup();
  try {
    assert.equal((await t.call('GET', '/api/v1/lists', null, null)).status, 401);
    assert.equal((await t.call('GET', '/api/v1/lists', null, 'sk_wrong')).status, 401);
    const r = await t.call('GET', '/api/v1/lists');
    assert.equal(r.json.brand.name, 'ACME');
    assert.deepEqual(r.json.lists.map((l) => l.name), ['Club', 'VIP']);
  } finally { await t.inst.stop(); }
});

test('extension: an imported email is saved as raw HTML with scripts and handlers removed', async () => {
  const t = await setup();
  try {
    const html = '<!doctype html><html><head><title>Big sale</title><script>alert(1)</script></head><body onload="x()"><p>Hello friends, our sale starts Friday.</p><a href="javascript:steal()">go</a><iframe src="https://e.test"></iframe><img src=x onerror=alert(2)></body></html>';
    const r = await t.call('POST', '/api/v1/templates', { subject: '  Big   sale ', html, source_url: 'https://mailchi.mp/acme/sale' });
    assert.equal(r.status, 200);
    assert.equal(r.json.name, 'Big sale');
    const row = t.app.db.get('SELECT * FROM templates WHERE id = ?', r.json.id);
    assert.equal(row.brand_id, t.a);
    assert.equal(row.mode, 'html');
    assert.equal(row.subject, 'Big sale');
    assert.match(row.html, /our sale starts Friday/);
    assert.doesNotMatch(row.html, /<script|onload|onerror|javascript:|<iframe/i);
    assert.equal(t.app.db.get(`SELECT COUNT(*) AS n FROM audit WHERE action = 'template.imported'`).n, 1);
    assert.equal((await t.call('POST', '/api/v1/templates', { html: '<html><body>  </body></html>' })).status, 400);
    assert.equal((await t.call('POST', '/api/v1/templates', { html: '<p>x</p>' }, null)).status, 401);
  } finally { await t.inst.stop(); }
});

test('extension: adding a person never gives marketing consent unless the box was ticked', async () => {
  const t = await setup();
  try {
    await t.call('POST', '/api/v1/identify', { email: 'pat@x.test', first_name: 'Pat', lists: [t.app.db.get(`SELECT id FROM lists WHERE name = 'VIP'`).id], consent: false });
    assert.equal(t.app.db.get(`SELECT status FROM profiles WHERE email = 'pat@x.test'`).status, 'none');
    // Another brand's list is refused.
    const other = t.app.db.get(`SELECT id FROM lists WHERE name = 'Secret'`).id;
    assert.equal((await t.call('POST', '/api/v1/identify', { email: 'q@x.test', lists: [other] })).status, 400);
  } finally { await t.inst.stop(); }
});

test('importHtml keeps the email and drops what could run', () => {
  assert.equal(importHtml('<p onclick="x()">Hi</p>'), '<p>Hi</p>');
  assert.equal(importHtml('<a href=" javascript:x()">a</a>'), '<a href="#">a</a>');
  assert.equal(importHtml('<p>a</p><script src="x.js">'), '<p>a</p>');
  // Spelled with character references or hidden characters, still caught.
  assert.equal(importHtml('<a href="java&#x09;script&colon;x()">a</a>'), '<a href="#">a</a>');
  assert.equal(importHtml("<a href='&#106;avascript:x()'>a</a>"), '<a href="#">a</a>');
  assert.equal(importHtml('<img src="data:text/html,<b>x</b>">'), '<img src="#">');
  // Ordinary links, relative pictures and merge tags stay as they are.
  const ok = '<a href="https://shop.test/sale?a=1&amp;b=2">x</a><img src="img/a.png"><a href="mailto:hi@x.test">m</a><a href="{{ unsubscribe_url }}">u</a>';
  assert.equal(importHtml(ok), ok);
  // A lone <embed> or <frame> is dropped without taking the rest of the email with it.
  assert.equal(importHtml('<p>a</p><embed src="x.swf"><p>b</p><frame src="y">'), '<p>a</p><p>b</p>');
  // A slash in place of a space still starts an attribute.
  assert.equal(importHtml('<img/onerror=alert(1) src="a.png">'), '<img/ src="a.png">');
  assert.equal(importHtml('<a/href="javascript:x()">a</a>'), '<a/href="#">a</a>');
  assert.equal(importHtml('<img src="a.png" srcset="b.png 2x, javascript:x 3x">'), '<img src="a.png">');
});

test('extension: an email over the size limit is refused, not cut short; blank-looking bodies are refused', async () => {
  const t = await setup();
  try {
    assert.equal((await t.call('POST', '/api/v1/templates', { html: '<p>' + 'x'.repeat(400001) + '</p>' })).status, 400);
    assert.equal((await t.call('POST', '/api/v1/templates', { html: '<body>&#160; &nbsp;</body>' })).status, 400);
    assert.equal((await t.call('POST', '/api/v1/templates', { html: '<body><!-- <img src="a.png"> --></body>' })).status, 400);
  } finally { await t.inst.stop(); }
});

test('extension: an image-only email is kept; a page with nothing in its body is not; the source loses its query', async () => {
  const t = await setup();
  try {
    assert.equal((await t.call('POST', '/api/v1/templates', { html: '<html><body><img src="https://x.test/a.png"></body></html>' })).status, 200);
    assert.equal((await t.call('POST', '/api/v1/templates', { html: '<html><head><title>Sale</title><style>p{color:red}</style></head><body> </body></html>' })).status, 400);
    await t.call('POST', '/api/v1/templates', { subject: 'S', html: '<p>Hi there</p>', source_url: 'https://view.test/e/123?token=secret#x' });
    assert.equal(t.app.db.get(`SELECT detail FROM audit WHERE action = 'template.imported' ORDER BY id DESC LIMIT 1`).detail, 'S from https://view.test/e/123');
  } finally { await t.inst.stop(); }
});
