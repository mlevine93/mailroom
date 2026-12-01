import { h, api, B, state, toast, act, modal, menu, confirmBox, field, input, select, check, pill, empty, pagehead, num, pct, when, ago, link, go, icon, setDirty } from '../ui.js';
import { emailEditor, rulesBuilder } from '../components.js';
import { rerender } from '../app.js';

const uid = () => 's_' + Math.random().toString(36).slice(2, 10);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---------- saved emails ----------
export async function emailsPage() {
  const { templates } = await api('GET', B('/templates'));
  const create = act(async () => { const r = await api('POST', B('/templates'), { name: 'Untitled email', blocks: [{ type: 'text', text: 'Hi {{ first_name|default:"there" }},\n\n' }] }); go(`/b/${state.brand.id}/emails/${r.id}`); });
  return h('div', { class: 'stack' },
    pagehead('Saved emails', 'Reusable emails. Start a campaign from one, or keep your standard layouts here.', h('button', { class: 'btn primary', onclick: create }, icon('plus'), 'New email')),
    templates.length ? h('div', { class: 'card flush' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Name'), h('th', {}, 'Subject'), h('th', {}, 'Edited'))),
      h('tbody', {}, templates.map((t) => h('tr', { class: 'click', tabindex: '0', onclick: () => go(`/b/${state.brand.id}/emails/${t.id}`), onkeydown: (e) => { if (e.key === 'Enter') go(`/b/${state.brand.id}/emails/${t.id}`); } },
        h('td', {}, h('b', {}, t.name)), h('td', {}, t.subject || h('span', { class: 'muted' }, 'No subject yet')), h('td', {}, ago(t.updated_at)))))))
      : h('div', { class: 'card' }, empty('No saved emails', 'Build an email once and reuse it.', h('button', { class: 'btn primary', onclick: create }, 'New email'))));
}

export async function emailPage(id) {
  const { templates } = await api('GET', B('/templates'));
  const t = templates.find((x) => String(x.id) === String(id));
  if (!t) throw new Error('That email no longer exists.');
  let name = t.name;
  let saved = { name, ...pickContent(t) };
  const ed = emailEditor(t, {});
  const now = () => ({ name, ...pickContent(ed.get()) });
  setDirty(() => !same(saved, now()));
  const save = act(async () => { await api('PATCH', B('/templates/' + id), now()); saved = now(); toast('Saved.'); });
  return h('div', { class: 'stack' },
    h('div', {}, h('a', { class: 'crumb', href: link('emails') }, '← Saved emails'),
      h('div', { class: 'pagehead' }, h('div', { class: 'grow' }, input(name, (x) => { name = x; }, { 'aria-label': 'Email name', style: 'font-size:20px;font-weight:650;margin:0' })),
        h('div', { class: 'row' },
          h('button', { class: 'btn danger', onclick: act(async () => { if (await confirmBox('Delete this email?', 'Campaigns already made from it are not affected.', { label: 'Delete', danger: true })) { await api('DELETE', B('/templates/' + id)); setDirty(null); go(`/b/${state.brand.id}/emails`); } }) }, 'Delete'),
          h('button', { class: 'btn', onclick: act(async () => { await api('PATCH', B('/templates/' + id), now()); saved = now(); const r = await api('POST', B('/campaigns'), { name, template_id: Number(id) }); go(`/b/${state.brand.id}/campaigns/${r.id}`); }) }, 'Use in a campaign'),
          h('button', { class: 'btn primary', onclick: save }, 'Save')))),
    ed.el);
}
const pickContent = (c) => ({ subject: c.subject || '', preheader: c.preheader || '', mode: c.mode || 'blocks', blocks: c.blocks || [], html: c.html || '' });

