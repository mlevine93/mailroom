import { h, api, state, toast, act, modal, confirmBox, field, input, pill, pagehead, empty, day, ago, copy, icon } from '../ui.js';
import { rerender } from '../app.js';

// Pick "every business" or a list of them. Returns the element and a getter.
function accessPicker(start) {
  const v = { all_brands: !!start.all_brands, brands: [...(start.brands || [])] };
  const boxes = h('div', { class: 'stack', style: { gap: '6px', paddingLeft: '26px' } }, state.brands.map((b) =>
    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: v.brands.includes(b.id), disabled: v.all_brands, onchange: (e) => { v.brands = e.target.checked ? [...v.brands, b.id] : v.brands.filter((x) => x !== b.id); } }), b.name)));
  const setAll = (all) => { v.all_brands = all; boxes.querySelectorAll('input').forEach((i) => { i.disabled = all; }); };
  const name = 'acc-' + Math.random().toString(36).slice(2);
  const el = h('div', { class: 'stack', style: { gap: '8px' } },
    h('label', { class: 'check' }, h('input', { type: 'radio', name, checked: v.all_brands, onchange: () => setAll(true) }), h('span', {}, 'Every business, including ones added later')),
    h('label', { class: 'check' }, h('input', { type: 'radio', name, checked: !v.all_brands, onchange: () => setAll(false) }), h('span', {}, 'Only these:')),
    boxes);
  return { el, get: () => ({ all_brands: v.all_brands, brands: v.all_brands ? [] : v.brands }) };
}

function showLink(title, text, url) {
  modal({
    title,
    body: h('div', { class: 'stack' }, h('p', {}, text), h('pre', { class: 'snip' }, url),
      h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: () => copy(url) }, icon('copy'), 'Copy link'))),
    onClose: rerender,
  });
}

const accessText = (u) => (u.role === 'owner' || u.all_brands ? 'Every business'
  : u.brands.length ? u.brands.map((id) => state.brands.find((b) => b.id === id)?.name).filter(Boolean).join(', ') : 'No businesses yet');

