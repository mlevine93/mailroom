// Functions run inside the page the user is looking at, only when they open the extension on it (activeTab).
// They read; they never change the page. Each must stand alone: Chrome copies the function body into the page.

// Email addresses on screen, most likely first: selected text, Gmail's sender and recipient chips, mailto links, page text.
export function findPeople() {
  const found = new Map();
  const RE = /[^\s@<>(),;:"'[\]]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}/gi;
  const add = (email, name = '') => {
    const e = String(email || '').trim().replace(/^mailto:/i, '').toLowerCase();
    if (!/^[^\s@<>]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/i.test(e) || found.has(e)) return;
    const n = String(name || '').trim();
    found.set(e, n && !n.includes('@') ? n.split(/\s+/)[0].slice(0, 60) : '');
  };
  for (const e of String(getSelection() || '').match(RE) || []) add(e);
  for (const el of document.querySelectorAll('[email]')) add(el.getAttribute('email'), el.getAttribute('name') || el.textContent);
  for (const a of document.querySelectorAll('a[href^="mailto:" i]')) {
    try { add(decodeURIComponent(a.getAttribute('href').slice(7).split('?')[0]), a.textContent); } catch { /* bad link */ }
  }
  for (const e of (document.body?.innerText || '').slice(0, 200000).match(RE) || []) { if (found.size >= 25) break; add(e); }
  return [...found].slice(0, 25).map(([email, name]) => ({ email, name }));
}

// The email on this page. A web-version page is the email itself; an app's preview usually sits in a frame, so the
// frame with the most text wins when it holds a real email's worth.
export function grabEmail() {
  const docs = [];
  let bigFrames = 0;
  for (const f of document.querySelectorAll('iframe')) {
    const box = f.getBoundingClientRect?.() || { width: 0, height: 0 };
    if (box.width >= 300 && box.height >= 200) bigFrames++;
    try { if (f.contentDocument?.body) docs.push(f.contentDocument); } catch { /* another site's frame */ }
  }
  const size = (d) => (d.body?.innerText || '').trim().length;
  // A picture counts as a good amount of email: some emails are one big image.
  const weight = (d) => size(d) + 250 * (d.images?.length || 0);
  docs.sort((a, b) => weight(b) - weight(a));
  const frame = docs[0] && weight(docs[0]) >= 200 ? docs[0] : null;
  const doc = frame || document;
  const title = (frame ? frame.title : '') || document.title || document.querySelector('h1')?.textContent || '';
  // Links and images keep working once the email leaves this page: relative addresses are written out in full.
  const copy = doc.documentElement.cloneNode(true);
  for (const el of copy.querySelectorAll('[href], [src]')) {
    for (const attr of ['href', 'src']) {
      const v = el.getAttribute(attr);
      // Merge tags ({{ unsubscribe_url }}, *|UNSUB|*, {% ... %}) are left exactly as written.
      if (v && !/\{\{|\{%|\*\|/.test(v) && !/^(#|mailto:|tel:|data:|[a-z][a-z0-9+.-]*:\/\/)/i.test(v.trim())) { try { el.setAttribute(attr, new URL(v, doc.baseURI).href); } catch { /* not an address */ } }
    }
  }
  return {
    html: '<!doctype html>\n' + copy.outerHTML,
    subject: title.replace(/\s+/g, ' ').trim().slice(0, 300),
    // Without the query and #part: a personal "view in browser" link can carry the reader's own access code.
    chars: size(doc), from: frame ? 'preview' : 'page', frames: frame ? 0 : bigFrames, url: location.origin + location.pathname,
  };
}
