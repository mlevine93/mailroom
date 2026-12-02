import { h, fill, api, B, state, toast, act, modal, confirmBox, field, input, textarea, select, check, pill, num, when, day, copy, icon, go, setDirty } from '../ui.js';
import { loadBrands, rerender } from '../app.js';
import { FONTS } from '../richtext.js';
import { richEditor, loadSignatures, forgetSignatures } from '../components.js';

const BODY_SIZES = [9, 10, 10.5, 11, 12, 13, 14, 15, 16, 18, 20];

export async function settingsPage() {
  const b = state.brand;
  const [keys, sup] = await Promise.all([api('GET', B('/keys')), api('GET', B('/suppressions'))]);
  const v = { name: b.name, from_name: b.from_name, from_email: b.from_email, reply_to: b.reply_to, postal_address: b.postal_address, website: b.website, logo_url: b.logo_url, theme: { ...b.theme } };
  let saved = JSON.stringify(v);
  setDirty(() => saved !== JSON.stringify(v));
  const reload = async () => { await loadBrands(); rerender(); };

  // look preview
  const frame = h('iframe', { sandbox: '', title: 'Sample email', style: { width: '100%', height: '430px', border: '1px solid var(--line)', borderRadius: '10px' } });
  let t;
  const sample = { subject: 'A sample', mode: 'blocks', blocks: [{ type: 'heading', text: 'This is how your emails look', size: 'h2' }, { type: 'text', text: 'Hi {{ first_name|default:"there" }},\n\nColors, font, size and corners here apply to every email this brand sends. [Links look like this](https://example.com).' }, { type: 'button', label: 'A button', url: 'https://example.com' }] };
  // The preview uses saved brand settings, so it refreshes after each save.
  const preview = () => api('POST', B('/render'), { content: sample }).then((r) => { frame.srcdoc = r.html; }).catch(() => {});
  preview();
  const saveBrand = act(async () => { const r = await api('PATCH', B(''), v); saved = JSON.stringify(v); state.brand = r.brand; await loadBrands(); toast('Saved.'); preview(); });
  const color = (key, label) => h('label', { class: 'f' }, label, h('div', { class: 'row' }, h('input', { type: 'color', value: v.theme[key], oninput: (e) => { v.theme[key] = e.target.value; } })));

  // sending service
  const P = state.meta.providers;
  const pv = { provider: b.provider, provider_config: { ...b.provider_config }, rate_per_min: b.rate_per_min, track_opens: b.track_opens, track_clicks: b.track_clicks };
  const provBox = h('div', { class: 'stack' });
  const LABEL = { api_key: 'API key', host: 'Mail server (host)', port: 'Port', secure: 'Security', user: 'Username', pass: 'Password or app password' };
  function drawProvider() {
    const p = P[pv.provider];
    if (pv.provider === 'smtp' && !pv.provider_config.secure) pv.provider_config.secure = 'tls';
    fill(provBox, ...[
      field('Service', select([['none', 'None yet (test mode only)'], ...Object.entries(P).map(([k, x]) => [k, x.label])], pv.provider, (x) => { pv.provider = x; pv.provider_config = x === b.provider ? { ...b.provider_config } : {}; drawProvider(); })),
      pv.provider === 'resend' ? h('div', { class: 'note' }, 'Resend has a free plan; check their site for its current limits. Create an account, verify your domain there, then paste an API key here.') : null,
      pv.provider === 'smtp' ? h('div', { class: 'note' }, 'Works with any mailbox. For Google Workspace: host smtp.gmail.com, port 465, security TLS, and an app password. Mailbox providers cap daily volume and are built for person-to-person mail, so use this for small lists. Some hosts block mail ports: on Railway\'s Free, Trial and Hobby plans SMTP cannot connect, so use Resend there. Setup steps: docs/SENDING.md in the project.') : null,
      p ? h('div', { class: 'grid cols-2' }, p.fields.map((f) => f === 'secure'
        ? field(LABEL[f], select([['tls', 'TLS (port 465)'], ['starttls', 'STARTTLS (port 587)']], pv.provider_config.secure || 'tls', (x) => { pv.provider_config.secure = x; }))
        : field(LABEL[f] || f, input(pv.provider_config[f] || '', (x) => { pv.provider_config[f] = x; }, { type: p.secret.includes(f) ? 'password' : 'text', autocomplete: p.secret.includes(f) ? 'new-password' : 'off', placeholder: p.secret.includes(f) && b.has_secret && pv.provider === b.provider ? 'Saved. Leave blank to keep it.' : '' })))) : null,
      pv.provider === 'resend' ? h('details', {}, h('summary', { style: { cursor: 'pointer', fontWeight: 600, fontSize: '14px' } }, 'Bounces and spam reports (recommended)'),
        h('div', { class: 'stack', style: { marginTop: '10px' } }, h('p', { class: 'muted' }, 'In Resend, add a webhook pointing at this address for the bounced, complained and delivered events. Then paste its signing secret below. Addresses that bounce or report spam are then blocked automatically.'),
          h('div', { class: 'row' }, h('code', { class: 'grow', style: { wordBreak: 'break-all' } }, b.webhook_url), h('button', { class: 'btn small', onclick: () => copy(b.webhook_url) }, 'Copy')),
          field('Webhook signing secret', input('', (x) => { pv.provider_config.webhook_secret = x; }, { type: 'password', autocomplete: 'new-password', placeholder: b.has_webhook_secret ? 'Saved. Leave blank to keep it.' : 'whsec_…' })))) : null,
      h('div', { class: 'grid cols-2' }, field('Fastest pace (emails per minute)', input(pv.rate_per_min, (x) => { pv.rate_per_min = Number(x) || 30; }, { type: 'number', min: 1, max: 600 }), 'Slower is kinder to a new sending domain.'),
        h('div', { class: 'stack', style: { gap: '8px', paddingTop: '22px' } }, check('Count opens', pv.track_opens, (x) => { pv.track_opens = x; }), check('Count link clicks', pv.track_clicks, (x) => { pv.track_clicks = x; }))),
      h('div', { class: 'row' }, h('div', { class: 'grow' }), h('button', { class: 'btn primary', onclick: act(async () => { await api('PATCH', B(''), pv); toast('Sending settings saved.'); await reload(); }) }, 'Save sending settings'))].filter(Boolean));
  }
  drawProvider();

  // domain check
  const dnsBox = h('div', {});
  let selector = '';
  const runDns = act(async () => {
    fill(dnsBox, h('p', { class: 'muted' }, 'Looking up your domain…'));
    const r = await api('GET', B('/dns?selector=' + encodeURIComponent(selector)));
    fill(dnsBox, r.checks.length ? h('div', { class: 'stack', style: { gap: '8px' } }, r.checks.map((c) => h('div', { class: 'row top' }, pill(c.status === 'pass' ? 'sent' : c.status === 'fail' ? 'failed' : 'queued', c.status === 'pass' ? 'Found' : c.status === 'fail' ? 'Missing' : 'Not found'),
      h('div', { class: 'grow' }, h('b', {}, c.name), ' ', c.help, c.record ? h('small', { class: 'mono', style: { display: 'block', wordBreak: 'break-all' } }, c.record) : null))),
    h('small', {}, `Checked ${r.domain}. These records live at your domain registrar and tell Gmail, Yahoo and others that this mail is really from you.`)) : h('p', { class: 'muted' }, r.note));
  });

  // go live
  const liveCard = h('div', { class: 'card stack' }, h('div', { class: 'row' }, h('h2', { class: 'grow' }, 'Test mode or live'), pill(b.live ? 'live' : 'dry', b.live ? 'Live' : 'Test mode')),
    h('p', { class: 'muted', style: { margin: 0 } }, b.live ? 'Approved campaigns and automations that are on send real email.' : 'Everything runs exactly as it would live, except that emails are written to the Outbox instead of being sent. Use this to check a new brand end to end.'),
    state.meta.local && !b.live ? h('div', { class: 'note warn' }, 'This copy runs on your own computer. Going live needs it online at a public address, so that unsubscribe links and open tracking work for the people you email.') : null,
    h('div', {}, b.live
      ? h('button', { class: 'btn', onclick: act(async () => { await api('PATCH', B(''), { live: false }); toast('Back in test mode.'); await reload(); }) }, 'Switch back to test mode')
      : h('button', { class: 'btn go', onclick: act(async () => {
        if (!(await confirmBox(`Take ${b.name} live?`, h('div', { class: 'stack' }, h('p', {}, `From this moment, automations that are on and campaigns you approve send real email from ${b.from_email || 'your From address'}.`), h('p', { class: 'muted' }, 'Emails already written in test mode are not sent. Anything still waiting in the queue will send.')), { label: 'Go live', go: true }))) return;
        await api('PATCH', B(''), { live: true }); toast(`${b.name} is live.`); await reload();
      }) }, 'Go live…')));

  // site connection
  const base = state.meta.public_url;
  const newKey = act(async () => {
    const r = await api('POST', B('/keys'), { name: 'Website' });
    modal({ title: 'Your new key', body: h('div', { class: 'stack' }, h('p', {}, 'Copy it now. For safety it is shown only this once.'), h('pre', { class: 'snip' }, r.key), h('button', { class: 'btn', onclick: () => copy(r.key) }, icon('copy'), 'Copy key')), onClose: rerender });
  });
  const snippet = `// Tell Own Your Email something happened (starts any automation tied to that event)
await fetch("${base}/api/v1/track", {
  method: "POST",
  headers: { "Authorization": "Bearer YOUR_KEY", "Content-Type": "application/json" },
  body: JSON.stringify({
    email: "parent@example.com",
    event: "Package Shipped",
    props: { child_first_name: "Max", item: "Letter 3" },
    dedupe_key: "shipment-1042"   // same key twice is ignored, so retries are safe
  })
});

// Add or update a person, with consent, and put them on a list
await fetch("${base}/api/v1/identify", {
  method: "POST",
  headers: { "Authorization": "Bearer YOUR_KEY", "Content-Type": "application/json" },
  body: JSON.stringify({ email: "parent@example.com", first_name: "Ann", lists: ["Newsletter"],
                         consent: true, consent_source: "website footer form" })
});`;

  const supImport = () => {
    let text = '';
    const m = modal({
      title: 'Add addresses that must never be emailed',
      body: h('div', { class: 'stack' }, h('p', { class: 'muted' }, 'Paste one address per line, or an exported suppression list from another tool. They are blocked for this brand, whatever list they are on.'), textarea('', (x) => { text = x; }, { rows: 8, 'aria-label': 'Addresses' })),
      actions: [h('button', { class: 'btn', onclick: () => m.close() }, 'Cancel'), h('button', { class: 'btn primary', onclick: act(async () => { const r = await api('POST', B('/suppressions/import'), { text }); m.close(); toast(`${num(r.added)} addresses blocked.`); rerender(); }) }, 'Block these')],
    });
  };
  const changePassword = () => {
    const p = { current: '', next: '' };
    const m = modal({
      title: 'Change your password',
      body: h('div', { class: 'stack' }, field('Current password', input('', (x) => { p.current = x; }, { type: 'password', autocomplete: 'current-password' })), field('New password', input('', (x) => { p.next = x; }, { type: 'password', autocomplete: 'new-password' }), 'At least 10 characters.')),
      actions: [h('button', { class: 'btn', onclick: () => m.close() }, 'Cancel'), h('button', { class: 'btn primary', onclick: act(async () => { await api('POST', '/api/admin/password', p); m.close(); toast('Password changed.'); }) }, 'Change password')],
    });
  };
  const removeBrand = () => {
    let typed = '';
    const m = modal({
      title: `Delete ${b.name}?`,
      body: h('div', { class: 'stack' }, h('div', { class: 'note bad' }, 'This deletes the brand with all its people, lists, emails, automations and history. It cannot be undone.'), field(`Type "${b.name}" to confirm`, input('', (x) => { typed = x; }))),
      actions: [h('button', { class: 'btn', onclick: () => m.close() }, 'Cancel'), h('button', { class: 'btn danger', onclick: act(async () => { await api('DELETE', B(''), { confirm: typed }); m.close(); setDirty(null); state.brand = null; await loadBrands(); go('/brands'); }) }, 'Delete brand')],
    });
  };

  // saved signatures
  const sigBox = h('div', {});
  const editSig = (s = null) => {
    let name = s?.name || ''; let html = s?.html || ''; let makeDefault = !!s?.is_default;
    const ed = richEditor(html, { label: 'Signature', minHeight: 140, onChange: (x) => { html = x; } });
    const m = modal({
      title: s ? 'Edit signature' : 'New signature', size: 'wide',
      body: h('div', { class: 'stack' }, field('Name (only you see this)', input(name, (x) => { name = x; }, { placeholder: 'e.g. Mack, founder' })),
        h('div', { class: 'f' }, h('span', { id: 'sig-label' }, 'Signature'), ed.el, h('span', { class: 'hint' }, 'Format it like any text, or use </> to type or paste HTML. Personal details such as {{ brand.website }} work here too.')),
        s?.is_default ? h('small', {}, 'This is the default signature.') : check('Make this the default signature', makeDefault, (x) => { makeDefault = x; })),
      actions: [h('button', { class: 'btn', onclick: () => m.close() }, 'Cancel'), h('button', { class: 'btn primary', onclick: act(async () => {
        const payload = { name, html: ed.getHtml(), ...(makeDefault ? { is_default: true } : {}) };
        if (s) await api('PATCH', B('/signatures/' + s.id), payload); else await api('POST', B('/signatures'), payload);
        m.close(); toast('Signature saved.'); drawSigs();
      }) }, 'Save signature')],
    });
  };
  async function drawSigs() {
    forgetSignatures();
    const sigs = await loadSignatures();
    fill(sigBox, sigs.length
      ? h('ul', { class: 'plain sig-list' }, sigs.map((s) => h('li', {},
        h('span', { class: 'grow' }, h('b', {}, s.name), s.is_default ? [' ', pill('live', 'Default')] : null),
        s.is_default ? null : h('button', { class: 'btn small', onclick: act(async () => { await api('PATCH', B('/signatures/' + s.id), { is_default: true }); drawSigs(); }) }, 'Make default'),
        h('button', { class: 'btn small', onclick: () => editSig(s) }, 'Edit'),
        h('button', { class: 'btn small danger', onclick: act(async () => { if (await confirmBox(`Delete "${s.name}"?`, 'Emails with a signature block that uses it switch to the default signature. Copies already pasted into text stay as they are.', { label: 'Delete', danger: true })) { await api('DELETE', B('/signatures/' + s.id)); drawSigs(); } }) }, 'Delete'))))
      : h('p', { class: 'muted', style: { margin: 0 } }, 'No signatures yet.'));
  }
  drawSigs();

  return h('div', { class: 'stack' },
    h('div', { class: 'pagehead' }, h('div', { class: 'grow' }, h('h1', {}, 'Settings'), h('p', {}, `Everything here applies to ${b.name} only.`))),
    h('div', { class: 'grid cols-2' },
      h('div', { class: 'card stack' }, h('h2', {}, 'Who the email is from'),
        field('Brand name', input(v.name, (x) => { v.name = x; })),
        h('div', { class: 'grid cols-2' }, field('From name', input(v.from_name, (x) => { v.from_name = x; }), 'What people see in their inbox.'), field('From address', input(v.from_email, (x) => { v.from_email = x; }, { type: 'email' }))),
        field('Replies go to (optional)', input(v.reply_to, (x) => { v.reply_to = x; }, { type: 'email', placeholder: 'Same as the From address' })),
        field('Postal address', input(v.postal_address, (x) => { v.postal_address = x; }), 'Printed at the bottom of marketing email. US law (CAN-SPAM) requires a real mailing address.'),
        field('Website', input(v.website, (x) => { v.website = x; }, { placeholder: 'https://' })),
        field('Logo image link (optional)', input(v.logo_url, (x) => { v.logo_url = x; }, { placeholder: 'https://…/logo.png' }), 'Shown at the top of every designed email.'),
        h('div', { class: 'row' }, h('div', { class: 'grow' }), h('button', { class: 'btn primary', onclick: saveBrand }, 'Save'))),
      h('div', { class: 'card stack' }, h('h2', {}, 'How the email looks'),
        h('div', { class: 'grid cols-3' }, color('primary', 'Buttons'), color('link', 'Links'), color('button_text', 'Button text'), color('text', 'Text'), color('bg', 'Page background'), color('card', 'Email background'), color('muted', 'Footer text')),
        h('div', { class: 'grid cols-3' }, field('Default font', select(FONTS.some(([f]) => f === v.theme.font) ? FONTS : [[v.theme.font, 'Current'], ...FONTS], v.theme.font, (x) => { v.theme.font = x; v.theme.heading_font = x; }), 'Fonts every inbox already has.'),
          field('Default size', select((BODY_SIZES.includes(Number(v.theme.font_size)) ? BODY_SIZES : [...BODY_SIZES, Number(v.theme.font_size)].sort((a, z) => a - z)).map((s) => [s, s + ' pt']), v.theme.font_size || 12, (x) => { v.theme.font_size = Number(x); }), '12 pt suits most email.'),
          field('Rounded corners', input(v.theme.radius, (x) => { v.theme.radius = Number(x) || 0; }, { type: 'number', min: 0, max: 32 }), '0 is square.')),
        frame, h('small', {}, 'Save to refresh the sample.'),
        h('div', { class: 'row' }, h('div', { class: 'grow' }), h('button', { class: 'btn primary', onclick: saveBrand }, 'Save')))),
    h('div', { class: 'card stack', id: 'signatures' }, h('div', { class: 'row' }, h('h2', { class: 'grow' }, 'Signatures'), h('button', { class: 'btn', onclick: () => editSig() }, icon('plus'), 'New signature')),
      h('p', { class: 'muted', style: { margin: 0 } }, 'Save your sign-offs once. Add a Signature block to any email, or use the Signature button in a text box to paste a copy. The default is used wherever you do not pick one.'),
      sigBox),
    liveCard,
    h('div', { class: 'grid cols-2' },
      h('div', { class: 'card stack' }, h('h2', {}, 'Sending service'), h('p', { class: 'muted', style: { margin: 0 } }, 'Own Your Email decides what to send and when. A sending service does the actual delivery to inboxes.'), provBox),
      h('div', { class: 'card stack' }, h('h2', {}, 'Is your domain set up to send?'),
        h('p', { class: 'muted', style: { margin: 0 } }, 'Three records decide whether inboxes trust mail from your address.'),
        h('div', { class: 'row' }, h('div', { class: 'grow' }, input('', (x) => { selector = x.trim(); }, { placeholder: 'DKIM selector (optional)', 'aria-label': 'DKIM selector', style: 'margin:0' })), h('button', { class: 'btn', onclick: runDns }, 'Check my domain')),
        dnsBox)),
    h('div', { class: 'card stack' }, h('div', { class: 'row' }, h('h2', { class: 'grow' }, 'Connect your website'), state.role === 'owner' ? h('button', { class: 'btn', onclick: newKey }, icon('plus'), 'New key') : null),
      h('p', { class: 'muted', style: { margin: 0 } }, 'Your site or scripts tell Own Your Email when someone signs up, buys or cancels. Each key works for this brand only.'),
      keys.keys.length ? h('table', {}, h('tbody', {}, keys.keys.map((k) => h('tr', {}, h('td', {}, h('b', {}, k.name)), h('td', { class: 'mono' }, k.prefix + '…'), h('td', {}, k.last_used_at ? `last used ${when(k.last_used_at)}` : 'never used'),
        h('td', { style: { textAlign: 'right' } }, state.role !== 'owner' ? null : h('button', { class: 'btn small danger', onclick: act(async () => { if (await confirmBox('Remove this key?', 'Anything still using it stops working straight away.', { label: 'Remove key', danger: true })) { await api('DELETE', B('/keys/' + k.id)); rerender(); } }) }, 'Remove')))))) : null,
      h('details', {}, h('summary', { style: { cursor: 'pointer', fontWeight: 600, fontSize: '14px' } }, 'Show example code'), h('pre', { class: 'snip' }, snippet))),
    h('div', { class: 'grid cols-2' },
      h('div', { class: 'card stack' }, h('div', { class: 'row' }, h('h2', { class: 'grow' }, 'Never email these'), h('button', { class: 'btn small', onclick: supImport }, 'Add addresses')),
        h('p', { class: 'muted', style: { margin: 0 } }, `${num(sup.total)} blocked address${sup.total === 1 ? '' : 'es'}. Hard bounces and spam reports land here on their own.`),
        sup.rows.length ? h('ul', { class: 'plain', style: { fontSize: '14px', maxHeight: '180px', overflowY: 'auto' } }, sup.rows.slice(0, 50).map((s) => h('li', { class: 'row', style: { padding: '3px 0' } }, h('span', { class: 'grow' }, s.email), h('small', {}, `${s.reason} · ${day(s.ts)}`)))) : null),
      h('div', { class: 'card stack' }, h('h2', {}, 'Account and danger zone'),
        h('div', { class: 'row' }, h('span', { class: 'grow' }, `Signed in as ${state.email}`), h('button', { class: 'btn small', onclick: changePassword }, 'Change password')),
        h('div', { class: 'row' }, h('span', { class: 'grow' }, 'Copy this brand\'s setup to another install (no people, no keys)'), h('a', { class: 'btn small', href: B('/export') }, 'Download')),
        state.role !== 'owner' ? null : h('div', { class: 'row' }, h('span', { class: 'grow' }, 'Delete this brand and all of its data'), h('button', { class: 'btn small danger', onclick: removeBrand }, 'Delete brand…')))));
}
