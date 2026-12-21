'use strict';
// Runs in a separate Node process. Input arrives on stdin, never on the command line.
const crypto = require('node:crypto');
const fs = require('node:fs');

function verify({ token, keys, client, nonce, issuer }) {
  const segments = token.split('.');
  if (segments.length !== 3 || segments.some((s) => !/^[A-Za-z0-9_-]+$/.test(s))) throw Error();
  const header = JSON.parse(Buffer.from(segments[0], 'base64url'));
  if (header.alg !== 'RS256' || !header.kid || header.crit) throw Error();
  const matches = keys.filter(
    (k) =>
      k.kid === header.kid &&
      k.kty === 'RSA' &&
      (!k.use || k.use === 'sig') &&
      (!k.alg || k.alg === 'RS256'),
  );
  if (matches.length !== 1) throw Error();
  const publicKey = crypto.createPublicKey({ key: matches[0], format: 'jwk' });
  if (
    !crypto.verify(
      'RSA-SHA256',
      Buffer.from(segments[0] + '.' + segments[1]),
      publicKey,
      Buffer.from(segments[2], 'base64url'),
    )
  )
    throw Error();
  const c = JSON.parse(Buffer.from(segments[1], 'base64url'));
  const aud = Array.isArray(c.aud) ? c.aud : [c.aud];
  const now = Math.floor(Date.now() / 1000);
  if (
    c.iss !== issuer ||
    !aud.includes(client) ||
    ((aud.length > 1 || c.azp) && c.azp !== client) ||
    !c.sub ||
    typeof c.sub !== 'string' ||
    !Number.isFinite(c.exp) ||
    c.exp <= now ||
    !Number.isFinite(c.iat) ||
    c.iat > now + 60 ||
    (c.nbf !== undefined && (!Number.isFinite(c.nbf) || c.nbf > now + 60)) ||
    !nonce ||
    c.nonce !== nonce
  )
    throw Error();
  return { sub: c.sub, email: typeof c.email === 'string' ? c.email.slice(0, 160) : '' };
}
if (require.main === module) {
  try {
    process.stdout.write(JSON.stringify(verify(JSON.parse(fs.readFileSync(0, 'utf8')))));
  } catch {
    process.exitCode = 1;
  }
}
module.exports = verify;
