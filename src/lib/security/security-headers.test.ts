import test from 'node:test';
import assert from 'node:assert/strict';
import { applySecurityHeaders } from './security-headers.ts';

test('security headers protect HTTPS responses and avoid HSTS on local HTTP', () => {
  const httpsResponse = new Response('ok');
  applySecurityHeaders(httpsResponse, new URL('https://corvine.example/'));

  assert.equal(httpsResponse.headers.get('strict-transport-security'), 'max-age=31536000; includeSubDomains');
  assert.equal(httpsResponse.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(httpsResponse.headers.get('x-frame-options'), 'DENY');
  assert.equal(httpsResponse.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
  assert.equal(httpsResponse.headers.get('permissions-policy'), 'camera=(), geolocation=(), microphone=()');

  const httpResponse = new Response('ok');
  applySecurityHeaders(httpResponse, new URL('http://localhost/'));
  assert.equal(httpResponse.headers.get('strict-transport-security'), null);
});
