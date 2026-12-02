// Small maintenance commands, run on the machine the app runs on:
//   node server/cli.js backup [folder]        a complete, consistent copy of the data, safe to take while the app is running
//   node server/cli.js reset-owner-password   prints a one-time link for the owner to choose a new password
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { loadConfig } from './index.js';
import { rand, sha } from './crypto.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
try { process.loadEnvFile(path.join(ROOT, '.env')); } catch { /* no .env file, which is fine */ }
const [cmd, arg] = process.argv.slice(2);
const cfg = loadConfig();

if (cmd === 'backup') {
  const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
  const dir = path.resolve(arg || path.join(cfg.dataDir, 'backups'), `backup-${stamp}`);
  fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(cfg.dbFile);
  // VACUUM INTO writes one complete file, including changes still sitting in the write-ahead log.
  db.prepare('VACUUM INTO ?').run(path.join(dir, 'mailroom.db'));
  db.close();
  const key = path.join(cfg.dataDir, 'secret.key');
  if (fs.existsSync(key)) fs.copyFileSync(key, path.join(dir, 'secret.key'));
  const uploads = path.join(cfg.dataDir, 'uploads');
  if (fs.existsSync(uploads)) fs.cpSync(uploads, path.join(dir, 'uploads'), { recursive: true });
  const check = new DatabaseSync(path.join(dir, 'mailroom.db'));
  const ok = check.prepare('PRAGMA integrity_check').get().integrity_check;
  const people = check.prepare('SELECT COUNT(*) AS n FROM profiles').get().n;
  check.close();
  if (ok !== 'ok') { console.error('The copy did not pass its integrity check. Do not rely on it.'); process.exit(1); }
  console.log(`Backup written to ${dir}\n  database checked: ok, ${people} people\n  ${fs.existsSync(key) ? 'secret.key included' : 'no secret.key (APP_SECRET is set in the environment: keep a copy of that value too)'}\nCopy this folder somewhere off this machine. To restore: stop the app, put these files in the data folder, start the app.`);
} else if (cmd === 'reset-owner-password') {
  const db = new DatabaseSync(cfg.dbFile);
  const owner = db.prepare(`SELECT id, email FROM users WHERE role = 'owner' ORDER BY id LIMIT 1`).get();
  if (!owner) { console.error('No owner account exists yet. Open the app to create one.'); process.exit(1); }
  const token = rand(24);
  const now = Date.now();
  db.prepare(`DELETE FROM invites WHERE kind = 'reset' AND user_id = ? AND used_at IS NULL`).run(owner.id);
  db.prepare(`INSERT INTO invites(token_hash, kind, user_id, name, all_brands, brands, created_by, expires_at, created_at) VALUES(?, 'reset', ?, '', 1, '[]', ?, ?, ?)`).run(sha(token), owner.id, owner.id, now + 3600e3, now);
  db.close();
  console.log(`Open this link within one hour to choose a new password for ${owner.email}:\n\n  ${cfg.publicUrl}/#/join/${token}\n\nIt works once. Everyone signed in as the owner is signed out when it is used.`);
} else {
  console.log('Commands:\n  node server/cli.js backup [folder]\n  node server/cli.js reset-owner-password');
  process.exit(cmd ? 1 : 0);
}
