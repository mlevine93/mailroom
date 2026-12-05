import { settings, call } from './api.js';
import { findPeople, grabEmail } from './page.js';

const $ = (id) => document.getElementById(id);
const out = (text, bad = false) => { $('out').textContent = text; $('out').className = bad ? 'bad' : 'good'; };
const show = (id, on = true) => { $(id).hidden = !on; };
const openSettings = (e) => { e?.preventDefault(); chrome.runtime.openOptionsPage(); window.close(); };
$('settings').addEventListener('click', openSettings);
$('open-settings').addEventListener('click', openSettings);

// Run one of page.js's readers in the tab the user opened us on. Chrome pages and the Web Store cannot be read.
async function inPage(func) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  try {
    const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func });
    return r?.result ?? null;
  } catch { return null; }
}

function tab(name) {
  for (const b of document.querySelectorAll('#tabs button')) b.setAttribute('aria-pressed', String(b.dataset.tab === name));
  show('person', name === 'person'); show('importer', name === 'importer');
  out('');
  chrome.storage.local.set({ tab: name });
}
for (const b of document.querySelectorAll('#tabs button')) b.addEventListener('click', () => tab(b.dataset.tab));


async function loadLists() {
  try {
    const r = await call('GET', '/api/v1/lists');
    $('brand').textContent = '· ' + r.brand.name;
    const { list: lastList } = await chrome.storage.local.get({ list: '' });
    for (const l of r.lists) { const o = new Option(l.name, String(l.id)); $('list').add(o); }
    if ([...$('list').options].some((o) => o.value === lastList)) $('list').value = lastList;
  } catch (e) { out(e.message, true); }
}

let people = [];
async function loadPeople() {
  people = (await inPage(findPeople)) || [];
  for (const p of people) $('found').append(new Option(p.email));
  // Only into empty boxes: the scan never overwrites what the user already typed.
  if (people[0] && !$('email').value.trim() && !$('first').value.trim()) { $('email').value = people[0].email; $('first').value = people[0].name; autoName = people[0].name; }
  $('found-note').textContent = people.length > 1 ? `${people.length} addresses on this page. Pick another from the box.` : people.length ? '' : 'No address found on this page. Type one in.';
}
// A name the extension filled in belongs to that address: picking another address swaps it, a typed name stays.
let autoName = people[0]?.name ?? '';
$('email').addEventListener('change', () => {
  const p = people.find((x) => x.email === $('email').value.trim().toLowerCase());
  if ($('first').value === autoName) { autoName = p?.name || ''; $('first').value = autoName; }
  // Consent is given by one person: a different address starts unticked.
  $('consent').checked = false;
});

$('add').addEventListener('click', async () => {
  const email = $('email').value.trim();
  if (!email) return out('Type an email address.', true);
  $('add').disabled = true;
  try {
    const list = $('list').value;
    await chrome.storage.local.set({ list });
    const r = await call('POST', '/api/v1/identify', {
      email, first_name: $('first').value.trim(), lists: list ? [Number(list)] : [],
      consent: $('consent').checked, consent_source: 'added from the browser extension',
    });
    out(`${r.created ? 'Added' : 'Updated'} ${email}${list ? ' and put them on ' + $('list').selectedOptions[0].text : ''}.`);
    $('consent').checked = false;
  } catch (e) { out(e.message, true); } finally { $('add').disabled = false; }
});

let grabbed = null;
async function loadEmail() {
  grabbed = await inPage(grabEmail);
  if (!grabbed) { $('email-found').textContent = 'This page cannot be read. Open the email\'s "view in browser" page and try again.'; $('import').disabled = true; return; }
  $('subject').value = grabbed.subject;
  $('name').value = grabbed.subject;
  $('email-found').textContent = grabbed.chars < 100
    ? 'Not much text on this page. Is the email open?'
    : `Found ${grabbed.from === 'preview' ? 'an email preview' : 'this page'} (${grabbed.chars.toLocaleString()} characters of text).`;
  // Inside an app whose preview could not be read, the "email" would be the app itself, with account details in it.
  if (grabbed.from === 'page' && grabbed.frames) {
    $('email-found').textContent = 'The email preview on this page could not be read, so this would save the whole page, including the app around it. Open the email\'s "view in browser" page instead.';
    $('import').textContent = 'Save the whole page anyway';
    $('import').classList.add('warn');
  }
}

$('import').addEventListener('click', async () => {
  if (!grabbed) return;
  if (grabbed.from === 'page' && grabbed.frames && !$('import').dataset.sure) { $('import').dataset.sure = '1'; return out('Press again to save the whole page.', true); }
  $('import').disabled = true;
  try {
    const r = await call('POST', '/api/v1/templates', { name: $('name').value.trim(), subject: $('subject').value.trim(), html: grabbed.html, source_url: grabbed.url });
    out(`Saved as "${r.name}" in your saved emails.`);
  } catch (e) { out(e.message, true); } finally { $('import').disabled = false; }
});

// Start once everything above is defined.
const s = await settings();
if (!s.key) { show('setup'); } else {
  show('tabs');
  const { tab: last } = await chrome.storage.local.get({ tab: 'person' });
  tab(last === 'importer' ? 'importer' : 'person');
  loadLists(); loadPeople(); loadEmail();
}