// ---------- campaigns ----------
export async function campaignsPage() {
  const [{ campaigns }, { templates }] = await Promise.all([api('GET', B('/campaigns')), api('GET', B('/templates'))]);
  const create = (templateId) => act(async () => { const r = await api('POST', B('/campaigns'), templateId ? { name: 'New campaign', template_id: templateId } : { name: 'New campaign', blocks: [{ type: 'text', text: 'Hi {{ first_name|default:"there" }},\n\n' }] }); go(`/b/${state.brand.id}/campaigns/${r.id}`); })();
  const newBtn = h('button', { class: 'btn primary', onclick: (e) => (templates.length ? menu(e.currentTarget, [{ label: 'Blank email', onclick: () => create(0) }, '-', { label: 'Start from a saved email' }, ...templates.slice(0, 15).map((t) => ({ label: t.name, onclick: () => create(t.id) }))]) : create(0)) }, icon('plus'), 'New campaign');
  return h('div', { class: 'stack' },
    pagehead('Campaigns', 'One-off emails to a list or segment, such as a newsletter. Nothing sends until you approve it.', newBtn),
    campaigns.length ? h('div', { class: 'card flush' }, h('table', {},
      h('thead', {}, h('tr', {}, h('th', {}, 'Campaign'), h('th', {}, 'Status'), h('th', { class: 'num' }, 'Recipients'), h('th', { class: 'num' }, 'Opened'), h('th', { class: 'num' }, 'Clicked'), h('th', {}, 'When'))),
      h('tbody', {}, campaigns.map((c) => {
        const s = c.stats; const out = (s.sent || 0) + (s.dry || 0);
        return h('tr', { class: 'click', tabindex: '0', onclick: () => go(`/b/${state.brand.id}/campaigns/${c.id}`), onkeydown: (e) => { if (e.key === 'Enter') go(`/b/${state.brand.id}/campaigns/${c.id}`); } },
          h('td', {}, h('b', {}, c.name), h('small', { style: { display: 'block' } }, c.subject || 'No subject yet')), h('td', {}, pill(c.status, c.status === 'sent' && !s.sent && s.dry ? 'Test run done' : null)),
          h('td', { class: 'num' }, s.total ? num(out) : '–'), h('td', { class: 'num' }, s.sent ? pct(s.opened, s.sent) : '–'), h('td', { class: 'num' }, s.sent ? pct(s.clicked, s.sent) : '–'),
          h('td', {}, c.status === 'scheduled' ? `sends ${ago(c.scheduled_at)}` : c.started_at ? ago(c.started_at) : `edited ${ago(c.updated_at)}`));
      })))) : h('div', { class: 'card' }, empty('No campaigns yet', 'Write an email, pick who gets it, review, approve.', null)));
}

