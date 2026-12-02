// Tiny DOM toolkit. No framework, no build step. Text is always set as text, never as HTML.
export const state = { csrf: '', email: '', brands: [], meta: {}, brand: null };

export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (['value', 'checked', 'disabled', 'selected', 'srcdoc', 'indeterminate'].includes(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false || kid === '') continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

const ICONS = {
  home: 'M3 11l9-7 9 7v8a1 1 0 01-1 1h-5v-6H9v6H4a1 1 0 01-1-1z',
  people: 'M16 19v-1a4 4 0 00-4-4H7a4 4 0 00-4 4v1M9.5 10a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM21 19v-1a4 4 0 00-3-3.9M15.5 3.2a3.5 3.5 0 010 6.6',
  lists: 'M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01',
  send: 'M21 3L10 14M21 3l-7 18-4-7-7-4z',
  flow: 'M6 3v6a3 3 0 003 3h6a3 3 0 013 3v6M6 3a2 2 0 100 .01M18 21a2 2 0 100-.01M6 9v12',
  mail: 'M3 6h18v12H3zM3 7l9 7 9-7',
  inbox: 'M3 13l3-8h12l3 8v6H3zM3 13h5l1 3h6l1-3h5',
  form: 'M5 3h14v18H5zM9 8h6M9 12h6M9 16h3',
  cog: 'M12 15a3 3 0 100-6 3 3 0 000 6zM19 12a7 7 0 00-.1-1.3l2-1.5-2-3.4-2.3 1a7 7 0 00-2.2-1.3L14 3h-4l-.4 2.5a7 7 0 00-2.2 1.3l-2.3-1-2 3.4 2 1.5a7 7 0 000 2.6l-2 1.5 2 3.4 2.3-1a7 7 0 002.2 1.3L10 21h4l.4-2.5a7 7 0 002.2-1.3l2.3 1 2-3.4-2-1.5c.07-.42.1-.86.1-1.3z',
  up: 'M12 19V5M5 12l7-7 7 7', down: 'M12 5v14M5 12l7 7 7-7', x: 'M6 6l12 12M18 6L6 18', plus: 'M12 5v14M5 12h14',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1', chev: 'M7 10l5 5 5-5', grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
};
export function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('fill', 'none'); svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8'); svg.setAttribute('stroke-linecap', 'round'); svg.setAttribute('stroke-linejoin', 'round'); svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', ICONS[name] || ''); svg.append(p);
  return svg;
}

export async function api(method, path, body) {
  const res = await fetch(path, {
    method, credentials: 'same-origin',
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(state.csrf ? { 'X-CSRF': state.csrf } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch { /* not JSON */ }
  if (res.status === 401 && !path.startsWith('/api/login') && !path.startsWith('/api/session')) { location.reload(); throw new Error('Please sign in again.'); }
  if (!res.ok) throw new Error(data?.error || `Something went wrong (${res.status}).`);
  return data;
}
export const B = (path = '') => `/api/admin/b/${state.brand.id}${path}`;

export function toast(message, bad = false) {
  const t = h('div', { class: 'toast' + (bad ? ' bad' : '') }, message);
  document.getElementById('toasts').append(t);
  setTimeout(() => t.remove(), bad ? 7000 : 3200);
}
// Wrap a click handler: disable the button while it runs and show any error.
export const act = (fn) => async (e) => {
  const btn = e?.currentTarget?.tagName === 'BUTTON' ? e.currentTarget : null;
  if (btn) btn.disabled = true;
  try { await fn(e); } catch (err) { toast(err.message, true); } finally { if (btn) btn.disabled = false; }
};

export function modal({ title, body, actions = [], size = '', onClose }) {
  const last = document.activeElement;
  const close = () => { scrim.remove(); document.removeEventListener('keydown', onKey); onClose?.(); last?.focus?.(); };
  const onKey = (e) => { if (e.key === 'Escape' && document.querySelectorAll('.scrim').length && scrim === [...document.querySelectorAll('.scrim')].pop()) close(); };
  const box = h('div', { class: 'modal ' + size, role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('header', {}, h('h2', {}, title), h('button', { class: 'btn ghost small', 'aria-label': 'Close', onclick: () => close() }, icon('x'))),
    body,
    actions.length ? h('footer', {}, actions) : null);
  const scrim = h('div', { class: 'scrim', onmousedown: (e) => { if (e.target === scrim) close(); } }, box);
  document.body.append(scrim);
  document.addEventListener('keydown', onKey);
  (box.querySelector('input, textarea, select') || box.querySelector('button.primary') || box.querySelector('button'))?.focus();
  return { close, box };
}

export function confirmBox(title, text, { label = 'Confirm', danger = false, go = false } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const m = modal({
      title, body: typeof text === 'string' ? h('p', {}, text) : text, onClose: () => { if (!done) resolve(false); },
      actions: [h('button', { class: 'btn', onclick: () => m.close() }, 'Cancel'),
        h('button', { class: 'btn ' + (danger ? 'danger' : go ? 'go' : 'primary'), onclick: () => { done = true; m.close(); resolve(true); } }, label)],
    });
  });
}

export function menu(anchor, items) {
  document.querySelectorAll('.menu').forEach((m) => m.remove());
  const el = h('div', { class: 'menu', role: 'menu' }, items.map((it) =>
    it === '-' ? h('hr') : it.label && !it.onclick && !it.href ? h('div', { class: 'lbl' }, it.label)
      : it.href ? h('a', { href: it.href, role: 'menuitem', onclick: () => el.remove() }, it.icon, it.label)
        : h('button', { role: 'menuitem', onclick: () => { el.remove(); it.onclick(); } }, it.icon, it.label)));
  document.body.append(el);
  const r = anchor.getBoundingClientRect();
  el.style.left = Math.max(8, Math.min(r.left + scrollX, scrollX + innerWidth - el.offsetWidth - 8)) + 'px';
  const below = r.bottom + scrollY + 6;
  el.style.top = (r.bottom + el.offsetHeight + 12 > innerHeight ? Math.max(scrollY + 8, r.top + scrollY - el.offsetHeight - 6) : below) + 'px';
  const off = (e) => { if (!el.contains(e.target)) { el.remove(); document.removeEventListener('mousedown', off); } };
  setTimeout(() => document.addEventListener('mousedown', off));
  el.querySelector('button, a')?.focus();
  el.addEventListener('keydown', (e) => { if (e.key === 'Escape') { el.remove(); anchor.focus(); } });
  return el;
}

export const field = (label, input, hint) => h('label', { class: 'f' }, label, input, hint ? h('span', { class: 'hint' }, hint) : null);
export const input = (value, oninput, attrs = {}) => h('input', { type: 'text', value: value ?? '', oninput: (e) => oninput?.(e.target.value), ...attrs });
export const textarea = (value, oninput, attrs = {}) => h('textarea', { oninput: (e) => oninput?.(e.target.value), ...attrs }, value ?? '');
export const select = (options, value, onchange, attrs = {}) =>
  h('select', { onchange: (e) => onchange?.(e.target.value), ...attrs }, options.map(([v, label]) => h('option', { value: v, selected: String(v) === String(value) }, label)));
export const check = (label, checked, onchange, hint) =>
  h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!checked, onchange: (e) => onchange?.(e.target.checked) }), h('span', {}, label, hint ? h('small', { style: { display: 'block' } }, hint) : null));
