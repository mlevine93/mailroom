// Talks to the user's own Own Your Email server with their site API key. Nothing is sent anywhere else.
export const DEFAULT_BASE = 'https://ownyouremail.io';

export async function settings() {
  const s = await chrome.storage.local.get({ base: DEFAULT_BASE, key: '' });
  return { base: String(s.base || DEFAULT_BASE).replace(/\/+$/, ''), key: String(s.key || '') };
}

export async function call(method, path, body) {
  const { base, key } = await settings();
  if (!key) throw new Error('Add your API key in the extension settings first.');
  let res;
  try {
    res = await fetch(base + path, {
      method,
      headers: { Authorization: `Bearer ${key}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error(`Could not reach ${base}. Check the address in settings.`);
  }
  let data = {};
  try { data = await res.json(); } catch { /* not JSON */ }
  if (!res.ok) throw new Error(data.error || `The server said no (${res.status}).`);
  return data;
}

// A server other than ownyouremail.io needs the user's say-so before the extension may talk to it.
export async function allowOrigin(base) {
  const origin = new URL(base).origin + '/*';
  if (origin === DEFAULT_BASE + '/*') return true;
  return chrome.permissions.request({ origins: [origin] });
}