export async function campaignPage(id) {
  const [d, { lists, segments }] = await Promise.all([api('GET', B('/campaigns/' + id)), api('GET', B('/lists'))]);
  const c = d.campaign;
  const back = h('a', { class: 'crumb', href: link('campaigns') }, '← Campaigns');
  const b = state.brand;

  if (c.status !== 'draft') {
    const s = d.stats; const out = (s.sent || 0) + (s.dry || 0);
    const frame = h('iframe', { sandbox: '', title: 'Email', style: { width: '100%', height: '560px', border: '0', display: 'block' } });
    api('POST', B('/render'), { content: c }).then((r) => { frame.srcdoc = r.html; }).catch(() => {});
    if (['scheduled', 'sending'].includes(c.status)) setTimeout(() => { if (location.hash.endsWith(`/campaigns/${id}`)) rerender(); }, 6000);
    return h('div', { class: 'stack' }, h('div', {}, back, pagehead(c.name, c.subject, pill(c.status),
      ['scheduled', 'sending'].includes(c.status) ? h('button', { class: 'btn danger', onclick: act(async () => { if (await confirmBox(c.status === 'sending' ? 'Stop this campaign?' : 'Cancel the approval?', c.status === 'sending' ? `Emails that already went out stay sent. The ${num(s.queued)} still waiting are cancelled.` : 'It goes back to a draft you can edit.', { label: 'Yes, stop it', danger: true })) { await api('POST', B(`/campaigns/${id}/cancel`), {}); rerender(); } }) }, c.status === 'sending' ? 'Stop sending' : 'Cancel approval') : null,
      h('button', { class: 'btn', onclick: act(async () => { const r = await api('POST', B(`/campaigns/${id}/duplicate`), {}); go(`/b/${b.id}/campaigns/${r.id}`); }) }, 'Duplicate'))),
    c.status === 'scheduled' ? h('div', { class: 'note' }, `Approved. It starts ${when(c.scheduled_at)}.`) : null,
    !s.sent && s.dry ? h('div', { class: 'note warn' }, `This was a test-mode run. ${num(s.dry)} emails were written to the Outbox and nobody was emailed.`) : null,
    h('div', { class: 'grid cols-4' },
      h('div', { class: 'card stat' }, h('b', {}, num(out)), h('span', {}, s.sent ? 'Sent' : 'Written out')), h('div', { class: 'card stat' }, h('b', {}, pct(s.opened, s.sent)), h('span', {}, `Opened (${num(s.opened)})`)),
      h('div', { class: 'card stat' }, h('b', {}, pct(s.clicked, s.sent)), h('span', {}, `Clicked (${num(s.clicked)})`)),
      h('div', { class: 'card stat' }, h('b', {}, num((s.queued || 0))), h('span', {}, 'Still waiting'), (s.failed || s.skipped) ? h('small', {}, `${num(s.failed)} failed · ${num(s.skipped)} skipped`) : null)),
    h('div', { class: 'card flush' }, frame));
  }

  let name = c.name;
  const aud = structuredClone(c.audience);
  let saved = { name, audience: structuredClone(aud), ...pickContent(c) };
  const ed = emailEditor(c, {});
  const now = () => ({ name, audience: aud, ...pickContent(ed.get()) });
  setDirty(() => !same(saved, now()));
  const save = async () => { await api('PATCH', B('/campaigns/' + id), now()); saved = structuredClone(now()); };
  const countEl = h('div', { class: 'note' }, `${num(d.audience.eligible)} people would get this.`);
  let t;
  const recount = () => { clearTimeout(t); t = setTimeout(async () => { try { await save(); const r = await api('GET', B('/campaigns/' + id)); countEl.textContent = `${num(r.audience.eligible)} people would get this.` + (r.audience.left_out ? ` ${num(r.audience.left_out)} more are in this audience but are not subscribed, so they are left out.` : ''); } catch (e) { countEl.textContent = e.message; } }, 300); };
  const toggle = (key, idv) => (on) => { aud[key] = on ? [...new Set([...aud[key], idv])] : aud[key].filter((x) => x !== idv); recount(); };
  const group = (title, key, items) => (items.length ? h('div', { class: 'stack', style: { gap: '6px' } }, h('h3', {}, title), items.map((x) => check(x.name + (x.subscribed != null ? ` (${num(x.subscribed)} subscribed)` : ''), aud[key].includes(x.id), toggle(key, x.id)))) : null);

  const review = act(async () => {
    await save();
    const r = await api('GET', B('/campaigns/' + id));
    const n = r.audience.eligible;
    let mode = 'now'; let at = '';
    const m = modal({
      title: 'Review and approve',
      body: h('div', { class: 'stack' },
        h('dl', { class: 'kv' }, h('dt', {}, 'Subject'), h('dd', {}, r.campaign.subject || h('b', { style: { color: 'var(--bad)' } }, 'Missing')), h('dt', {}, 'From'), h('dd', {}, `${b.from_name} <${b.from_email || 'not set'}>`), h('dt', {}, 'Recipients'), h('dd', {}, `${num(n)} people`)),
        b.live ? h('div', { class: 'note good' }, h('b', {}, `This sends real email to ${num(n)} people.`), ' It cannot be unsent.')
          : h('div', { class: 'note warn' }, h('b', {}, 'Test mode: '), `nobody is emailed. ${num(n)} emails are written to the Outbox so you can read them.`),
        h('div', { class: 'stack', style: { gap: '8px' } },
          h('label', { class: 'check' }, h('input', { type: 'radio', name: 'w', checked: true, onchange: () => { mode = 'now'; } }), 'Start right away'),
          h('label', { class: 'check' }, h('input', { type: 'radio', name: 'w', onchange: () => { mode = 'later'; } }), h('span', {}, 'Start at ', h('input', { type: 'datetime-local', class: 'inline', 'aria-label': 'Send time', oninput: (e) => { at = e.target.value; } }), h('small', { style: { display: 'block' } }, 'In your own time zone.'))))),
      actions: [h('button', { class: 'btn', onclick: () => m.close() }, 'Keep editing'),
        h('button', { class: 'btn ' + (b.live ? 'go' : 'primary'), onclick: act(async () => {
          const ts = mode === 'later' ? new Date(at).getTime() : 'now';
          if (mode === 'later' && !Number.isFinite(ts)) throw new Error('Pick a date and time.');
          await api('POST', B(`/campaigns/${id}/approve`), { when: ts, expected: n });
          m.close(); setDirty(null); toast(b.live ? 'Approved. Sending starts shortly.' : 'Approved. Check the Outbox in a few seconds.'); rerender();
        }) }, b.live ? `Approve and send to ${num(n)}` : `Approve test run (${num(n)})`)],
    });
  });

  return h('div', { class: 'stack' },
    h('div', {}, back, h('div', { class: 'pagehead' }, h('div', { class: 'grow' }, input(name, (x) => { name = x; }, { 'aria-label': 'Campaign name', style: 'font-size:20px;font-weight:650;margin:0' })),
      h('div', { class: 'row' }, pill('draft'),
        h('button', { class: 'btn danger', onclick: act(async () => { if (await confirmBox('Delete this draft?', 'It cannot be brought back.', { label: 'Delete', danger: true })) { await api('DELETE', B('/campaigns/' + id)); setDirty(null); go(`/b/${b.id}/campaigns`); } }) }, 'Delete'),
        h('button', { class: 'btn', onclick: act(async () => { await save(); toast('Saved.'); }) }, 'Save draft'), h('button', { class: 'btn primary', onclick: review }, 'Review and approve…')))),
    h('div', { class: 'card stack' }, h('h2', {}, 'Who gets it'),
      check('Every subscriber of this brand', aud.all, (on) => { aud.all = on; recount(); }),
      h('div', { class: 'grid cols-2' }, group('People on these lists', 'lists', lists), group('People in these segments', 'segments', segments)),
      h('details', {}, h('summary', { style: { cursor: 'pointer', fontWeight: 600, fontSize: '14px' } }, 'Leave some people out'),
        h('div', { class: 'grid cols-2', style: { marginTop: '10px' } }, group('Not on these lists', 'exclude_lists', lists.map((l) => ({ id: l.id, name: l.name }))), group('Not in these segments', 'exclude_segments', segments))),
      countEl, h('small', {}, 'Only subscribed people are ever included. Someone on two lists gets one email.')),
    ed.el);
}

