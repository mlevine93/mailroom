import { DEFAULT_BASE, settings, call, allowOrigin } from './api.js';

const $ = (id) => document.getElementById(id);
const out = (text, bad = false) => { $('out').textContent = text; $('out').className = bad ? 'bad' : 'good'; };

const s = await settings();
$('base').value = s.base === DEFAULT_BASE ? '' : s.base;
$('key').value = s.key;

$('save').addEventListener('click', async () => {
  let base = $('base').value.trim() || DEFAULT_BASE;
  try { base = new URL(base).origin; } catch { return out('That server address does not look right.', true); }
  if (!/^https:\/\//.test(base) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) return out('Use an https:// address.', true);
  const key = $('key').value.trim();
  if (!key) return out('Paste your API key.', true);
  // A key belongs to the server it came from. Moving to another server needs that server's key, typed fresh, so a
  // mistyped or planted address never receives the key saved for the old one.
  if (base !== s.base && key === s.key) { $('key').value = ''; return out(`Paste the API key from ${base}. The saved key only works with ${s.base}.`, true); }
  if (!(await allowOrigin(base))) return out('The extension needs your OK to talk to that server.', true);
  await chrome.storage.local.set({ base, key });
  s.base = base; s.key = key;
  out('Checking…');
  try {
    const r = await call('GET', '/api/v1/lists');
    out(`Connected to ${r.brand.name}. ${r.lists.length} list${r.lists.length === 1 ? '' : 's'}.`);
  } catch (e) { out(e.message, true); }
});
