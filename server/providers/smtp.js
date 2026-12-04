// A small SMTP client so any mailbox host works without installing a mail library.
// Supports implicit TLS (465), STARTTLS (587) and AUTH PLAIN / LOGIN.
import net from 'node:net';
import tls from 'node:tls';
import os from 'node:os';
import crypto from 'node:crypto';
import dns from 'node:dns';

// Checked at connect time, on the address the name really resolves to, so a public-looking name cannot lead to a private machine.
const PRIVATE = new net.BlockList();
for (const [a, n] of [['127.0.0.0', 8], ['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['169.254.0.0', 16], ['0.0.0.0', 8], ['100.64.0.0', 10]]) PRIVATE.addSubnet(a, n, 'ipv4');
for (const [a, n] of [['::1', 128], ['::', 128], ['fc00::', 7], ['fe80::', 10]]) PRIVATE.addSubnet(a, n, 'ipv6');
// BlockList also applies the IPv4 rules to IPv4 addresses written inside an IPv6 one (::ffff:127.0.0.1, in any spelling).
const isPrivate = (ip) => { const v = net.isIP(ip); return v === 0 ? true : PRIVATE.check(ip, v === 6 ? 'ipv6' : 'ipv4'); };
const publicLookup = (allow) => (hostname, options, cb) => dns.lookup(hostname, { ...options, all: true }, (err, list) => {
  if (err) return cb(err);
  const bad = list.find((a) => isPrivate(a.address));
  if (bad && !allow) return cb(Object.assign(new Error('That mail server name leads to a private or local address, which is not allowed.'), { code: 'EPRIVATE' }));
  return options.all ? cb(null, list) : cb(null, list[0].address, list[0].family);
});

const clean = (s) => String(s ?? '').replace(/[\r\n]+/g, ' ').trim();
const encodeWord = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`);
const wrap76 = (b64) => b64.replace(/.{1,76}/g, '$&\r\n').trimEnd();
export const addressOf = (h) => (/<([^<>]+)>/.exec(h)?.[1] || h).trim();

function formatAddress(h) {
  const m = /^\s*(.*?)\s*<([^<>]+)>\s*$/.exec(h);
  if (!m || !m[1]) return addressOf(h);
  const name = m[1].replace(/^"|"$/g, '');
  return /^[\x20-\x7e]*$/.test(name) ? `"${name.replace(/["\\]/g, '')}" <${m[2]}>` : `${encodeWord(name)} <${m[2]}>`;
}

export function buildMime(mail) {
  const boundary = 'mr_' + crypto.randomBytes(12).toString('hex');
  const domain = addressOf(mail.from).split('@')[1] || 'localhost';
  const messageId = `<${crypto.randomBytes(12).toString('hex')}@${domain}>`;
  const headers = [
    `From: ${formatAddress(clean(mail.from))}`,
    `To: ${addressOf(clean(mail.to))}`,
    ...(mail.replyTo ? [`Reply-To: ${addressOf(clean(mail.replyTo))}`] : []),
    `Subject: ${encodeWord(clean(mail.subject))}`,
    `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: ${messageId}`,
    'MIME-Version: 1.0',
    ...Object.entries(mail.headers || {}).filter(([k]) => /^[\w-]+$/.test(k)).map(([k, v]) => `${k}: ${clean(v)}`),
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ];
  const part = (type, body) =>
    `--${boundary}\r\nContent-Type: ${type}; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${wrap76(Buffer.from(body || '', 'utf8').toString('base64'))}\r\n`;
  return { messageId, data: `${headers.join('\r\n')}\r\n\r\n${part('text/plain', mail.text)}${part('text/html', mail.html)}--${boundary}--\r\n` };
}

function replyReader(sock) {
  let buf = '';
  const queue = [];
  let pending = null;
  let failure = null;
  const pump = () => {
    for (;;) {
      const m = /^(?:\d{3}-[^\r\n]*\r?\n)*(\d{3})(?: [^\r\n]*)?\r?\n/.exec(buf);
      if (!m) return;
      buf = buf.slice(m[0].length);
      const reply = { code: Number(m[1]), text: m[0].trim() };
      if (pending) { const p = pending; pending = null; p.resolve(reply); } else queue.push(reply);
    }
  };
  const onData = (d) => { buf += d.toString('utf8'); pump(); };
  const onFail = (e) => {
    failure = e instanceof Error ? e : new Error('The mail server closed the connection.');
    if (pending) { const p = pending; pending = null; p.reject(failure); }
  };
  sock.on('data', onData); sock.on('error', onFail); sock.on('close', onFail);
  return {
    read: () => (queue.length ? Promise.resolve(queue.shift()) : failure ? Promise.reject(failure) : new Promise((resolve, reject) => { pending = { resolve, reject }; })),
    detach: () => { sock.off('data', onData); sock.off('error', onFail); sock.off('close', onFail); },
  };
}