// ---------- automations ----------
export async function flowsPage() {
  const d = await api('GET', B('/flows'));
  const create = (key) => act(async () => { const r = await api('POST', B('/flows'), { recipe: key }); go(`/b/${state.brand.id}/flows/${r.id}`); })();
  const pick = () => {
    const m = modal({
      title: 'New automation', size: 'wide',
      body: h('div', { class: 'grid cols-2' }, d.recipes.map((r) => h('button', { class: 'card', style: { textAlign: 'left', cursor: 'pointer', font: 'inherit' }, onclick: () => { m.close(); create(r.key); } }, h('h2', {}, r.name), h('p', { class: 'muted', style: { margin: '6px 0 0' } }, r.about)))),
    });
  };
  return h('div', { class: 'stack' },
    pagehead('Automations', 'Emails that send themselves when something happens: someone signs up, an order ships, a birthday comes up.', h('button', { class: 'btn primary', onclick: pick }, icon('plus'), 'New automation')),
    d.flows.length ? h('div', { class: 'card flush' }, h('table', {},
      h('thead', {}, h('tr', {}, h('th', {}, 'Automation'), h('th', {}, 'Status'), h('th', {}, 'Starts when'), h('th', { class: 'num' }, 'Emails'), h('th', { class: 'num' }, 'In progress'), h('th', { class: 'num' }, 'Finished'))),
      h('tbody', {}, d.flows.map((f) => h('tr', { class: 'click', tabindex: '0', onclick: () => go(`/b/${state.brand.id}/flows/${f.id}`), onkeydown: (e) => { if (e.key === 'Enter') go(`/b/${state.brand.id}/flows/${f.id}`); } },
        h('td', {}, h('b', {}, f.name), h('small', { style: { display: 'block' } }, f.kind === 'transactional' ? 'Order and account email' : 'Marketing email')), h('td', {}, pill(f.status)),
        h('td', {}, f.trigger.type === 'event' ? `"${f.trigger.event || '…'}" happens` : f.trigger.type === 'list_join' ? 'Someone joins a list' : h('span', { class: 'muted' }, 'Not set')),
        h('td', { class: 'num' }, f.emails), h('td', { class: 'num' }, num(f.stats.active)), h('td', { class: 'num' }, num(f.stats.done)))))))
      : h('div', { class: 'card' }, empty('No automations yet', 'Start with a welcome series, or build your own.', h('button', { class: 'btn primary', onclick: pick }, 'New automation'))));
}

