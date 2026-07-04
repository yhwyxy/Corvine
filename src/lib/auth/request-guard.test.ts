import test from 'node:test';
import assert from 'node:assert/strict';
import { requireSameOriginRequest } from './request-guard.ts';

test('same-origin admin write requests pass', () => {
  const request = new Request('http://localhost/api/admin/content', {
    method: 'POST',
    headers: {
      Origin: 'http://localhost',
    },
  });

  assert.equal(requireSameOriginRequest(request), undefined);
});

test('cross-site admin write requests are rejected', async () => {
  const request = new Request('http://localhost/api/admin/content', {
    method: 'POST',
    headers: {
      Origin: 'http://evil.test',
    },
  });

  const response = requireSameOriginRequest(request);
  const body = await response?.json();

  assert.equal(response?.status, 403);
  assert.equal(response?.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(body, { error: 'Cross-site admin writes are not allowed' });
});

test('safe admin read methods are not blocked by cross-site headers', () => {
  const request = new Request('http://localhost/api/admin/content', {
    method: 'GET',
    headers: {
      Origin: 'http://evil.test',
    },
  });

  assert.equal(requireSameOriginRequest(request), undefined);
});

test('admin write requests fall back to Sec-Fetch-Site when Origin is absent', async () => {
  const sameSiteRequest = new Request('http://localhost/api/admin/content', {
    method: 'POST',
    headers: {
      'Sec-Fetch-Site': 'same-origin',
    },
  });
  const crossSiteRequest = new Request('http://localhost/api/admin/content', {
    method: 'POST',
    headers: {
      'Sec-Fetch-Site': 'cross-site',
    },
  });

  assert.equal(requireSameOriginRequest(sameSiteRequest), undefined);
  assert.equal(requireSameOriginRequest(crossSiteRequest)?.status, 403);
});
