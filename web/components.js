// Shared pieces: the email editor (with live preview) and the rule builder used by segments, triggers and splits.
import { h, api, B, state, toast, act, modal, menu, field, input, textarea, select, seg, icon } from './ui.js';

const BLOCKS = {
  heading: ['Heading', () => ({ type: 'heading', text: 'A clear headline', size: 'h2', align: 'left' })],
  text: ['Text', () => ({ type: 'text', text: 'Hi {{ first_name|default:"there" }},\n\nWrite your message here.', align: 'left' })],
  button: ['Button', () => ({ type: 'button', label: 'Take a look', url: '{{ brand.website }}', align: 'left' })],
  image: ['Image', () => ({ type: 'image', src: '', alt: '', href: '', width: 536 })],
  divider: ['Line', () => ({ type: 'divider' })],
  spacer: ['Space', () => ({ type: 'spacer', size: 24 })],
  html: ['Custom HTML', () => ({ type: 'html', html: '' })],
};
const ALIGN = [['left', 'Left'], ['center', 'Center'], ['right', 'Right']];

export function emailEditor(content, opts = {}) {
  const c = { subject: '', preheader: '', mode: 'blocks', blocks: [], html: '', ...structuredClone(content || {}) };
  if (!Array.isArray(c.blocks)) c.blocks = [];
  let lastField = null;
  let timer = null;
  let propNames = null;
  const remember = (el) => { el.addEventListener('focus', () => { lastField = el; }); return el; };
  const changed = () => { opts.onChange?.(c); clearTimeout(timer); timer = setTimeout(refresh, 350); };

  const frame = h('iframe', { sandbox: '', title: 'Email preview' });
  const subj = h('div', { class: 'subj' });
  const frameBox = h('div', { class: 'frame' }, subj, frame);
  async function refresh() {
    try {
      const r = await api('POST', B('/render'), { content: c, marketing: opts.marketing !== false, sample_event: opts.sampleEvent?.() || {} });
      frame.srcdoc = r.html;
      subj.replaceChildren(h('b', {}, r.subject || '(no subject line yet)'), h('span', {}, c.preheader || 'Preview text shows here in the inbox'));
    } catch (e) { subj.replaceChildren(h('span', {}, 'Preview unavailable: ' + e.message)); }
  }

  async function insertTag(anchor) {
    if (!propNames) propNames = (await api('GET', B('/prop-names')).catch(() => ({ names: [] }))).names;
    const put = (tag) => {
      const el = lastField && document.contains(lastField) ? lastField : null;
      if (!el) { navigator.clipboard?.writeText(tag); toast(`Copied ${tag}. Click into a field and paste.`); return; }
      const s = el.selectionStart ?? el.value.length;
      el.value = el.value.slice(0, s) + tag + el.value.slice(el.selectionEnd ?? s);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.focus(); el.selectionStart = el.selectionEnd = s + tag.length;
    };
    const item = (label, tag) => ({ label: `${label}`, onclick: () => put(tag) });
    menu(anchor, [
      { label: 'About the person' },
      item('First name (or "there")', '{{ first_name|default:"there" }}'), item('Last name', '{{ last_name }}'), item('Email address', '{{ email }}'),
      ...(propNames.length ? ['-', { label: 'Your custom details' }, ...propNames.slice(0, 30).map((n) => item(n, `{{ props.${n} }}`))] : []),
      ...(opts.eventFields?.().length ? ['-', { label: 'From the event that started this' }, ...opts.eventFields().map((n) => item(n, `{{ event.${n} }}`))] : []),
      '-', { label: 'About the brand' },
      item('Brand name', '{{ brand.name }}'), item('Website', '{{ brand.website }}'), item('Unsubscribe link', '{{ unsubscribe_url }}'),
    ]);
  }

  const list = h('div', { class: 'blocks' });
  const move = (i, d) => { const j = i + d; if (j < 0 || j >= c.blocks.length) return; [c.blocks[i], c.blocks[j]] = [c.blocks[j], c.blocks[i]]; draw(); changed(); list.children[j]?.querySelector('button')?.focus(); };
  const set = (b, k) => (v) => { b[k] = v; changed(); };
  function blockFields(b) {
    switch (b.type) {
      case 'heading': return [remember(input(b.text, set(b, 'text'), { 'aria-label': 'Heading text' })),
        h('div', { class: 'row' }, select([['h1', 'Large'], ['h2', 'Medium'], ['h3', 'Small']], b.size || 'h2', set(b, 'size'), { class: 'inline', 'aria-label': 'Size' }), select(ALIGN, b.align || 'left', set(b, 'align'), { class: 'inline', 'aria-label': 'Alignment' }))];
      case 'text': return [remember(textarea(b.text, set(b, 'text'), { rows: 6, 'aria-label': 'Text' })),
        h('small', {}, '**bold**, *italic*, [link text](https://…). Leave a blank line between paragraphs.')];
      case 'button': return [h('div', { class: 'grid cols-2' }, field('Button text', remember(input(b.label, set(b, 'label')))), field('Goes to', remember(input(b.url, set(b, 'url'), { placeholder: 'https://' })))),
        select(ALIGN, b.align || 'left', set(b, 'align'), { class: 'inline', 'aria-label': 'Alignment' })];
      case 'image': return [field('Image link', input(b.src, set(b, 'src'), { placeholder: 'https://…/photo.jpg' }), 'Must be an https:// link to an image that is already online.'),
        h('div', { class: 'grid cols-2' }, field('Describe the image', input(b.alt, set(b, 'alt')), 'Read aloud by screen readers and shown if the image is blocked.'), field('Clicking it goes to (optional)', input(b.href, set(b, 'href'))))];
      case 'spacer': return [field('Height in pixels', input(b.size, (v) => set(b, 'size')(Number(v) || 24), { type: 'number', min: 4, max: 120, class: 'inline', style: 'width:100px' }))];
      case 'html': return [remember(textarea(b.html, set(b, 'html'), { class: 'code', style: 'min-height:140px', spellcheck: 'false', 'aria-label': 'HTML' }))];
      default: return [];
    }
  }
  function draw() {
    list.replaceChildren(...c.blocks.map((b, i) => h('div', { class: 'block' },
      h('header', {}, h('b', {}, BLOCKS[b.type]?.[0] || b.type),
        h('button', { class: 'btn ghost small', 'aria-label': 'Move up', disabled: i === 0, onclick: () => move(i, -1) }, icon('up')),
        h('button', { class: 'btn ghost small', 'aria-label': 'Move down', disabled: i === c.blocks.length - 1, onclick: () => move(i, 1) }, icon('down')),
        h('button', { class: 'btn ghost small', 'aria-label': 'Remove', onclick: () => { c.blocks.splice(i, 1); draw(); changed(); } }, icon('x'))),
      blockFields(b))),
    h('div', { class: 'addrow' }, h('span', {}, 'Add'), Object.entries(BLOCKS).map(([k, [label, make]]) =>
      h('button', { class: 'btn small', onclick: () => { c.blocks.push(make()); draw(); changed(); list.children[c.blocks.length - 1]?.querySelector('input, textarea')?.focus(); } }, label))));
  }

  const htmlBox = remember(textarea(c.html, (v) => { c.html = v; changed(); }, { class: 'code', spellcheck: 'false', 'aria-label': 'Email HTML' }));
  const body = h('div', {});
  const drawBody = () => {
    body.replaceChildren(c.mode === 'html'
      ? h('div', { class: 'stack' }, h('div', { class: 'note' }, 'Paste a finished HTML email. Personal details like {{ first_name }} still work, and an unsubscribe footer is added if the HTML has none.'), htmlBox)
      : list);
    if (c.mode !== 'html') draw();
  };

  function sendTest() {
    let to = state.email;
    const m = modal({
      title: 'Send a test',
      body: h('div', { class: 'stack' }, field('Send to', input(to, (v) => { to = v; }, { type: 'email' })),
        h('div', { class: 'note' }, state.brand.provider === 'none'
          ? 'No sending service is connected yet, so the test is written to the Outbox for you to read instead of being emailed.'
          : `This sends one real email through ${state.brand.provider === 'smtp' ? 'your mail server' : 'Resend'}, with sample details filled in.`)),
      actions: [h('button', { class: 'btn', onclick: () => m.close() }, 'Cancel'),
        h('button', { class: 'btn primary', onclick: act(async () => {
          const r = await api('POST', B('/test-send'), { content: c, to, marketing: opts.marketing !== false, sample_event: opts.sampleEvent?.() || {} });
          m.close();
          if (r.message.status === 'sent') toast(`Test sent to ${to}.`);
          else if (r.message.status === 'dry') toast('Test written to the Outbox (nothing was emailed).');
          else toast(`The test did not send: ${r.message.reason}`, true);
        }) }, 'Send test')],
    });
  }

  const tagBtn = h('button', { class: 'btn small', onclick: (e) => insertTag(e.currentTarget) }, 'Insert a personal detail');
  const el = h('div', { class: 'editor' },
    h('div', { class: 'stack' },
      h('div', { class: 'card stack' },
        field('Subject line', remember(input(c.subject, (v) => { c.subject = v; changed(); }, { maxlength: 300 }))),
        field('Preview text', remember(input(c.preheader, (v) => { c.preheader = v; changed(); }, { maxlength: 300 })), 'The grey line shown after the subject in most inboxes.'),
        h('div', { class: 'row' }, seg([['blocks', 'Design'], ['html', 'Paste HTML']], c.mode, (v) => { c.mode = v; drawBody(); changed(); }), h('div', { class: 'grow' }), tagBtn)),
      body),
    h('div', { class: 'preview stack' },
      h('div', { class: 'row' }, seg([['100%', 'Desktop'], ['375px', 'Phone']], '100%', (w) => { frameBox.style.width = w; }), h('div', { class: 'grow' }),
        h('button', { class: 'btn small', onclick: sendTest }, icon('send'), 'Send a test')),
      frameBox));
  drawBody();
  refresh();
  return { el, get: () => structuredClone(c), refresh };
}

