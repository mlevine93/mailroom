import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { openDb } from '../server/db.js';
import { createApp, loadConfig } from '../server/index.js';
import { upsertProfile } from '../server/audience.js';
import { tickBackup, runBackup, listBackups, backupsDir } from '../server/backup.js';
import { hashPassword } from '../server/crypto.js';

const HOUR = 3600e3;

function setup({ daily = true, keep = 7 } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oye-backup-'));
  let clock = Date.UTC(2026, 0, 1, 15);
  const logs = [];
  const cfg = { port: 0, host: '127.0.0.1', publicUrl: 'https://mail.example.test', secret: 'test-secret', isLocal: false, setupToken: 'setup-code', tickMs: 1e9, dbFile: path.join(dataDir, 'mailroom.db'), trustProxy: false, dataDir, backupDaily: daily, backupKeep: keep };
  const inst = createApp(cfg, { db: openDb(cfg.dbFile), now: () => clock, log: (...a) => logs.push(a.join(' ')) });
  const { app } = inst;
  const brandId = app.db.insert(`INSERT INTO brands(slug, name, from_name, from_email, postal_address, provider, live, public_key, rate_per_min, created_at) VALUES('acme','Acme','Acme','hi@acme.test','1 Main St','none',0,'pk_test',600,?)`, clock);
  fs.writeFileSync(path.join(dataDir, 'secret.key'), 'the-key');
  fs.mkdirSync(path.join(dataDir, 'uploads'));
  fs.writeFileSync(path.join(dataDir, 'uploads', 'logo.png'), Buffer.from([1, 2, 3, 4, 5]));
  fs.writeFileSync(path.join(dataDir, 'uploads', 'empty.png'), Buffer.alloc(0));
  const person = (email) => upsertProfile(app, brandId, { email }, { consent: true, source: 'test' }).profile;
  const names = () => listBackups(backupsDir(cfg)).map((b) => b.name);
  const http = async () => {
    const { port } = await inst.start();
    const base = `http://127.0.0.1:${port}`;
    const client = () => {
      let cookie = ''; let csrf = '';
      const raw = (method, p, body) => fetch(base + p, { method, headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie, 'X-CSRF': csrf } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
      const call = async (method, p, body) => {
        const r = await raw(method, p, body);
        const set = r.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
        const j = await r.json().catch(() => ({}));
        if (j.csrf) csrf = j.csrf;
        return { status: r.status, body: j, headers: r.headers };
      };
      return { call, raw };
    };
    return { base, client };
  };
  const close = async () => { await inst.stop().catch(() => {}); app.db.close(); fs.rmSync(dataDir, { recursive: true, force: true }); };
  return { inst, app, cfg, dataDir, brandId, person, names, logs, http, close, advance: (ms) => { clock += ms; }, now: () => clock };
}

// Reads a tar archive held in memory: { 'folder/file': Buffer }.
function untar(buf) {
  const out = {};
  for (let o = 0; o + 512 <= buf.length;) {
    const h = buf.subarray(o, o + 512);
    if (h.every((b) => b === 0)) break;
    const text = (a, n) => h.subarray(a, a + n).toString('utf8').replace(/\0.*$/s, '');
    const size = parseInt(text(124, 12), 8);
    const name = (text(345, 155) ? text(345, 155) + '/' : '') + text(0, 100);
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : h[i];
    assert.equal(parseInt(text(148, 8), 8), sum, `checksum of ${name}`);
    out[name] = buf.subarray(o + 512, o + 512 + size);
    o += 512 + Math.ceil(size / 512) * 512;
  }
  return out;
}

test('the worker takes a backup at the first look, then one a day, looking at most once an hour', async () => {
  const t = setup();
  try {
    t.person('a@example.com');
    assert.ok(tickBackup(t.app), 'no backup exists, so the first look takes one');
    assert.equal(t.names().length, 1);
    assert.equal(tickBackup(t.app), null, 'looked a moment ago');
    t.advance(23 * HOUR);
    assert.equal(tickBackup(t.app), null, 'the newest is 23 hours old');
    t.advance(30 * 60e3);
    assert.equal(tickBackup(t.app), null, 'half an hour after the last look: does not even look');
    t.advance(31 * 60e3);
    assert.ok(tickBackup(t.app), 'a day has passed');
    assert.equal(t.names().length, 2);
    const dir = path.join(backupsDir(t.cfg), t.names()[0]);
    assert.deepEqual(fs.readdirSync(dir).sort(), ['backup-complete', 'mailroom.db', 'secret.key', 'uploads']);
    assert.equal(fs.readFileSync(path.join(dir, 'secret.key'), 'utf8'), 'the-key');
    assert.equal(fs.readdirSync(backupsDir(t.cfg)).filter((n) => n.endsWith('.partial')).length, 0);
  } finally { await t.close(); }
});

test('the daily backup is off unless the configuration turns it on, and BACKUP_DAILY=off turns it off', async () => {
  const t = setup({ daily: null });
  try {
    assert.equal(tickBackup(t.app), null);
    await t.inst.tick();
    assert.equal(t.names().length, 0);
  } finally { await t.close(); }
  const env = { MAILROOM_DATA: fs.mkdtempSync(path.join(os.tmpdir(), 'oye-cfg-')), APP_SECRET: 'x' };
  try {
    assert.deepEqual([loadConfig(env).backupDaily, loadConfig(env).backupKeep], [true, 7]);
    assert.equal(loadConfig({ ...env, BACKUP_DAILY: 'OFF' }).backupDaily, false);
    assert.equal(loadConfig({ ...env, BACKUP_KEEP: '3' }).backupKeep, 3);
    assert.equal(loadConfig({ ...env, BACKUP_KEEP: '0' }).backupKeep, 7);
    assert.equal(loadConfig({ ...env, BACKUP_KEEP: '500' }).backupKeep, 7);
  } finally { fs.rmSync(env.MAILROOM_DATA, { recursive: true, force: true }); }
});

test('only the newest few backups are kept', async () => {
  const t = setup({ keep: 3 });
  try {
    const made = [];
    for (let i = 0; i < 5; i++) { made.push(tickBackup(t.app).name); t.advance(24 * HOUR); }
    assert.deepEqual(t.names(), made.slice(2).reverse());
  } finally { await t.close(); }
});

test('a failed backup keeps every older one, is recorded, and does not stop the worker', async () => {
  const t = setup({ keep: 1 });
  try {
    const first = tickBackup(t.app).name;
    t.advance(24 * HOUR);
    const real = t.app.db.raw;
    t.app.db.raw = { prepare: () => ({ run: () => { throw new Error('disk is full'); } }) };
    await t.inst.tick();
    t.app.db.raw = real;
    assert.deepEqual(t.names(), [first], 'the old backup is still there');
    assert.match(t.app.backupError.message, /disk is full/);
    assert.equal(fs.readdirSync(backupsDir(t.cfg)).filter((n) => n.endsWith('.partial')).length, 0, 'the half-written copy is cleared away');
    assert.ok(!t.logs.some((l) => l.startsWith('worker tick failed')), 'the worker carried on');
    assert.ok(t.app.lastTick, 'the tick ran');
    // The next hourly look tries again, and only then is the old one cleared.
    t.advance(HOUR);
    const second = tickBackup(t.app).name;
    assert.deepEqual(t.names(), [second]);
    assert.equal(t.app.backupError, null);
  } finally { await t.close(); }
});

test('a copy that fails its integrity check is not kept as a backup', async () => {
  const t = setup();
  try {
    const real = t.app.db.raw;
    t.app.db.raw = { prepare: () => ({ run: (file) => fs.writeFileSync(file, 'this is not a database') }) };
    assert.throws(() => runBackup(t.app));
    t.app.db.raw = real;
    assert.equal(t.names().length, 0);
    assert.ok(t.app.backupError);
  } finally { await t.close(); }
});

test('backup pages are for the owner only; health shows when the last backup was taken and nothing else', async () => {
  const t = setup();
  try {
    const { client, base } = await t.http();
    const owner = client();
    assert.equal((await owner.call('POST', '/api/setup', { email: 'owner@example.com', password: 'a long password', setup_token: 'setup-code' })).status, 200);
    t.app.db.run(`INSERT INTO users(email, pass_hash, name, role, all_brands, created_at) VALUES('helper@example.com', ?, 'Helper', 'member', 1, ?)`, hashPassword('another long password'), t.now());
    const helper = client();
    assert.equal((await helper.call('POST', '/api/login', { email: 'helper@example.com', password: 'another long password' })).status, 200);

    const stranger = client();
    for (const [m, p] of [['GET', '/api/admin/backups'], ['POST', '/api/admin/backups'], ['GET', '/api/admin/backups/latest.tar.gz']]) {
      assert.equal((await stranger.call(m, p, m === 'POST' ? {} : undefined)).status, 401, `${m} ${p} signed out`);
      assert.equal((await helper.call(m, p, m === 'POST' ? {} : undefined)).status, 403, `${m} ${p} as a team member`);
    }
    assert.equal(t.names().length, 0, 'a refused request took no backup');

    let health = await (await fetch(base + '/api/health')).json();
    assert.equal(health.last_backup, null);
    assert.equal((await owner.call('GET', '/api/admin/backups/latest.tar.gz')).status, 404);

    const made = await owner.call('POST', '/api/admin/backups', {});
    assert.equal(made.status, 200);
    assert.equal(made.body.backups.length, 1);
    assert.equal(made.body.backup.name, made.body.backups[0].name);
    assert.ok(made.body.backups[0].size > 0);
    assert.equal((await owner.call('POST', '/api/admin/backups', {})).status, 409, 'two in the same second');

    const status = await owner.call('GET', '/api/admin/backups');
    assert.deepEqual(Object.keys(status.body).sort(), ['backups', 'daily', 'keep', 'last_error']);
    assert.equal(status.body.last_error, null);
    health = await (await fetch(base + '/api/health')).json();
    assert.equal(health.last_backup, made.body.backup.at);
    assert.ok(!JSON.stringify(health).includes(t.dataDir) && !JSON.stringify(health).includes('backup-'), 'no folder or file name in the public health answer');
  } finally { await t.close(); }
});

test('the download is one .tar.gz that unpacks to a database that opens and passes its check', async () => {
  const t = setup();
  try {
    for (let i = 0; i < 40; i++) t.person(`p${i}@example.com`);
    const { client } = await t.http();
    const owner = client();
    await owner.call('POST', '/api/setup', { email: 'owner@example.com', password: 'a long password', setup_token: 'setup-code' });
    const made = (await owner.call('POST', '/api/admin/backups', {})).body.backup;
    const r = await owner.raw('GET', '/api/admin/backups/latest.tar.gz');
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'application/gzip');
    assert.match(r.headers.get('cache-control'), /no-store/);
    assert.equal(r.headers.get('content-disposition'), `attachment; filename="ownyouremail-${made.name}.tar.gz"`);
    const files = untar(zlib.gunzipSync(Buffer.from(await r.arrayBuffer())));
    assert.deepEqual(Object.keys(files).sort(), ['backup-complete', 'mailroom.db', 'secret.key', 'uploads/empty.png', 'uploads/logo.png'].map((f) => `${made.name}/${f}`));
    assert.equal(files[`${made.name}/secret.key`].toString(), 'the-key');
    assert.deepEqual([...files[`${made.name}/uploads/logo.png`]], [1, 2, 3, 4, 5]);
    assert.equal(files[`${made.name}/uploads/empty.png`].length, 0);
    const out = path.join(t.dataDir, 'restored.db');
    fs.writeFileSync(out, files[`${made.name}/mailroom.db`]);
    const db = new DatabaseSync(out);
    try {
      assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM profiles').get().n, 40);
    } finally { db.close(); }
  } finally { await t.close(); }
});

test('a folder with a backup name but no completion mark is not a backup, and a fresh working folder is left alone', async () => {
  const t = setup({});
  try {
    const root = backupsDir(t.cfg);
    fs.mkdirSync(path.join(root, 'backup-2025-12-31-00-00-00'), { recursive: true });
    fs.mkdirSync(path.join(root, 'backup-2026-01-01-00-00-00.1-aa.partial'), { recursive: true });
    assert.deepEqual(t.names(), [], 'the unfinished folder is not listed');
    assert.ok(tickBackup(t.app), 'so the daily job still takes one');
    assert.ok(fs.existsSync(path.join(root, 'backup-2026-01-01-00-00-00.1-aa.partial')), 'a working folder in use is not deleted');
  } finally { await t.close(); }
});
