// The email editor's output: rich text cleaning, fonts and sizes, signatures, per-email sender settings.
import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.js';
import { createApp } from '../server/index.js';
import { upsertProfile, addToList } from '../server/audience.js';
import { tickFlows, cleanSteps } from '../server/flows.js';
import { tickCampaigns } from '../server/campaigns.js';
import { tickSender } from '../server/sender.js';
import { buildEmail, contextFor, cleanBlocks, themeOf } from '../server/render.js';
import { cleanRichHtml, markdownToRich, safeHref } from '../web/richtext.js';
import { exportBrand, importBrand } from '../server/portable.js';

function setup({ live = true } = {}) {
  let clock = Date.UTC(2026, 0, 1);
  const sent = [];
  const cfg = { port: 0, host: '127.0.0.1', publicUrl: 'https://mail.example.test', secret: 's', isLocal: false, setupToken: 'code', tickMs: 1e9, dbFile: ':memory:' };
  const inst = createApp(cfg, { db: openDb(':memory:'), now: () => clock, log: () => {},
    providers: { fake: { send: async (_c, m) => { sent.push(m); return { id: 'p' + sent.length }; } } } });
  const { app } = inst;
  const brandId = app.db.insert(`INSERT INTO brands(slug, name, from_name, from_email, reply_to, postal_address, provider, live, rate_per_min, public_key, created_at) VALUES('a','Acme','Acme Shop','hi@acme.test','help@acme.test','1 Main St','fake',?,600,'pk',1)`, live ? 1 : 0);
  const listId = app.db.insert(`INSERT INTO lists(brand_id, name, created_at) VALUES(?, 'Leads', 1)`, brandId);
  return { inst, app, brandId, listId, sent, run: async () => { tickCampaigns(app); tickFlows(app); await tickSender(app); } };
}
const brandRow = (theme = {}, extra = {}) => ({ name: 'Acme', postal_address: '1 Main St', theme: JSON.stringify(theme), logo_url: '', ...extra });
const ctxFor = (brand) => contextFor(brand, { email: 'a@b.co', first_name: 'Ann', props: '{}' }, { unsubscribe_url: 'https://x/u/1' });

