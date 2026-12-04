import crypto from 'node:crypto';

export const rand = (bytes = 24) => crypto.randomBytes(bytes).toString('base64url');
export const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(password), salt, 64);
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export function verifyPassword(password, stored) {
  const [scheme, salt, hash] = String(stored || '').split('$');
  if (scheme !== 'scrypt' || !salt || !hash) return false;
  const want = Buffer.from(hash, 'base64');
  const got = crypto.scryptSync(String(password), Buffer.from(salt, 'base64'), want.length);
  return crypto.timingSafeEqual(want, got);
}

// Everything derived from the one app secret: link signatures and at-rest encryption of provider keys.
export function makeSecrets(secret) {
  const key = crypto.createHash('sha256').update('mailroom:' + secret).digest();
  const sign = (s) => crypto.createHmac('sha256', key).update(String(s)).digest('base64url').slice(0, 27);
  return {
    sign,
    verify(s, sig) {
      const want = Buffer.from(sign(s));
      const got = Buffer.from(String(sig || ''));
      return want.length === got.length && crypto.timingSafeEqual(want, got);
    },
    encrypt(obj) {
      const iv = crypto.randomBytes(12);
      const c = crypto.createCipheriv('aes-256-gcm', key, iv);
      const body = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
      return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), body.toString('base64')].join('.');
    },
    // True when this key opens the sealed value (even one holding {}); false when it was sealed with another key.
    opens(str) {
      try {
        const [v, iv, tag, body] = String(str).split('.');
        if (v !== 'v1') return false;
        const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'));
        d.setAuthTag(Buffer.from(tag, 'base64'));
        Buffer.concat([d.update(Buffer.from(body, 'base64')), d.final()]);
        return true;
      } catch { return false; }
    },
    decrypt(str) {
      if (!str) return {};
      try {
        const [v, iv, tag, body] = String(str).split('.');
        if (v !== 'v1') return {};
        const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'));
        d.setAuthTag(Buffer.from(tag, 'base64'));
        return JSON.parse(Buffer.concat([d.update(Buffer.from(body, 'base64')), d.final()]).toString('utf8'));
      } catch {
        return {};
      }
    },
  };
}
