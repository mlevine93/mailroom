// CSV in and out, plus the people importer.
import { upsertProfile, addToList, normEmail, validEmail, suppress } from './audience.js';

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const s = String(text || '').replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
      else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c !== '')) rows.push(row);
  return rows;
}

// Cells that start with = + - @ can run as formulas when the file is opened in a spreadsheet. Neutralise them.
const safeCell = (v) => {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const toCsv = (rows) => rows.map((r) => r.map(safeCell).join(',')).join('\r\n') + '\r\n';

const BLOCKED_WORDS = /^(suppressed|cleaned|bounced|hardbounce|spam|complained|complaint|markedasspam|reportedspam|invalid)$/;

const guess = (header) => {
  const h = header.trim().toLowerCase().replace(/[\s_-]+/g, ' ');
  if (/^(e ?mail|email address)$/.test(h)) return 'email';
  if (/^(first ?name|given name)$/.test(h)) return 'first_name';
  if (/^(last ?name|surname|family name)$/.test(h)) return 'last_name';
  if (/^(email marketing consent|consent|status|subscription status|email consent)$/.test(h)) return 'consent';
  return 'prop';
};

export function previewImport(csv) {
  const rows = parseCsv(csv);
  if (!rows.length) return { headers: [], mapping: [], sample: [], count: 0 };
  const headers = rows[0].map((h) => h.trim());
  return { headers, mapping: headers.map(guess), sample: rows.slice(1, 6), count: rows.length - 1 };
}

// options: { list_id, consent: bool (these people opted in), consent_source, mapping: ['email','first_name','prop','skip',...], trigger_flows }
// A consent column in the file wins per row: subscribed stays subscribed, unsubscribed stays unsubscribed.
export function importPeople(app, brandId, csv, options = {}) {
  const rows = parseCsv(csv);
  if (rows.length < 2) throw Object.assign(new Error('That file has no rows under the header line.'), { status: 400 });
  if (rows.length > 200001) throw Object.assign(new Error('Import up to 200,000 people at a time.'), { status: 400 });
  const headers = rows[0].map((h) => h.trim());
  const mapping = Array.isArray(options.mapping) && options.mapping.length === headers.length ? options.mapping : headers.map(guess);
  const emailCol = mapping.indexOf('email');
  if (emailCol < 0) throw Object.assign(new Error('Pick which column holds the email address.'), { status: 400 });
  const result = { created: 0, updated: 0, invalid: 0, duplicates: 0, added_to_list: 0, unsubscribed_kept: 0, blocked: 0, invalid_rows: [] };
  const seen = new Set();
  const source = String(options.consent_source || 'import').slice(0, 200);
  app.db.tx(() => {
    for (let r = 1; r < rows.length; r++) {
      const row = rows[r];
      const email = normEmail(row[emailCol]);
      if (!validEmail(email)) { result.invalid++; if (result.invalid_rows.length < 20) result.invalid_rows.push(r + 1); continue; }
      if (seen.has(email)) {
        // A repeated address is skipped, unless the repeat says it bounced or complained: that always wins.
        const ci = mapping.indexOf('consent');
        if (ci >= 0 && BLOCKED_WORDS.test(String(row[ci] ?? '').trim().toLowerCase().replace(/[\s_-]+/g, ''))) { suppress(app, brandId, email, 'imported'); result.blocked++; }
        result.duplicates++; continue;
      }
      seen.add(email);
      const data = { email, props: {} };
      let fileStatus = null;
      mapping.forEach((m, i) => {
        const v = (row[i] ?? '').trim();
        if (!v) return;
        if (m === 'first_name' || m === 'last_name') data[m] = v;
        else if (m === 'consent') {
          const c = v.toLowerCase().replace(/[\s_-]+/g, '');
          if (/^(subscribed|yes|true|1|optin|optedin)$/.test(c)) fileStatus = 'subscribed';
          else if (BLOCKED_WORDS.test(c)) fileStatus = 'blocked';
          else if (/^(unsubscribed|no|false|0|optout|optedout)$/.test(c)) fileStatus = 'unsubscribed';
          else fileStatus = 'none';
        } else if (m === 'prop') data.props[headers[i]] = v;
      });
      const status = fileStatus === 'unsubscribed' || fileStatus === 'blocked' ? 'unsubscribed' : fileStatus === 'subscribed' || (fileStatus === null && options.consent) ? 'subscribed' : 'none';
      if (status === 'unsubscribed') result.unsubscribed_kept++;
      const { profile, created } = upsertProfile(app, brandId, data, { status, source });
      created ? result.created++ : result.updated++;
      if (fileStatus === 'blocked') { suppress(app, brandId, email, 'imported'); result.blocked++; }
      if (options.list_id && addToList(app, brandId, Number(options.list_id), profile.id, { source, trigger: !!options.trigger_flows })) result.added_to_list++;
    }
  });
  return result;
}

// One address per line (or a CSV with an email column): addresses that must never be mailed.
export function importSuppressions(app, brandId, text) {
  let n = 0;
  app.db.tx(() => {
    for (const row of parseCsv(text)) {
      const email = row.map(normEmail).find(validEmail);
      if (email) { suppress(app, brandId, email, 'imported'); n++; }
    }
  });
  return n;
}
