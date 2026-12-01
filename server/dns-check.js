// Looks up the three records that decide whether mail from a brand's domain is trusted: SPF, DKIM, DMARC.
import dns from 'node:dns/promises';

const SELECTORS = ['resend', 'google', 'selector1', 'selector2', 's1', 's2', 'k1', 'k2', 'default', 'mail', 'dkim', 'fm1', 'pm'];

// The resolver can be swapped in tests.
export async function checkDomain(fromEmail, extraSelector = '', resolver = dns) {
  const txt = async (name) => {
    try { return (await resolver.resolveTxt(name)).map((parts) => parts.join('')); }
    catch (e) { return ['ENOTFOUND', 'ENODATA', 'NXDOMAIN'].includes(e.code) ? [] : null; }
  };
  const cname = async (name) => { try { return await resolver.resolveCname(name); } catch { return []; } };
  const domain = String(fromEmail || '').split('@')[1]?.toLowerCase();
  if (!domain || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain)) return { domain: '', checks: [], ready: false, note: 'Add a From address first.' };
  const checks = [];

  // SPF is checked on the bounce (return-path) domain, which services such as Resend put on a "send." subdomain.
  let spfAt = '', spfRec = '', spfUnknown = false;
  for (const name of [domain, `send.${domain}`]) {
    const recs = await txt(name);
    if (recs === null) { spfUnknown = true; continue; }
    const r = recs.find((x) => /^v=spf1/i.test(x));
    if (r) { spfAt = name; spfRec = r; break; }
  }
  checks.push({
    name: 'SPF', status: spfRec ? 'pass' : spfUnknown ? 'unknown' : 'fail', record: spfRec,
    help: spfRec ? `Found on ${spfAt}. Make sure it includes your sending service.` : `No SPF record on ${domain} or send.${domain}. Your sending service gives you the exact value to add.`,
  });

  const selectors = [...new Set([extraSelector, ...SELECTORS].filter((s) => /^[\w-]{1,40}$/.test(s || '')))];
  let dkim = null;
  for (const s of selectors) {
    const name = `${s}._domainkey.${domain}`;
    const recs = await txt(name);
    if (recs?.some((r) => /p=/.test(r)) || (await cname(name)).length) { dkim = s; break; }
  }
  checks.push({
    name: 'DKIM', status: dkim ? 'pass' : 'unknown', record: dkim ? `${dkim}._domainkey.${domain}` : '',
    help: dkim ? `Found a signing key (selector "${dkim}").` : 'No signing key found under the usual names. If your service uses its own selector, enter it above and check again.',
  });

  // A subdomain without its own DMARC record is covered by its parent domain's record.
  const labels = domain.split('.');
  // Stop at the first name that answers with a record, or that cannot be read: a parent only counts when the child has none.
  let dmarcAt = '', dmarcRec = '', dmarcProblem = '';
  for (let i = 0; i <= labels.length - 2; i++) {
    const name = labels.slice(i).join('.');
    const recs = await txt(`_dmarc.${name}`);
    if (recs === null) { dmarcProblem = 'unknown'; break; }
    const found = recs.filter((x) => /^v=DMARC1/i.test(x));
    if (found.length > 1) { dmarcAt = name; dmarcProblem = 'duplicate'; break; }
    if (found.length === 1) { dmarcAt = name; dmarcRec = found[0]; break; }
  }
  checks.push({
    name: 'DMARC', status: dmarcProblem === 'unknown' ? 'unknown' : dmarcRec ? 'pass' : 'fail', record: dmarcRec,
    help: dmarcProblem === 'unknown' ? 'The DMARC lookup did not answer. Try again in a minute.'
      : dmarcProblem === 'duplicate' ? `There are two DMARC records at _dmarc.${dmarcAt}. Mail services ignore both, so delete one.`
      : dmarcRec ? `Found${dmarcAt === domain ? '' : ` on ${dmarcAt}, which covers ${domain}`}.`
      : `No DMARC record. Gmail and Yahoo expect one. A safe start: TXT at _dmarc.${domain} (or on your main domain, which covers its subdomains) with "v=DMARC1; p=none;"`,
  });

  return { domain, checks, ready: checks.every((c) => c.status === 'pass') };
}