export async function flowPage(id) {
  const [d, { lists }, ev] = await Promise.all([api('GET', B('/flows/' + id)), api('GET', B('/lists')), api('GET', B('/event-names'))]);
  const f = d.flow;
  const b = state.brand;
  const v = { name: f.name, kind: f.kind, trigger: structuredClone(f.trigger), reentry: f.reentry, exit_event: f.exit_event, steps: structuredClone(f.steps) };
  if (!v.trigger.type) v.trigger = { type: 'list_join', list_id: lists[0]?.id || 0 };
  if (v.trigger.type === 'event' && !v.trigger.filter) v.trigger.filter = { match: 'all', conditions: [] };
  let saved = structuredClone(v);
  setDirty(() => !same(saved, v));
  const eventNames = ev.names.map((n) => n.name).filter((n) => !['Received Email'].includes(n));
  const canvas = h('div', { class: 'flow' });
  const settings = h('div', { class: 'stack' });
  const problemsEl = h('div', {});
  const showProblems = (list) => problemsEl.replaceChildren(list.length ? h('div', { class: 'note warn' }, h('b', {}, 'Before this can be turned on: '), list.join(' ')) : '');
  showProblems(f.status === 'live' ? [] : d.problems);
  const save = async () => { const r = await api('PATCH', B('/flows/' + id), v); v.steps = r.flow.steps; saved = structuredClone(v); showProblems(r.problems); drawCanvas(); return r; };
  const eventFields = () => { const set = new Set(); (v.trigger.filter?.conditions || []).forEach((c) => { if (String(c.field).startsWith('event.')) set.add(c.field.slice(6)); }); return [...set]; };

  function editEmail(step) {
    const ed = emailEditor(step, { marketing: v.kind === 'marketing', eventFields });
    let nm = step.name || '';
    let fromName = step.from_name || '';
    const m = modal({
      title: 'Edit email', size: 'full',
      body: h('div', { class: 'stack' }, h('div', { class: 'grid cols-2' }, field('Name (only you see this)', input(nm, (x) => { nm = x; }, { placeholder: 'e.g. Day 3: what comes in the mail' })),
        field('From name for this email (optional)', input(fromName, (x) => { fromName = x; }, { placeholder: b.from_name || b.name }))), ed.el),
      actions: [h('button', { class: 'btn', onclick: () => m.close() }, 'Cancel'),
        h('button', { class: 'btn primary', onclick: act(async () => { Object.assign(step, pickContent(ed.get()), { name: nm, from_name: fromName.trim() }); await save(); m.close(); toast('Saved.'); }) }, 'Save email')],
    });
  }

  function adder(arr, index) {
    const add = (step) => { arr.splice(index, 0, step); drawCanvas(); };
    return h('button', { class: 'plus', 'aria-label': 'Add a step here', title: 'Add a step', onclick: (e) => menu(e.currentTarget, [
      { label: 'Send an email', icon: icon('mail'), onclick: () => { const s = { id: uid(), type: 'email', name: '', subject: '', preheader: '', mode: 'blocks', blocks: [{ type: 'text', text: 'Hi {{ first_name|default:"there" }},\n\n' }], html: '' }; add(s); editEmail(s); } },
      { label: 'Wait', icon: icon('down'), onclick: () => add({ id: uid(), type: 'delay', amount: 1, unit: 'days' }) },
      { label: 'Split into two paths', icon: icon('flow'), onclick: () => add({ id: uid(), type: 'split', rules: { match: 'all', conditions: [] }, yes: [], no: [] }) },
    ]) }, '+');
  }
  const wire = () => h('div', { class: 'wire' });
  function stepNode(arr, i) {
    const s = arr[i];
    const remove = h('button', { class: 'btn ghost small', 'aria-label': 'Remove step', onclick: act(async () => {
      if (s.type !== 'delay' && !(await confirmBox('Remove this step?', s.type === 'split' ? 'Both paths under it are removed too.' : 'Anyone waiting at this exact step right now leaves the automation. Everyone else carries on.', { label: 'Remove', danger: true }))) return;
      arr.splice(i, 1); drawCanvas();
    }) }, icon('x'));
    const up = h('button', { class: 'btn ghost small', 'aria-label': 'Move earlier', disabled: i === 0, onclick: () => { [arr[i - 1], arr[i]] = [arr[i], arr[i - 1]]; drawCanvas(); } }, icon('up'));
    const down = h('button', { class: 'btn ghost small', 'aria-label': 'Move later', disabled: i === arr.length - 1, onclick: () => { [arr[i + 1], arr[i]] = [arr[i], arr[i + 1]]; drawCanvas(); } }, icon('down'));
    if (s.type === 'delay') {
      return h('div', { class: 'node delay' }, h('header', {}, h('span', { class: 'kind' }, 'Wait'), h('div', { class: 'grow rowin' },
        input(s.amount, (x) => { s.amount = Math.max(0, Number(x) || 0); }, { type: 'number', min: 0, 'aria-label': 'How long' }),
        select([['minutes', 'minutes'], ['hours', 'hours'], ['days', 'days'], ['weeks', 'weeks']], s.unit, (x) => { s.unit = x; }, { 'aria-label': 'Unit' })), up, down, remove),
      d.stats.waiting[arr[i + 1]?.id] ? h('div', { class: 'meta' }, `${num(d.stats.waiting[arr[i + 1].id])} waiting here`) : null);
    }
    if (s.type === 'email') {
      const st = d.stats.steps[s.id];
      return h('div', { class: 'node' }, h('header', {}, h('span', { class: 'kind' }, 'Email'), h('b', {}, s.name || ''), up, down, remove),
        h('div', { class: 'subject' }, s.subject || h('span', { style: { color: 'var(--bad)' } }, 'No subject line yet')),
        h('div', { class: 'row', style: { marginTop: '8px' } }, h('button', { class: 'btn small', onclick: () => editEmail(s) }, 'Edit email'),
          st ? h('span', { class: 'meta', style: { margin: 0 } }, `${num(st.sent)} ${st.dry === st.sent && st.sent ? 'written (test mode)' : 'sent'}`, st.sent - st.dry > 0 ? ` · ${pct(st.opened, st.sent - st.dry)} opened · ${pct(st.clicked, st.sent - st.dry)} clicked` : '', st.skipped ? ` · ${num(st.skipped)} skipped` : '', st.failed ? ` · ${num(st.failed)} failed` : '') : null));
    }
    return h('div', { class: 'split' },
      h('div', { class: 'node' }, h('header', {}, h('span', { class: 'kind' }, 'Split'), h('b', {}, 'Is this true for the person?'), up, down, remove), h('div', { class: 'sp', style: { height: '8px' } }),
        rulesBuilder(s.rules, { lists, eventNames, allowEvent: v.trigger.type === 'event' })),
      wire(), h('div', { class: 'branches' }, h('div', { class: 'branch yes' }, h('span', { class: 'tag' }, 'Yes'), stepList(s.yes)), h('div', { class: 'branch no' }, h('span', { class: 'tag' }, 'No'), stepList(s.no))));
  }
  function stepList(arr) {
    const out = [adder(arr, 0)];
    arr.forEach((_, i) => out.push(wire(), stepNode(arr, i), wire(), adder(arr, i + 1)));
    return out;
  }
  function drawCanvas() {
    const t = v.trigger;
    const listName = lists.find((l) => l.id === Number(t.list_id))?.name;
    canvas.replaceChildren(
      h('div', { class: 'node trigger' }, h('small', {}, 'STARTS WHEN'), h('div', {}, t.type === 'event' ? `"${t.event || '…'}" happens` : `Someone joins ${listName ? `"${listName}"` : 'a list'}`)),
      wire(), ...stepList(v.steps), wire(), h('div', { class: 'endcap' }, 'End'));
  }
  function drawSettings() {
    const t = v.trigger;
    settings.replaceChildren(
      h('div', { class: 'card stack' }, h('h2', {}, 'Starts when'),
        select([['list_join', 'Someone joins a list'], ['event', 'Something happens (an event)']], t.type, (x) => { v.trigger = x === 'event' ? { type: 'event', event: '', filter: { match: 'all', conditions: [] } } : { type: 'list_join', list_id: lists[0]?.id || 0 }; drawSettings(); drawCanvas(); }, { 'aria-label': 'Trigger type' }),
        t.type === 'list_join' ? (lists.length ? field('Which list', select(lists.map((l) => [l.id, l.name]), t.list_id, (x) => { t.list_id = Number(x); drawCanvas(); })) : h('div', { class: 'note warn' }, 'Create a list first.'))
          : [field('Event name', h('input', { type: 'text', value: t.event || '', list: 'evnames', placeholder: 'e.g. Package Shipped', oninput: (e) => { t.event = e.target.value; drawCanvas(); } }), 'Exactly as your website or script sends it.'),
            h('datalist', { id: 'evnames' }, eventNames.map((n) => h('option', { value: n }))),
            h('details', { open: (t.filter?.conditions || []).length > 0 ? true : null }, h('summary', { style: { cursor: 'pointer', fontWeight: 600, fontSize: '14px' } }, 'Only when…'), h('div', { class: 'sp', style: { height: '8px' } }),
              rulesBuilder(t.filter, { lists, eventNames, allowEvent: true }))]),
      h('div', { class: 'card stack' }, h('h2', {}, 'Rules'),
        field('Kind of email', select([['marketing', 'Marketing'], ['transactional', 'Order and account']], v.kind, (x) => { v.kind = x; drawSettings(); }),
          v.kind === 'marketing' ? 'Only goes to subscribed people and carries an unsubscribe link.' : 'Goes to anyone it concerns, even without marketing consent. Use only for mail about something they bought or did, never for promotion.'),
        field('Can a person go through it again?', select([['once', 'No, once per person'], ['one_at_a_time', 'Yes, but only after they finish the last trip'], ['always', 'Yes, every single time (even overlapping)']], v.reentry, (x) => { v.reentry = x; }),
          'Overlapping suits one email per order or shipment. One at a time suits reminders.'),
        field('Stop early when the person does this', h('input', { type: 'text', value: v.exit_event || '', list: 'evnames2', placeholder: 'e.g. Placed Order (optional)', oninput: (e) => { v.exit_event = e.target.value; } })),
        h('datalist', { id: 'evnames2' }, eventNames.map((n) => h('option', { value: n })))),
      h('div', { class: 'card' }, h('h2', {}, 'So far'),
        h('dl', { class: 'kv', style: { gridTemplateColumns: '1fr auto' } }, h('dt', {}, 'Started'), h('dd', {}, num(d.stats.runs.total)), h('dt', {}, 'In progress'), h('dd', {}, num(d.stats.runs.active)), h('dt', {}, 'Finished'), h('dd', {}, num(d.stats.runs.done)), h('dt', {}, 'Left early'), h('dd', {}, num(d.stats.runs.exited))),
        h('a', { href: link('outbox'), style: { fontSize: '13px' } }, 'See the emails in the Outbox')));
  }
  drawSettings(); drawCanvas();

  const setStatus = (status) => act(async () => {
    const r = await save();
    if (status === 'live') {
      if (r.problems.length) throw new Error(r.problems[0]);
      const ok = await confirmBox('Turn this automation on?', h('div', { class: 'stack' },
        h('p', {}, b.live ? `${b.name} is live, so from now on this sends real email on its own, to everyone who triggers it.` : `${b.name} is in test mode. The automation runs for real people, but each email is written to the Outbox instead of being sent.`),
        h('p', { class: 'muted' }, 'People already on the list or who triggered the event earlier are not pulled in. It starts with the next one.')), { label: 'Turn on', go: true });
      if (!ok) return;
    }
    await api('POST', B(`/flows/${id}/status`), { status });
    toast(status === 'live' ? 'On.' : 'Paused. People part-way through wait where they are.'); rerender();
  });

  return h('div', { class: 'stack' },
    h('div', {}, h('a', { class: 'crumb', href: link('flows') }, '← Automations'),
      h('div', { class: 'pagehead' }, h('div', { class: 'grow' }, input(v.name, (x) => { v.name = x; }, { 'aria-label': 'Automation name', style: 'font-size:20px;font-weight:650;margin:0' })),
        h('div', { class: 'row' }, pill(f.status),
          h('button', { class: 'btn ghost', 'aria-label': 'More', onclick: (e) => menu(e.currentTarget, [
            { label: 'Duplicate', onclick: act(async () => { const r = await api('POST', B(`/flows/${id}/duplicate`), {}); go(`/b/${b.id}/flows/${r.id}`); }) },
            { label: 'Delete', onclick: act(async () => { if (await confirmBox('Delete this automation?', 'People part-way through stop getting its emails. Emails already sent stay in the Outbox.', { label: 'Delete', danger: true })) { await api('DELETE', B('/flows/' + id)); setDirty(null); go(`/b/${b.id}/flows`); } }) },
          ]) }, '⋯'),
          h('button', { class: 'btn', onclick: act(async () => { await save(); toast('Saved.'); }) }, 'Save'),
          f.status === 'live' ? h('button', { class: 'btn', onclick: setStatus('paused') }, 'Pause') : h('button', { class: 'btn go', onclick: setStatus('live') }, 'Turn on')))),
    problemsEl,
    h('div', { class: 'flowwrap' }, settings, canvas));
}
