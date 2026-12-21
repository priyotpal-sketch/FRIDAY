'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const verify = require('../verify_identity.cjs');
const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const keys = [{ ...publicKey.export({ format: 'jwk' }), alg: 'RS256', kid: 'test', use: 'sig' }];
const now = Math.floor(Date.now() / 1000);
const app = { keys, client: 'test-app', issuer: 'https://auth.openai.com', nonce: 'one-use' };
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
function fixture(overrides = {}) {
  const data =
    b64({ kid: 'test', alg: 'RS256' }) +
    '.' +
    b64({
      sub: 'test-user',
      nonce: app.nonce,
      iss: app.issuer,
      aud: app.client,
      iat: now - 1,
      exp: now + 180,
      ...overrides,
    });
  return {
    ...app,
    token: data + '.' + crypto.sign('RSA-SHA256', Buffer.from(data), privateKey).toString('base64url'),
  };
}
test('valid signed identity', () => assert.equal(verify(fixture()).sub, 'test-user'));
test('reject mismatched claims and expired sessions', () => {
  for (const changes of [
    { exp: now - 1 },
    { nonce: 'different' },
    { aud: 'other' },
    { iss: 'other' },
    { sub: '' },
    { iat: now + 90 },
  ]) {
    assert.throws(() => verify(fixture(changes)));
  }
});
test('reject signature made by another identity provider', () => {
  assert.throws(() => verify({ ...fixture(), keys: [] }));
});
