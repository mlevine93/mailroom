import test from 'node:test';
import assert from 'node:assert/strict';
import { findPeople, grabEmail } from '../extension/page.js';

// A stand-in for the few parts of a browser page the readers touch.
function fakePage({ title = '', selection = '', text = '', chips = [], mailtos = [], frames = [] }) {
  const el = (attrs, textContent = '') => ({ attrs, getAttribute: (k) => attrs[k] ?? null, setAttribute: (k, v) => { attrs[k] = v; }, textContent });
  // A copied document: its links are the ones the test passes in, and outerHTML reflects any rewrites.
  const doc = (t, body, links = [], images = 0) => {
    const copyLinks = () => links.map((a) => el({ ...a }));
    return {
      title: t, body: { innerText: body }, images: { length: images }, baseURI: 'https://app.test/emails/42/', querySelector: () => null,
      documentElement: { cloneNode: () => { const ls = copyLinks(); return { querySelectorAll: () => ls, get outerHTML() { return `<html><body>${body}${ls.map((l) => `<a href="${l.attrs.href ?? ''}" src="${l.attrs.src ?? ''}"></a>`).join('')}</body></html>`; } }; } },
    };
  };
  const main = doc(title, text);
  main.querySelectorAll = (sel) => {
    if (sel === '[email]') return chips.map(([email, name]) => el({ email, name }, name));
    if (sel.startsWith('a[href^="mailto:"')) return mailtos.map(([href, t]) => el({ href }, t));
    if (sel === 'iframe') return frames.map((f) => {
      const box = { getBoundingClientRect: () => (f.small ? { width: 1, height: 1 } : { width: 600, height: 800 }) };
      return f.blocked ? { ...box, get contentDocument() { throw new Error('cross-origin'); } } : { ...box, contentDocument: doc(f.title, f.text, f.links, f.images) };
    });
    return [];
  };
  globalThis.document = main;
  globalThis.getSelection = () => selection;
  globalThis.location = { href: 'https://app.test/page?token=secret#x', origin: 'https://app.test', pathname: '/page' };
}

test('findPeople: selection first, then chips, mailto links and page text, no repeats', () => {
  fakePage({
    selection: 'write to Lee@Shop.test please',
    chips: [['pat@shop.test', 'Pat Lee']],
    mailtos: [['mailto:sam%40x.test?subject=hi', 'Sam Ray'], ['mailto:bad', 'x']],
    text: 'Contact: billing@acme.test or pat@shop.test',
  });
  assert.deepEqual(findPeople(), [
    { email: 'lee@shop.test', name: '' }, { email: 'pat@shop.test', name: 'Pat' }, { email: 'sam@x.test', name: 'Sam' }, { email: 'billing@acme.test', name: '' },
  ]);
});

test('grabEmail: an email preview frame wins over the app around it; a plain page is used as is', () => {
  const body = 'Our fall sale starts Friday with twenty percent off everything in the shop. '.repeat(4);
  const links = [{ href: 'shop/sale' }, { src: '/img/hero.png' }, { href: 'https://other.test/x' }, { href: 'mailto:hi@x.test' }, { href: '#top' }];
  fakePage({ title: 'Klaviyo', text: 'menu', frames: [{ blocked: true }, { title: 'Fall sale', text: body, links }, { title: 'tiny', text: 'hi' }] });
  let g = grabEmail();
  assert.equal(g.from, 'preview');
  assert.equal(g.frames, 0);
  assert.equal(g.subject, 'Fall sale');
  assert.match(g.html, /^<!doctype html>\n<html><body>Our fall sale/);
  // Relative links and pictures are written out in full; full addresses, mailto and #links are left alone.
  for (const want of ['href="https://app.test/emails/42/shop/sale"', 'src="https://app.test/img/hero.png"', 'href="https://other.test/x"', 'href="mailto:hi@x.test"', 'href="#top"']) assert.ok(g.html.includes(want), want);
  // The reader's personal code in the address is never sent.
  assert.equal(g.url, 'https://app.test/page');
  fakePage({ title: 'Fall sale', text: body, frames: [{ title: 'ad', text: 'short', small: true }] });
  g = grabEmail();
  assert.equal(g.from, 'page');
  assert.equal(g.frames, 0);
  assert.equal(g.subject, 'Fall sale');
  // An app whose big preview cannot be read: the popup must warn before saving the whole page.
  fakePage({ title: 'Klaviyo', text: body, frames: [{ blocked: true }] });
  assert.deepEqual([grabEmail().from, grabEmail().frames], ['page', 1]);
  // An email that is one big picture is still the email; merge tags in links are left exactly as written.
  fakePage({ title: 'Klaviyo', text: body, frames: [{ title: 'Pic', text: '', images: 1, links: [{ href: '{{ unsubscribe_url }}' }, { href: '*|UNSUB|*' }] }] });
  g = grabEmail();
  assert.equal(g.from, 'preview');
  assert.ok(g.html.includes('href="{{ unsubscribe_url }}"') && g.html.includes('href="*|UNSUB|*"'));
});
