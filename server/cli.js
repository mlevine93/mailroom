// Small maintenance commands, run on the machine the app runs on:
//   node server/cli.js backup [folder]        a complete, consistent copy of the data, safe to take while the app is running
//   node server/cli.js reset-owner-password   prints a one-time link for the owner to choose a new password
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { loadConfig } from './index.js';
import { rand, sha } from './crypto.js';
import { takeBackup, backupsDir } from './backup.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
try { process.loadEnvFile(path.join(ROOT, '.env')); } catch { /* no .env file, which is fine */ }
const [cmd, arg] = process.argv.slice(2);
const cfg = loadConfig();

if (cmd === 'backup') {
  // With no folder given, the copy goes beside the app's own daily backups (<data folder>/backups).
  const root = path.resolve(arg || backupsDir(cfg));
  const db = new DatabaseSync(cfg.dbFile);
  let made;
  try {
    made = takeBackup({ vacuumInto: (file) => db.prepare('VACUUM INTO ?').run(file), dataDir: cfg.dataDir, root, needKey: cfg.keyInFile === true ? cfg.secret : null });
  } catch (e) {
    console.error(`${e.message}
No backup was written. Do not rely on an older attempt in that folder.`);
    process.exit(1);
  } finally { db.close(); }
  console.log(`Backup written to ${made.dir}
  database checked: ok, ${made.people} people
  ${made.hasKey ? 'secret.key included' : 'no secret.key (APP_SECRET is set in the environment: keep a copy of that value too)'}
Copy this folder somewhere off this machine. To restore: stop the app, put these files in the data folder, start the app.`);
} else if (cmd === 'reset-owner-password') {
  const db = new DatabaseSync(cfg.dbFile);
  const owner = db.prepare(`SELECT id, email FROM users WHERE role = 'owner' ORDER BY id LIMIT 1`).get();
  if (!owner) { console.error('No owner account exists yet. Open the app to create one.'); process.exit(1); }
  const token = rand(24);
  const now = Date.now();
  db.prepare(`DELETE FROM invites WHERE kind = 'reset' AND user_id = ? AND used_at IS NULL`).run(owner.id);
  db.prepare(`INSERT INTO invites(token_hash, kind, user_id, name, all_brands, brands, created_by, expires_at, created_at) VALUES(?, 'reset', ?, '', 1, '[]', ?, ?, ?)`).run(sha(token), owner.id, owner.id, now + 3600e3, now);
  db.close();
  console.log(`Open this link within one hour to choose a new password for ${owner.email}:\n\n  ${cfg.publicUrl}/?signin#/join/${token}\n\nIt works once. Everyone signed in as the owner is signed out when it is used.`);
} else {
  console.log('Commands:\n  node server/cli.js backup [folder]\n  node server/cli.js reset-owner-password');
  process.exit(cmd ? 1 : 0);
}
