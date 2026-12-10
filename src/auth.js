'use strict';
const crypto = require('node:crypto');

const COOKIE = 'frame_session';
const MAX_AGE_S = 400 * 24 * 3600; // the frame logs in once and stays signed in

function createAuth({ password, secret }) {
  const pwHash = crypto.createHash('sha256').update(password).digest();
  const mac = (s) => crypto.createHmac('sha256', secret).update(s).digest('base64url');

  return {
    cookieName: COOKIE,
    maxAge: MAX_AGE_S,
    checkPassword(p) {
      const h = crypto.createHash('sha256').update(String(p || '')).digest();
      return crypto.timingSafeEqual(h, pwHash);
    },
    makeToken() {
      const exp = String(Date.now() + MAX_AGE_S * 1000);
      return `${exp}.${mac(exp)}`;
    },
    verify(cookieHeader) {
      if (!cookieHeader) return false;
      const m = cookieHeader.split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`));
      if (!m) return false;
      const [exp, sig] = m.slice(COOKIE.length + 1).split('.');
      if (!exp || !sig || Number(exp) < Date.now()) return false;
      const want = Buffer.from(mac(exp));
      const got = Buffer.from(sig);
      return want.length === got.length && crypto.timingSafeEqual(want, got);
    },
  };
}

module.exports = { createAuth };