export async function loginsPage() {
  if (state.role !== 'owner') return h('div', { class: 'card' }, empty('Only the owner manages logins', 'Ask the owner if you need access to another business.'));
  const d = await api('GET', '/api/admin/users');

  const invite = () => {
    let name = '';
    const picker = accessPicker({ all_brands: false, brands: [] });
    const m = modal({
      title: 'Invite someone',
      body: h('div', { class: 'stack' },
        field('Their name', input('', (x) => { name = x; }, { placeholder: 'e.g. Sam' })),
        h('div', {}, h('h3', { style: { marginBottom: '8px' } }, 'What they can see'), picker.el),
        h('div', { class: 'note' }, 'They can do everything inside the businesses they see. Only you can delete a business or manage logins.')),
      actions: [h('button', { class: 'btn', onclick: () => m.close() }, 'Cancel'),
        h('button', { class: 'btn primary', onclick: act(async () => {
          const access = picker.get();
          if (!access.all_brands && !access.brands.length) throw new Error('Pick at least one business, or choose every business.');
          const r = await api('POST', '/api/admin/invites', { name, ...access });
          m.close();
          showLink('Invite link ready', 'Send this link to them yourself, by text or email. It works once and runs out in 7 days. They pick their own email and password.', r.link);
        }) }, 'Make invite link')],
    });
  };

  const editAccess = (u) => {
    const picker = accessPicker(u);
    const m = modal({
      title: `What ${u.name || u.email} can see`,
      body: picker.el,
      actions: [h('button', { class: 'btn', onclick: () => m.close() }, 'Cancel'),
        h('button', { class: 'btn primary', onclick: act(async () => { await api('PATCH', `/api/admin/users/${u.id}`, picker.get()); m.close(); toast('Saved.'); rerender(); }) }, 'Save')],
    });
  };

  const rows = d.users.map((u) => h('tr', {},
    h('td', {}, h('b', {}, u.name || u.email), u.name ? h('small', { style: { display: 'block' } }, u.email) : null),
    h('td', {}, pill(u.role === 'owner' ? 'live' : 'draft', u.role === 'owner' ? 'Owner' : 'Member'), u.id === d.me ? h('small', {}, ' (you)') : null),
    h('td', {}, accessText(u)),
    h('td', {}, day(u.created_at)),
    h('td', { style: { textAlign: 'right', whiteSpace: 'nowrap' } }, u.role === 'owner' ? null : [
      h('button', { class: 'btn small', onclick: () => editAccess(u) }, 'Access'), ' ',
      h('button', { class: 'btn small', onclick: act(async () => {
        if (!(await confirmBox('Make a new-password link?', `For when ${u.name || u.email} forgets their password. The link works once, runs out in 24 hours, and signs them out everywhere when used.`, { label: 'Make link' }))) return;
        const r = await api('POST', `/api/admin/users/${u.id}/reset`, {});
        showLink('New-password link', 'Send this to them yourself. It works once and runs out in 24 hours.', r.link);
      }) }, 'Password link'), ' ',
      h('button', { class: 'btn small danger', onclick: act(async () => {
        if (!(await confirmBox(`Remove ${u.name || u.email}?`, 'They are signed out straight away and can no longer sign in. Nothing they made is deleted.', { label: 'Remove login', danger: true }))) return;
        await api('DELETE', `/api/admin/users/${u.id}`); toast('Removed.'); rerender();
      }) }, 'Remove')])));

  return h('div', { class: 'stack' },
    pagehead('Logins', 'Who can sign in, and which businesses each person sees.', h('button', { class: 'btn primary', onclick: invite }, icon('plus'), 'Invite someone')),
    h('div', { class: 'card flush' }, h('table', {}, h('thead', {}, h('tr', {}, ['Person', 'Role', 'Sees', 'Since', ''].map((x) => h('th', {}, x)))), h('tbody', {}, rows))),
    d.invites.length ? h('div', { class: 'card stack' }, h('h2', {}, 'Links not used yet'),
      h('ul', { class: 'plain' }, d.invites.map((i) => h('li', { class: 'row', style: { padding: '6px 0' } },
        h('span', { class: 'grow' }, i.kind === 'reset' ? `New-password link for ${i.name || 'a member'}` : `Invite for ${i.name || 'someone'}`, h('small', {}, ` · runs out ${ago(i.expires_at)}`)),
        h('button', { class: 'btn small', onclick: act(async () => { await api('DELETE', `/api/admin/invites/${i.id}`); rerender(); }) }, 'Cancel link')))),
      h('small', {}, 'For safety a link is only shown once. If one was lost, cancel it and make a new one.')) : null);
}

// The page someone lands on from an invite or new-password link. Works whether or not they are signed in.
export async function joinScreen(root, token, done) {
  root.className = 'auth';
  let info;
  try { info = await api('GET', `/api/invite/${encodeURIComponent(token)}`); }
  catch (e) {
    root.replaceChildren(h('div', { class: 'card stack' }, h('h1', {}, 'This link no longer works'), h('p', { class: 'muted' }, e.message), h('button', { class: 'btn', onclick: () => { location.hash = '#/'; location.reload(); } }, 'Go to sign in')));
    return;
  }
  const reset = info.kind === 'reset';
  const v = { name: info.name || '', email: '', password: '' };
  const submit = act(async (e) => {
    e.preventDefault();
    const r = await api('POST', `/api/invite/${encodeURIComponent(token)}`, v);
    state.csrf = r.csrf;
    history.replaceState(null, '', '#/');
    await done();
  });
  root.replaceChildren(h('form', { class: 'card stack', onsubmit: submit },
    h('div', {}, h('h1', {}, reset ? 'Choose a new password' : `Welcome${info.name ? ', ' + info.name : ''}`),
      h('p', { class: 'muted' }, reset ? `For ${info.email}. You'll be signed out everywhere else.` : 'Set up your login for Mailroom.')),
    reset ? null : field('Your name', input(v.name, (x) => { v.name = x; }, { autocomplete: 'name' })),
    reset ? null : field('Email', input('', (x) => { v.email = x; }, { type: 'email', autocomplete: 'username', required: true })),
    field('Password', input('', (x) => { v.password = x; }, { type: 'password', autocomplete: 'new-password', required: true, minlength: 10 }), 'At least 10 characters.'),
    h('button', { class: 'btn primary', type: 'submit' }, reset ? 'Save new password' : 'Create my login')));
  root.querySelector('input')?.focus();
}