const open = (cfg, host, port) => new Promise((resolve, reject) => {
  const done = () => { sock.off('error', reject); resolve(sock); };
  // allowPrivate is never read from saved settings (only host, port, secure, user and pass are stored); tests and ALLOW_PRIVATE_SMTP=1 set it.
  const allow = cfg.allowPrivate === true || process.env.ALLOW_PRIVATE_SMTP === '1';
  if (net.isIP(host) && isPrivate(host) && !allow) { reject(Object.assign(new Error('Private and local mail server addresses are not allowed.'), { permanent: true })); return; }
  const sock = cfg.secure === 'tls' ? tls.connect({ host, port, servername: host, lookup: publicLookup(allow) }, done) : net.connect({ host, port, lookup: publicLookup(allow) }, done);
  sock.once('error', reject);
  sock.setTimeout(30000, () => sock.destroy(new Error('The mail server took too long to answer.')));
});

// A refusal that means the mailbox does not exist, so the address should never be tried again (a hard bounce).
// The enhanced status code decides when there is one: 5.1.x is about the address, while 5.7.x (policy, spam) is not.
export function badMailbox(code, text = '') {
  const enh = /\b([245])\.(\d{1,3})\.(\d{1,3})\b/.exec(String(text));
  // 5.1.7 and 5.1.8 are about the sender's address, not the recipient's.
  if (enh) return enh[1] === '5' && enh[2] === '1' && !['7', '8'].includes(enh[3]);
  return code === 550 || code === 551 || code === 553;
}

export async function sendSmtp(cfg, mail) {
  const host = String(cfg.host || '').trim();
  const port = Number(cfg.port) || (cfg.secure === 'tls' ? 465 : 587);
  if (!host) throw Object.assign(new Error('SMTP host is missing.'), { permanent: true });
  let sock = await open(cfg, host, port);
  let reader = replyReader(sock);
  const expect = async (codes, what) => {
    const r = await reader.read();
    if (!codes.includes(r.code)) {
      const err = new Error(`Mail server refused ${what}: ${r.text.slice(0, 300)}`);
      err.permanent = r.code >= 500;
      err.smtpCode = r.code; err.smtpText = r.text;
      throw err;
    }
    return r;
  };
  const cmd = async (line, codes, what) => { sock.write(line + '\r\n'); return expect(codes, what); };
  const name = os.hostname().replace(/[^\w.-]/g, '') || 'localhost';
  try {
    await expect([220], 'the connection');
    let ehlo = await cmd(`EHLO ${name}`, [250], 'EHLO');
    if (cfg.secure === 'starttls' || (cfg.secure !== 'tls' && cfg.secure !== 'none' && /STARTTLS/i.test(ehlo.text))) {
      await cmd('STARTTLS', [220], 'STARTTLS');
      reader.detach();
      const plain = sock;
      sock = await new Promise((resolve, reject) => {
        const s = tls.connect({ socket: plain, servername: host }, () => { s.off('error', reject); resolve(s); });
        s.once('error', reject);
      });
      reader = replyReader(sock);
      ehlo = await cmd(`EHLO ${name}`, [250], 'EHLO');
    }
    if (cfg.user) {
      if (!sock.encrypted && !['localhost', '127.0.0.1', '::1'].includes(host)) {
        throw Object.assign(new Error('Refusing to send a password over an unencrypted connection.'), { permanent: true });
      }
      if (/AUTH[^\r\n]*\bPLAIN\b/i.test(ehlo.text) || !/AUTH[^\r\n]*\bLOGIN\b/i.test(ehlo.text)) {
        await cmd('AUTH PLAIN ' + Buffer.from(`\u0000${cfg.user}\u0000${cfg.pass || ''}`).toString('base64'), [235], 'the sign-in');
      } else {
        await cmd('AUTH LOGIN', [334], 'the sign-in');
        await cmd(Buffer.from(String(cfg.user)).toString('base64'), [334], 'the sign-in');
        await cmd(Buffer.from(String(cfg.pass || '')).toString('base64'), [235], 'the sign-in');
      }
    }
    const { messageId, data } = buildMime(mail);
    await cmd(`MAIL FROM:<${addressOf(clean(mail.from))}>`, [250], 'the sender');
    // A 550-553 to RCPT means the mailbox does not exist or will never take mail: the caller treats it like a bounce.
    await cmd(`RCPT TO:<${addressOf(clean(mail.to))}>`, [250, 251], 'the recipient').catch((e) => { if (badMailbox(e.smtpCode, e.smtpText)) e.badAddress = true; throw e; });
    await cmd('DATA', [354], 'the message');
    // Lines that start with a dot must be doubled; the base64 body never does, headers might.
    sock.write(data.replace(/\r\n\./g, '\r\n..') + '\r\n.\r\n');
    try {
      await expect([250], 'the message');
    } catch (e) {
      // The message has left our hands. Unless the server answered with a clear refusal,
      // we cannot know whether it was delivered, so it must not be retried automatically.
      if (!/^Mail server refused/.test(e.message)) e.ambiguous = true;
      throw e;
    }
    sock.write('QUIT\r\n');
    return { id: messageId };
  } finally {
    sock.destroy();
  }
}
