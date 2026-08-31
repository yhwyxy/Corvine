import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveClientAddress } from './client-address.ts';

test('client address ignores spoofed proxy headers when proxy trust is disabled', () => {
  const request = new Request('https://corvine.example.test', {
    headers: {
      'x-forwarded-for': '203.0.113.10',
      'cf-connecting-ip': '203.0.113.11',
      'x-real-ip': '203.0.113.12',
    },
  });

  assert.equal(resolveClientAddress(request, '127.0.0.1', {}), '127.0.0.1');
});

test('client address uses trusted proxy precedence and direct fallback', () => {
  const trusted = { CORVINE_TRUST_PROXY: 'true' };
  const forwarded = new Request('https://corvine.example.test', {
    headers: {
      'x-forwarded-for': '203.0.113.10, 127.0.0.1',
      'cf-connecting-ip': '203.0.113.11',
      'x-real-ip': '203.0.113.12',
    },
  });
  const direct = new Request('https://corvine.example.test');

  assert.equal(resolveClientAddress(forwarded, '127.0.0.1', trusted), '203.0.113.10');
  assert.equal(resolveClientAddress(direct, '127.0.0.1', trusted), '127.0.0.1');
});