test('rich text cleaner: keeps formatting people pick, removes anything that could run or track', () => {
  const dirty = `<meta charset="utf-8"><style>p{color:red}</style><p onclick="steal()" style="font-family: &quot;Times New Roman&quot;, Times, serif; font-size: 13pt; color: rgb(10, 20, 30); position: fixed; background: url(https://evil.test/x.gif)">
    Hi <b>bold</b> <i>it</i> <u>under</u> <strike>gone</strike> {{ first_name|default:"there" }}
    <font face="Georgia" size="5" color="#ff0000">old font tag</font>
    <a href="javascript:alert(1)">bad</a> <a href="  JaVaScRiPt:alert(1)">bad2</a> <a href="data:text/html,x">bad3</a>
    <a href="{{ brand.website }}" onmouseover="x()">ok</a> <a href="mailto:hi@acme.test">mail</a> <a href="www.acme.test">bare</a>
    <img src="https://evil.test/pixel.gif" onerror="x()"><script>alert(1)</script><iframe src="https://evil.test"></iframe><svg><script>1</script></svg>
    <o:p></o:p><ul><li>one</li><li>two</ul><span style="font-size:20px;expression(alert(1))">x</span><span style="font-size: 9999em">y</span></p><div>unclosed <strong>tags`;
  const out = cleanRichHtml(dirty);
  assert.ok(!/script|onclick|onerror|onmouseover|iframe|<img|<svg|<style|<meta|javascript|data:|url\(|position|expression|o:p/i.test(out), out);
  assert.match(out, /font-family:'Times New Roman', Times, serif/);
  assert.match(out, /font-size:13pt/);
  assert.match(out, /color:rgb\(10, 20, 30\)/);
  assert.match(out, /<strong>bold<\/strong> <em>it<\/em> <u>under<\/u> <s>gone<\/s>/);
  assert.match(out, /\{\{ first_name\|default:"there" \}\}/, 'merge tags survive untouched');
  assert.match(out, /<span style="font-family:Georgia;color:#ff0000;font-size:18pt">old font tag<\/span>/);
  assert.match(out, /<a href="\{\{ brand.website \}\}">ok<\/a>/);
  assert.match(out, /<a href="mailto:hi@acme.test">mail<\/a>/);
  assert.match(out, /<a href="https:\/\/www.acme.test">bare<\/a>/);
  assert.equal((out.match(/<a>/g) || []).length, 3, 'script links lose their href');
  assert.match(out, /<ul><li>one<\/li><li>two<\/li><\/ul>/);
  assert.match(out, /<span style="font-size:20px">x<\/span><span>y<\/span>/, 'bad style values are dropped one by one');
  assert.match(out, /<div>unclosed <strong>tags<\/strong><\/div>$/, 'open tags are closed');
  assert.equal(cleanRichHtml(out), out, 'cleaning twice changes nothing');
  assert.equal(safeHref('vbscript:x'), '');
  assert.equal(cleanRichHtml('<p title="a&quot; onclick=&quot;x">t</p>'), '<p>t</p>');
  assert.equal(cleanRichHtml('<a href="https://x.test/?a=1&amp;b=&quot;2">q</a>'), '<a href="https://x.test/?a=1&amp;b=&quot;2">q</a>', 'attribute values are escaped again on the way out');
});

test('old "**bold**" text blocks convert to rich text that renders the same words', () => {
  const rich = markdownToRich('Hi **there** {{ first_name|default:"you" }},\n\nSee [the shop](https://acme.test).\nSecond line');
  assert.equal(rich, '<p>Hi <strong>there</strong> {{ first_name|default:"you" }},</p><p>See <a href="https://acme.test">the shop</a>.<br>Second line</p>');
});

test('rendered email: brand default font and size, Times New Roman, rich blocks, link color, plain-text version', () => {
  const brand = brandRow({ font: '"Times New Roman", Times, serif', font_size: 14, link: '#aa0000' });
  const { html, text } = buildEmail(brand, { subject: 'S', blocks: [
    { type: 'text', rich: '<p>Hello <span style="font-size:20pt">{{ first_name }}</span>, <a href="https://acme.test/x">shop</a></p><ul><li>Item</li></ul>' },
  ] }, ctxFor(brand));
  assert.match(html, /font-family:'Times New Roman', Times, serif;font-size:18.7px/, 'brand size in points, written as pixels');
  assert.ok(!/style="[^"]*font-family:"/.test(html), 'a quoted font name never ends the style attribute early');
  assert.match(html, /<p style="margin:0 0 16px">Hello <span style="font-size:20pt">Ann<\/span>/);
  assert.match(html, /<a href="https:\/\/acme.test\/x" style="color:#aa0000;text-decoration:underline">shop<\/a>/);
  assert.match(html, /<ul style="margin:0 0 16px;padding-left:24px"><li>Item<\/li><\/ul>/);
  assert.match(text, /Hello Ann, shop \(https:\/\/acme.test\/x\)/);
  // A brand that never set a size keeps the 16px every email used before.
  assert.match(buildEmail(brandRow(), { subject: 'S', blocks: [] }, ctxFor(brandRow())).html, /font-size:16px;line-height:1.6/);
  assert.equal(themeOf({ theme: { font_size: 500 } }).font_size, 36);
  assert.equal(themeOf({ theme: { font_size: 'x' } }).font_size, 12);
  // Rich text is cleaned at send time too, whatever reached the database.
  const sneaky = buildEmail(brand, { subject: 'S', blocks: [{ type: 'text', rich: '<p onclick="x()">a<script>alert(1)</script></p>' }] }, ctxFor(brand)).html;
  assert.ok(!/onclick|<script/.test(sneaky));
});

test('image width and position, button and line colors, heading color', () => {
  const brand = brandRow();
  const { html } = buildEmail(brand, { subject: 'S', blocks: [
    { type: 'image', src: 'https://acme.test/a.png', width: 9999, align: 'right' },
    { type: 'button', label: 'Go', url: 'https://acme.test', color: '#123456', text_color: '#fedcba' },
    { type: 'divider', color: '#00ff00' }, { type: 'heading', text: 'Hi', color: '#333333' },
    { type: 'button', label: 'Bad', url: 'https://acme.test', color: 'red;background:url(x)' },
  ] }, ctxFor(brand));
  assert.match(html, /width="536" style="display:block;width:536px;max-width:100%;height:auto;border:0;margin:0 0 0 auto;/);
  assert.match(html, /background:#123456/); assert.match(html, /color:#fedcba/);
  assert.match(html, /border-top:1px solid #00ff00/); assert.match(html, /color:#333333;text-align:left/);
  assert.ok(!/url\(x\)/.test(html));
  const blocks = cleanBlocks([{ type: 'button', color: 'javascript:x', text_color: '#fff' }, { type: 'text', rich: '<p onclick=x>a</p>' }, { type: 'signature', signature_id: '7' }]);
  assert.deepEqual(blocks, [{ type: 'button', text_color: '#fff' }, { type: 'text', rich: '<p>a</p>' }, { type: 'signature', signature_id: 7 }]);
});

test('signatures: block picks the chosen or default one, {% signature %} works in pasted HTML, missing ones vanish quietly', () => {
  const signatures = [{ id: 1, name: 'Owner', html: '<p><b>Pat</b><br>Owner</p>', is_default: true }, { id: 2, name: 'Team', html: '<p>The team<script>x</script></p>', is_default: false }];
  const brand = brandRow({}, { signatures });
  const html = buildEmail(brand, { subject: 'S', blocks: [{ type: 'signature', signature_id: 0 }, { type: 'signature', signature_id: 2 }, { type: 'signature', signature_id: 99 }] }, ctxFor(brand)).html;
  assert.equal((html.match(/<strong>Pat<\/strong>/g) || []).length, 2, 'default for 0 and for a deleted id');
  assert.match(html, /The team/); assert.ok(!/<script/.test(html));
  const pasted = buildEmail(brand, { subject: 'S', mode: 'html', html: '<html><body><p>Hi</p>{% signature "team" %}{% signature %}{% signature "Nobody" %}</body></html>' }, ctxFor(brand)).html;
  assert.match(pasted, /<p>Hi<\/p><p style="margin:0">The team<\/p><p style="margin:0"><strong>Pat<\/strong><br>Owner<\/p><center>/);
  assert.ok(!/signature/.test(pasted));
  const none = buildEmail(brandRow(), { subject: 'S', blocks: [{ type: 'signature' }] }, ctxFor(brandRow())).html;
  assert.ok(!/signature/.test(none));
  assert.match(buildEmail(brand, { subject: 'S', blocks: [{ type: 'signature' }] }, ctxFor(brand)).text, /Pat\nOwner/);
});

test('http: signatures per brand, default handling, cleaned on save; templates and campaigns keep sender settings', async () => {
  const t = setup();
  const addr = await new Promise((res) => t.inst.server.listen(0, '127.0.0.1', () => res(t.inst.server.address())));
  const base = `http://127.0.0.1:${addr.port}`;
  let cookie = ''; let csrf = '';
  const call = async (method, path, body) => {
    const r = await fetch(base + path, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie, 'X-CSRF': csrf } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const set = r.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    const json = await r.json().catch(() => null);
    if (json?.csrf) csrf = json.csrf;
    return { status: r.status, json };
  };
  try {
    await call('POST', '/api/setup', { email: 'own@x.co', password: 'owner password 1', setup_token: 'code' });
    const B = `/api/admin/b/${t.brandId}`;
    const other = (await call('POST', '/api/admin/brands', { name: 'Other', from_email: 'o@other.test' })).json.brand.id;

    assert.equal((await call('POST', `${B}/signatures`, { name: ' ', html: '<p>x</p>' })).status, 400);
    const a = (await call('POST', `${B}/signatures`, { name: 'Owner', html: '<p><b>Pat</b><img src=x onerror=alert(1)></p>' })).json.id;
    const b = (await call('POST', `${B}/signatures`, { name: 'Team', html: '<p>Team</p>' })).json.id;
    let list = (await call('GET', `${B}/signatures`)).json.signatures;
    assert.deepEqual(list.map((s) => [s.name, s.is_default]), [['Owner', true], ['Team', false]], 'the first one becomes the default');
    assert.equal(list[0].html, '<p><strong>Pat</strong></p>', 'cleaned before it is stored');
    await call('PATCH', `${B}/signatures/${b}`, { is_default: true, html: '<p>Team 2</p>' });
    list = (await call('GET', `${B}/signatures`)).json.signatures;
    assert.deepEqual(list.map((s) => [s.name, s.is_default, s.html]), [['Team', true, '<p>Team 2</p>'], ['Owner', false, '<p><strong>Pat</strong></p>']]);
    assert.equal((await call('PATCH', `/api/admin/b/${other}/signatures/${a}`, { name: 'Stolen' })).status, 404, 'another brand cannot touch it');
    assert.equal((await call('GET', `/api/admin/b/${other}/signatures`)).json.signatures.length, 0);
    await call('DELETE', `${B}/signatures/${b}`);
    list = (await call('GET', `${B}/signatures`)).json.signatures;
    assert.deepEqual(list.map((s) => [s.name, s.is_default]), [['Owner', true]], 'deleting the default promotes another');

    // The preview uses the brand's signatures.
    const pre = await call('POST', `${B}/render`, { content: { subject: 'S', blocks: [{ type: 'signature' }] } });
    assert.match(pre.json.html, /<strong>Pat<\/strong>/);

    // Templates: rich text cleaned on save; From name and reply-to kept; a bad reply-to refused.
    const tpl = (await call('POST', `${B}/templates`, { name: 'T', from_name: 'Pat "at" Acme\r\nBcc: x', reply_to: 'pat@acme.test', blocks: [{ type: 'text', rich: '<p>Hi<script>x</script></p>' }] })).json.id;
    let saved = (await call('GET', `${B}/templates`)).json.templates.find((x) => x.id === tpl);
    assert.equal(saved.from_name, 'Pat at AcmeBcc: x', 'quotes and line breaks are removed from the From name');
    assert.equal(saved.reply_to, 'pat@acme.test');
    assert.deepEqual(saved.blocks, [{ type: 'text', rich: '<p>Hi</p>' }]);
    assert.equal((await call('PATCH', `${B}/templates/${tpl}`, { reply_to: 'not an address' })).status, 400);
    assert.equal((await call('PATCH', `${B}/templates/${tpl}`, { reply_to: 'a@b.co, c@d.co' })).status, 400, 'one address only');
    await call('PATCH', `${B}/templates/${tpl}`, { reply_to: '' });
    saved = (await call('GET', `${B}/templates`)).json.templates.find((x) => x.id === tpl);
    assert.equal(saved.reply_to, '');

    // A campaign made from it carries the sender settings, and they reach the sending service.
    await call('PATCH', `${B}/templates/${tpl}`, { reply_to: 'pat@acme.test', subject: 'News' });
    const camp = (await call('POST', `${B}/campaigns`, { name: 'C', template_id: tpl })).json.id;
    const c = (await call('GET', `${B}/campaigns/${camp}`)).json.campaign;
    assert.equal(c.from_name, 'Pat at AcmeBcc: x'); assert.equal(c.reply_to, 'pat@acme.test');
    const dup = (await call('POST', `${B}/campaigns/${camp}/duplicate`)).json.id;
    assert.equal((await call('GET', `${B}/campaigns/${dup}`)).json.campaign.reply_to, 'pat@acme.test');
    upsertProfile(t.app, t.brandId, { email: 'reader@x.co' }, { consent: true });
    await call('PATCH', `${B}/campaigns/${camp}`, { audience: { all: true, lists: [], segments: [], exclude_lists: [], exclude_segments: [] } });
    assert.equal((await call('POST', `${B}/campaigns/${camp}/approve`, { when: 'now', expected: 1 })).status, 200);
    await t.run(); await t.run();
    const m = t.sent.find((x) => x.to === 'reader@x.co');
    assert.ok(m, 'campaign was sent');
    assert.equal(m.from, '"Pat at AcmeBcc: x" <hi@acme.test>');
    assert.equal(m.replyTo, 'pat@acme.test');

    // A test send uses the email's own sender settings too.
    const ts = await call('POST', `${B}/test-send`, { to: 'me@x.co', content: { subject: 'Hi', from_name: 'Just Pat', reply_to: 'pat@acme.test', blocks: [] } });
    assert.equal(ts.json.message.status, 'sent');
    const tm = t.sent.find((x) => x.to === 'me@x.co');
    assert.equal(tm.from, 'Just Pat <hi@acme.test>'); assert.equal(tm.replyTo, 'pat@acme.test');
    assert.equal((await call('POST', `${B}/test-send`, { to: 'me@x.co', content: { subject: 'Hi', reply_to: 'nope' } })).status, 400);
  } finally { t.inst.server.close(); }
});

test('automation email: per-email reply-to wins over the brand one; brand reply-to used otherwise', async () => {
  const t = setup();
  const steps = cleanSteps([
    { type: 'email', subject: 'One', reply_to: 'Owner@Acme.test', blocks: [{ type: 'text', rich: '<p>a</p>' }] },
    { type: 'email', subject: 'Two', reply_to: 'bad\r\nBcc: x@y.z', blocks: [{ type: 'text', rich: '<p>b</p>' }] },
  ]);
  assert.equal(steps[0].reply_to, 'owner@acme.test'); assert.equal(steps[1].reply_to, '');
  t.app.db.insert(`INSERT INTO flows(brand_id, name, status, kind, trigger_def, reentry, exit_event, steps, created_at, updated_at) VALUES(?,?,'live','marketing',?,'once','',?,1,1)`,
    t.brandId, 'F', JSON.stringify({ type: 'list_join', list_id: t.listId }), JSON.stringify(steps));
  const p = upsertProfile(t.app, t.brandId, { email: 'kid@x.co' }, { consent: true }).profile;
  addToList(t.app, t.brandId, p.id, t.listId);
  for (let i = 0; i < 4; i++) await t.run();
  assert.deepEqual(t.sent.map((m) => [m.subject, m.replyTo]), [['One', 'owner@acme.test'], ['Two', 'help@acme.test']]);
});

test('brand file carries signatures and template sender settings', () => {
  const t = setup();
  t.app.db.run(`INSERT INTO signatures(brand_id, name, html, is_default, created_at, updated_at) VALUES(?, 'Owner', '<p>Pat</p>', 1, 1, 1)`, t.brandId);
  t.app.db.run(`INSERT INTO templates(brand_id, name, from_name, reply_to, blocks, created_at, updated_at) VALUES(?, 'T', 'Pat', 'pat@acme.test', '[{"type":"signature"}]', 1, 1)`, t.brandId);
  const file = JSON.parse(JSON.stringify(exportBrand(t.app, t.brandId)));
  file.signatures.push({ name: 'Sneaky', html: '<p onclick="x()">S</p>', is_default: true });
  const r = importBrand(t.app, file);
  const sigs = t.app.db.all('SELECT name, html, is_default FROM signatures WHERE brand_id = ? ORDER BY id', r.id);
  assert.deepEqual(sigs.map((s) => ({ ...s })), [{ name: 'Owner', html: '<p>Pat</p>', is_default: 1 }, { name: 'Sneaky', html: '<p>S</p>', is_default: 0 }], 'one default only, cleaned');
  const tpl = t.app.db.get('SELECT from_name, reply_to FROM templates WHERE brand_id = ?', r.id);
  assert.deepEqual({ ...tpl }, { from_name: 'Pat', reply_to: 'pat@acme.test' });
});

test('review fixes: no signature HTML inside attributes, hidden script links, slow input, embed, plain-text signatures', () => {
  const signatures = [{ id: 1, name: 'Owner', html: '<p>Pat "the baker"</p>', is_default: true }];
  const brand = brandRow({}, { signatures });
  const ctx = contextFor(brand, { email: 'a@b.co', first_name: 'Ann', props: JSON.stringify({ url: 'java\tscript:alert(1)', url2: ' JAVASCRIPT:alert(1)' }) }, { unsubscribe_url: 'https://x/u/1' });
  const { html, text } = buildEmail(brand, { subject: 'S', blocks: [
    { type: 'text', rich: '<p><a href="{% signature %}" title="{% signature %}">x</a> {% signature %}</p>' },
    { type: 'text', rich: '<p><a href="{{ props.url }}">a</a><a href="{{ props.url2 }}">b</a></p>' },
    { type: 'html', html: '<p>Bye</p>{% signature "Owner" %}' },
  ] }, ctx);
  assert.match(html, /<a href="\{% signature %\}" title="\{% signature %\}"/, 'tags inside attributes are left as written');
  assert.match(html, /<\/a> <p style="margin:0">Pat "the baker"<\/p>/);
  assert.ok(!/script:/i.test(html.replace(/\{%[^%]*%\}/g, '')), 'merged-in script links are neutered even with a tab or spaces in them');
  assert.match(text, /Bye\n\nPat "the baker"/, 'the plain-text version gets the signature too');
  assert.ok(!/\{% signature/.test(text.replace(/x \(\{% signature %\}\)/, '')));

  const nasty = '<a ' + 'b="'.repeat(20000) + '<p x=' + "'".repeat(20000);
  const t0 = Date.now(); cleanRichHtml(nasty); cleanRichHtml('<p ' + 'a=b '.repeat(50000)); cleanRichHtml('<'.repeat(100000) + 'p');
  assert.ok(Date.now() - t0 < 1000, 'odd input is cleaned quickly');
  assert.equal(cleanRichHtml('<p>a<embed src="x.swf">b</p><p>c</p>'), '<p>ab</p><p>c</p>', 'an embed does not swallow the text after it');
  assert.equal(cleanRichHtml('<p>1 < 2 and 3 > 2</p>'), '<p>1 &lt; 2 and 3 &gt; 2</p>');
});

test('review fixes: create refuses a bad reply-to, test sends keep their sender on the message, imported signature blocks follow their signature', async () => {
  const t = setup();
  const addr = await new Promise((res) => t.inst.server.listen(0, '127.0.0.1', () => res(t.inst.server.address())));
  const base = `http://127.0.0.1:${addr.port}`;
  let cookie = ''; let csrf = '';
  const call = async (method, path, body) => {
    const r = await fetch(base + path, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie, 'X-CSRF': csrf } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const set = r.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    const json = await r.json().catch(() => null);
    if (json?.csrf) csrf = json.csrf;
    return { status: r.status, json };
  };
  try {
    await call('POST', '/api/setup', { email: 'own@x.co', password: 'owner password 1', setup_token: 'code' });
    const B = `/api/admin/b/${t.brandId}`;
    assert.equal((await call('POST', `${B}/templates`, { name: 'T', reply_to: 'nope' })).status, 400);
    assert.equal((await call('POST', `${B}/campaigns`, { name: 'C', reply_to: 'nope' })).status, 400);
    const s1 = (await call('POST', `${B}/signatures`, { name: 'Default one', html: '<p>D</p>' })).json.id;
    const s2 = (await call('POST', `${B}/signatures`, { name: 'The "Team"', html: '<p>T</p>' })).json.id;
    assert.equal((await call('GET', `${B}/signatures`)).json.signatures.find((s) => s.id === s2).name, 'The Team', 'quotes would break {% signature "Name" %}');
    await call('POST', `${B}/test-send`, { to: 'me@x.co', content: { subject: 'Hi', from_name: 'Pat', reply_to: 'pat@acme.test', blocks: [] } });
    const row = t.app.db.get(`SELECT from_name, reply_to FROM messages WHERE kind = 'test'`);
    assert.deepEqual({ ...row }, { from_name: 'Pat', reply_to: 'pat@acme.test' }, 'a retry rebuilds the test from this row');

    await call('POST', `${B}/templates`, { name: 'Uses team', blocks: [{ type: 'signature', signature_id: s2 }] });
    const file = JSON.parse(JSON.stringify(exportBrand(t.app, t.brandId)));
    file.flows = [{ name: 'F', kind: 'marketing', trigger: { type: 'event', event: 'X' }, reentry: 'once', exit_event: '', steps: [{ type: 'email', subject: 'S', blocks: [{ type: 'signature', signature_id: s2 }, { type: 'signature', signature_id: 999 }] }] }];
    const r = importBrand(t.app, file);
    const newTeam = t.app.db.get(`SELECT id FROM signatures WHERE brand_id = ? AND name = 'The Team'`, r.id).id;
    assert.notEqual(newTeam, s2);
    const tpl = JSON.parse(t.app.db.get(`SELECT blocks FROM templates WHERE brand_id = ? AND name = 'Uses team'`, r.id).blocks);
    assert.equal(tpl[0].signature_id, newTeam);
    const steps = JSON.parse(t.app.db.get('SELECT steps FROM flows WHERE brand_id = ?', r.id).steps);
    assert.deepEqual(steps[0].blocks.map((b) => b.signature_id), [newTeam, 0], 'unknown ids fall back to the default');
    assert.ok(s1);
  } finally { t.inst.server.close(); }
});

test('review fixes 2: quoted ">" in attributes, odd character codes, &colon;, CDATA, self-closing svg, flow reply-to', () => {
  const signatures = [{ id: 1, name: 'Owner', html: '<p>Pat</p>', is_default: true }];
  const brand = brandRow({}, { signatures });
  const pasted = buildEmail(brand, { subject: 'S', mode: 'html', html: '<body><a title="a > b {% signature %}" href="https://x.test">x</a> {% signature %}<a href="&#99999999;javascript:x">y</a><a href="javascript&colon;alert(1)">z</a><a href="jav&#x09;ascript:alert(1)">w</a><img src="data:image/png;base64,AAAA"></body>' }, ctxFor(brand)).html;
  assert.match(pasted, /title="a > b \{% signature %\}"/, 'a tag inside a quoted attribute stays as written');
  assert.match(pasted, /<\/a> <p style="margin:0">Pat<\/p>/);
  assert.equal((pasted.match(/href="#"/g) || []).length, 3, 'hidden script links are neutered and nothing throws');
  assert.match(pasted, /src="data:image\/png/, 'inline images in pasted HTML are left alone');
  const t0 = Date.now(); cleanRichHtml('<![CDATA['.repeat(30000)); cleanRichHtml('<?'.repeat(60000));
  assert.ok(Date.now() - t0 < 1000);
  assert.equal(cleanRichHtml('<p>a<svg/>b</p>'), '<p>ab</p>');
});

test('review fixes 2: duplicate signature names and a mistyped automation reply-to are refused', async () => {
  const t = setup();
  const addr = await new Promise((res) => t.inst.server.listen(0, '127.0.0.1', () => res(t.inst.server.address())));
  const base = `http://127.0.0.1:${addr.port}`;
  let cookie = ''; let csrf = '';
  const call = async (method, path, body) => {
    const r = await fetch(base + path, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie, 'X-CSRF': csrf } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const set = r.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    const json = await r.json().catch(() => null);
    if (json?.csrf) csrf = json.csrf;
    return { status: r.status, json };
  };
  try {
    await call('POST', '/api/setup', { email: 'own@x.co', password: 'owner password 1', setup_token: 'code' });
    const B = `/api/admin/b/${t.brandId}`;
    const a = (await call('POST', `${B}/signatures`, { name: 'Owner', html: '<p>a</p>' })).json.id;
    assert.equal((await call('POST', `${B}/signatures`, { name: 'owner', html: '<p>b</p>' })).status, 400);
    const b = (await call('POST', `${B}/signatures`, { name: 'Team', html: '<p>b</p>' })).json.id;
    assert.equal((await call('PATCH', `${B}/signatures/${b}`, { name: 'OWNER' })).status, 400);
    assert.equal((await call('PATCH', `${B}/signatures/${a}`, { name: 'Owner', html: '<p>a2</p>' })).status, 200, 'keeping its own name is fine');
    const other = (await call('POST', '/api/admin/brands', { name: 'Other', from_email: 'o@other.test' })).json.brand.id;
    assert.equal((await call('POST', `/api/admin/b/${other}/signatures`, { name: 'Owner', html: '<p>c</p>' })).status, 200, 'names only clash within a brand');
    const flow = t.app.db.insert(`INSERT INTO flows(brand_id, name, created_at, updated_at) VALUES(?, 'F', 1, 1)`, t.brandId);
    const bad = await call('PATCH', `${B}/flows/${flow}`, { steps: [{ type: 'split', rules: {}, yes: [{ type: 'email', subject: 'Hi', reply_to: 'not-an-address' }], no: [] }] });
    assert.equal(bad.status, 400);
    assert.equal((await call('PATCH', `${B}/flows/${flow}`, { steps: [{ type: 'email', subject: 'Hi', reply_to: 'ok@acme.test' }] })).status, 200);
  } finally { t.inst.server.close(); }
});

test('sending settings refuse a Resend key or webhook secret that is not shaped right (an autofilled password, say)', async () => {
  const t = setup();
  const addr = await new Promise((res) => t.inst.server.listen(0, '127.0.0.1', () => res(t.inst.server.address())));
  const base = `http://127.0.0.1:${addr.port}`;
  let cookie = ''; let csrf = '';
  const call = async (method, path, body) => {
    const r = await fetch(base + path, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie, 'X-CSRF': csrf } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const set = r.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    const json = await r.json().catch(() => null);
    if (json?.csrf) csrf = json.csrf;
    return { status: r.status, json };
  };
  try {
    await call('POST', '/api/setup', { email: 'own@x.co', password: 'owner password 1', setup_token: 'code' });
    const B = `/api/admin/b/${t.brandId}`;
    const stored = () => t.app.secrets.decrypt(t.app.db.get('SELECT provider_config FROM brands WHERE id = ?', t.brandId).provider_config);
    const bad = await call('PATCH', B, { provider: 'resend', provider_config: { api_key: 'owner password 1' } });
    assert.equal(bad.status, 400); assert.match(bad.json.error, /re_/);
    assert.equal((await call('PATCH', B, { provider: 'resend', provider_config: { api_key: ' re_good_key_123 ' } })).status, 200);
    assert.equal(stored().api_key, 're_good_key_123');
    const badHook = await call('PATCH', B, { provider: 'resend', provider_config: { webhook_secret: 'owner password 1' } });
    assert.equal(badHook.status, 400); assert.match(badHook.json.error, /whsec_/);
    assert.equal(stored().webhook_secret, undefined, 'a refused secret is not saved');
    assert.equal((await call('PATCH', B, { provider: 'resend', provider_config: { webhook_secret: 'whsec_short' } })).status, 400);
    const good = 'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw';
    const ok = await call('PATCH', B, { provider: 'resend', provider_config: { webhook_secret: good } });
    assert.equal(ok.status, 200); assert.equal(ok.json.brand.has_webhook_secret, true);
    assert.equal(stored().webhook_secret, good); assert.equal(stored().api_key, 're_good_key_123', 'the saved key is kept');
    assert.equal((await call('PATCH', B, { provider: 'smtp', provider_config: { host: 'smtp.example.test', port: '465', secure: 'tls', user: 'u', pass: 'any password works for smtp' } })).status, 200, 'SMTP passwords have no fixed shape');
  } finally { t.inst.server.close(); }
});

test('review fixes 3: padded character codes, duplicate names on import, malformed flow steps', async () => {
  const brand = brandRow();
  const html = buildEmail(brand, { subject: 'S', mode: 'html', html: '<a href="&#0000000000106;avascript:alert(1)">a</a><a href="&#x00000000006A;avascript:x">b</a><a href="&#99999999999;x">c</a>' }, ctxFor(brand)).html;
  assert.equal((html.match(/href="#"/g) || []).length, 2);
  assert.match(html, /href="&#99999999999;x"/, 'an impossible code is not a script link');

  const t = setup();
  const file = JSON.parse(JSON.stringify(exportBrand(t.app, t.brandId)));
  file.signatures = [{ id: 1, name: 'Owner', html: '<p>a</p>' }, { id: 2, name: 'owner', html: '<p>b</p>' }];
  const r = importBrand(t.app, file);
  assert.deepEqual(t.app.db.all('SELECT name FROM signatures WHERE brand_id = ? ORDER BY id', r.id).map((s) => s.name), ['Owner', 'owner (2)']);

  const addr = await new Promise((res) => t.inst.server.listen(0, '127.0.0.1', () => res(t.inst.server.address())));
  const base = `http://127.0.0.1:${addr.port}`;
  let cookie = ''; let csrf = '';
  const call = async (method, path, body) => {
    const res = await fetch(base + path, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie, 'X-CSRF': csrf } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    const json = await res.json().catch(() => null);
    if (json?.csrf) csrf = json.csrf;
    return { status: res.status, json };
  };
  try {
    await call('POST', '/api/setup', { email: 'own@x.co', password: 'owner password 1', setup_token: 'code' });
    const flow = t.app.db.insert(`INSERT INTO flows(brand_id, name, created_at, updated_at) VALUES(?, 'F', 1, 1)`, t.brandId);
    assert.equal((await call('PATCH', `/api/admin/b/${t.brandId}/flows/${flow}`, { steps: [null, { type: 'split', yes: 'x', no: null }] })).status, 200);
  } finally { t.inst.server.close(); }
});