// ---- rule builder ----
const FIELDS = [['email', 'Email address'], ['first_name', 'First name'], ['last_name', 'Last name'], ['status', 'Email status'], ['created_at', 'Date added'], ['props', 'A custom detail…']];
const OPS = [['eq', 'is'], ['neq', 'is not'], ['contains', 'contains'], ['not_contains', 'does not contain'], ['starts', 'starts with'], ['ends', 'ends with'], ['set', 'is filled in'], ['unset', 'is empty'],
  ['gt', 'is more than'], ['lt', 'is less than'], ['gte', 'is at least'], ['lte', 'is at most'], ['in_last_days', 'is within the last … days'], ['not_in_last_days', 'is not within the last … days']];

export function rulesBuilder(rules, { lists = [], eventNames = [], allowEvent = false, onChange } = {}) {
  rules.match = rules.match === 'any' ? 'any' : 'all';
  rules.conditions = Array.isArray(rules.conditions) ? rules.conditions : [];
  const wrap = h('div', { class: 'rules' });
  const changed = () => onChange?.(rules);
  const dl = 'ev-' + Math.random().toString(36).slice(2);
  const fields = allowEvent ? [...FIELDS, ['event', 'A detail of the starting event…']] : FIELDS;

  function row(c, i) {
    const redraw = () => { draw(); changed(); };
    const typeSel = select([['prop', 'Detail about the person'], ['list', 'List'], ['event', 'Something they did']], c.type || 'prop', (v) => {
      rules.conditions[i] = v === 'list' ? { type: 'list', op: 'in', list_id: lists[0]?.id || 0 } : v === 'event' ? { type: 'event', name: '', op: 'at_least', count: 1, days: 0 } : { type: 'prop', field: 'email', op: 'contains', value: '' };
      redraw();
    }, { 'aria-label': 'Condition type' });
    let parts;
    if (c.type === 'list') {
      parts = [select([['in', 'is on'], ['not_in', 'is not on']], c.op, (v) => { c.op = v; changed(); }), select(lists.map((l) => [l.id, l.name]), c.list_id, (v) => { c.list_id = Number(v); changed(); }, { 'aria-label': 'List' })];
    } else if (c.type === 'event') {
      parts = [input(c.name, (v) => { c.name = v; changed(); }, { placeholder: 'Event name', list: dl, 'aria-label': 'Event name' }),
        select([['at_least', 'at least'], ['at_most', 'at most'], ['never', 'never']], c.op, (v) => { c.op = v; redraw(); }),
        c.op === 'never' ? null : [input(c.count, (v) => { c.count = Number(v) || 0; changed(); }, { type: 'number', min: 0, 'aria-label': 'Times' }), 'times'],
        'in the last', input(c.days, (v) => { c.days = Number(v) || 0; changed(); }, { type: 'number', min: 0, 'aria-label': 'Days' }), 'days (0 = ever)'];
    } else {
      const f = String(c.field || 'email');
      const kind = f.startsWith('props.') ? 'props' : f.startsWith('event.') ? 'event' : f;
      parts = [select(fields, kind, (v) => { c.field = v === 'props' ? 'props.' : v === 'event' ? 'event.' : v; redraw(); }, { 'aria-label': 'Detail' }),
        kind === 'props' || kind === 'event' ? input(f.slice(kind.length + 1), (v) => { c.field = `${kind}.${v.trim()}`; changed(); }, { placeholder: 'name of the detail', 'aria-label': 'Detail name' }) : null,
        select(OPS, c.op || 'eq', (v) => { c.op = v; redraw(); }, { 'aria-label': 'Comparison' }),
        ['set', 'unset'].includes(c.op) ? null
          : kind === 'status' && ['eq', 'neq'].includes(c.op) ? select([['subscribed', 'Subscribed'], ['none', 'No consent yet'], ['unsubscribed', 'Unsubscribed'], ['bounced', 'Bounced'], ['complained', 'Reported spam']], c.value || 'subscribed', (v) => { c.value = v; changed(); })
            : input(c.value, (v) => { c.value = v; changed(); }, { 'aria-label': 'Value', ...(/days/.test(c.op) ? { type: 'number', min: 0 } : {}) })];
      if (kind === 'status' && ['eq', 'neq'].includes(c.op) && !c.value) c.value = 'subscribed';
    }
    return h('div', { class: 'rule' }, typeSel, parts, h('div', { class: 'grow' }), h('button', { class: 'btn ghost small', 'aria-label': 'Remove condition', onclick: () => { rules.conditions.splice(i, 1); redraw(); } }, icon('x')));
  }
  function draw() {
    wrap.replaceChildren(
      rules.conditions.length > 1 ? h('div', { class: 'row' }, 'Match', select([['all', 'all of these'], ['any', 'any of these']], rules.match, (v) => { rules.match = v; changed(); }, { class: 'inline', 'aria-label': 'Match' })) : null,
      ...rules.conditions.map(row),
      h('div', {}, h('button', { class: 'btn small', onclick: () => { rules.conditions.push({ type: 'prop', field: 'email', op: 'contains', value: '' }); draw(); changed(); } }, icon('plus'), 'Add a condition')),
      h('datalist', { id: dl }, eventNames.map((n) => h('option', { value: n }))));
  }
  draw();
  return wrap;
}