export const seg = (options, value, onchange) => {
  const el = h('div', { class: 'seg', role: 'group' }, options.map(([v, label]) =>
    h('button', { type: 'button', 'aria-pressed': String(v === value), onclick: () => { [...el.children].forEach((b, i) => b.setAttribute('aria-pressed', String(options[i][0] === v))); onchange(v); } }, label)));
  return el;
};

export const num = (n) => Number(n || 0).toLocaleString('en-US');
export const pct = (a, b) => (b ? Math.round((100 * (a || 0)) / b) + '%' : '–');
export const when = (ts) => (ts ? new Date(ts).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '–');
export const day = (ts) => (ts ? new Date(ts).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '–');
export function ago(ts) {
  if (!ts) return '–';
  const s = (Date.now() - ts) / 1000;
  if (s < 0) { const f = -s; return f < 3600 ? `in ${Math.ceil(f / 60)} min` : f < 86400 ? `in ${Math.round(f / 3600)} hr` : `in ${Math.round(f / 86400)} days`; }
  return s < 60 ? 'just now' : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} hr ago` : s < 30 * 86400 ? `${Math.floor(s / 86400)} days ago` : day(ts);
}

const STATUS = {
  subscribed: ['good', 'Subscribed'], none: ['', 'No consent yet'], unsubscribed: ['warn', 'Unsubscribed'], bounced: ['bad', 'Bounced'], complained: ['bad', 'Reported spam'],
  sent: ['good', 'Sent'], dry: ['info', 'Test mode'], queued: ['warn', 'Waiting'], sending: ['warn', 'Sending'], failed: ['bad', 'Failed'], skipped: ['', 'Skipped'],
  draft: ['', 'Draft'], live: ['good', 'On'], paused: ['warn', 'Paused'], scheduled: ['info', 'Approved'], cancelled: ['', 'Cancelled'],
  active: ['info', 'In progress'], done: ['good', 'Finished'], exited: ['', 'Left early'],
};
export const pill = (status, label) => h('span', { class: 'pill ' + (STATUS[status]?.[0] || '') }, label || STATUS[status]?.[1] || status);

export const empty = (title, text, action) => h('div', { class: 'empty' }, h('h2', {}, title), h('p', {}, text), action || null);
export const pagehead = (title, sub, ...actions) => h('div', { class: 'pagehead' }, h('div', { class: 'grow' }, h('h1', {}, title), sub ? h('p', {}, sub) : null), h('div', { class: 'row' }, actions));
export const go = (path) => { location.hash = path; };
export const link = (path) => `#/b/${state.brand.id}/${path}`;

export function pager(data, onPage) {
  const pages = Math.max(1, Math.ceil(data.total / data.size));
  return h('div', { class: 'pager' }, `${num(data.total)} total`,
    pages > 1 ? [h('button', { class: 'btn small', disabled: data.page <= 1, onclick: () => onPage(data.page - 1) }, 'Previous'), `Page ${data.page} of ${pages}`,
      h('button', { class: 'btn small', disabled: data.page >= pages, onclick: () => onPage(data.page + 1) }, 'Next')] : null);
}

export async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast('Copied.'); } catch { toast('Could not copy. Select the text and copy it by hand.', true); }
}

// Pages register a "has unsaved changes" check so navigation can warn first.
let dirtyCheck = null;
export const setDirty = (fn) => { dirtyCheck = fn; };
export const isDirty = () => { try { return !!dirtyCheck?.(); } catch { return false; } };
window.addEventListener('beforeunload', (e) => { if (isDirty()) { e.preventDefault(); e.returnValue = ''; } });

// replaceChildren() turns a null child into the text "null"; this skips null, false and '' the way h() does.
export const fill = (el, ...kids) => el.replaceChildren(...kids.flat(Infinity).filter((k) => k != null && k !== false && k !== '').map((k) => (k.nodeType ? k : document.createTextNode(String(k)))));
