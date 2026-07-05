import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createAdminShellModel,
  matchAdminShellRoute,
  normalizeAdminPath,
} from './admin-shell.ts';

test('admin shell normalizes trailing slashes and nested admin paths', () => {
  assert.equal(normalizeAdminPath('/admin'), '/admin/');
  assert.equal(normalizeAdminPath('/admin/content'), '/admin/content/');
  assert.equal(normalizeAdminPath('/admin/content/content-1?ignored=true'), '/admin/content/content-1/');
  assert.equal(normalizeAdminPath('/not-admin'), '/admin/');
});

test('admin shell route matcher covers design admin routes', () => {
  assert.deepEqual(
    [
      '/admin/',
      '/admin/content/',
      '/admin/content/content-1/',
      '/admin/content/content-1/edit/',
      '/admin/content/content-1/revisions/',
      '/admin/content/content-1/shares/',
      '/admin/knowledge/',
      '/admin/media/',
      '/admin/jobs/',
      '/admin/audit/',
      '/admin/performance/',
      '/admin/settings/',
      '/admin/tags/',
      '/admin/unknown/',
    ].map((path) => {
      const match = matchAdminShellRoute(path);
      return {
        path,
        key: match.key,
        dataKind: match.dataKind,
        canonicalPath: match.canonicalPath,
        contentId: match.contentId,
        operationKey: match.operationKey,
        status: match.status,
      };
    }),
    [
      {
        path: '/admin/',
        key: 'content',
        dataKind: 'content-list',
        canonicalPath: '/admin/content/',
        contentId: undefined,
        operationKey: undefined,
        status: 200,
      },
      {
        path: '/admin/content/',
        key: 'content',
        dataKind: 'content-list',
        canonicalPath: '/admin/content/',
        contentId: undefined,
        operationKey: undefined,
        status: 200,
      },
      {
        path: '/admin/content/content-1/',
        key: 'content-edit',
        dataKind: 'editor',
        canonicalPath: '/admin/content/content-1/',
        contentId: 'content-1',
        operationKey: undefined,
        status: 200,
      },
      {
        path: '/admin/content/content-1/edit/',
        key: 'content-edit',
        dataKind: 'editor',
        canonicalPath: '/admin/content/content-1/',
        contentId: 'content-1',
        operationKey: undefined,
        status: 200,
      },
      {
        path: '/admin/content/content-1/revisions/',
        key: 'content-revisions',
        dataKind: 'revisions',
        canonicalPath: '/admin/content/content-1/revisions/',
        contentId: 'content-1',
        operationKey: undefined,
        status: 200,
      },
      {
        path: '/admin/content/content-1/shares/',
        key: 'content-shares',
        dataKind: 'shares',
        canonicalPath: '/admin/content/content-1/shares/',
        contentId: 'content-1',
        operationKey: undefined,
        status: 200,
      },
      {
        path: '/admin/knowledge/',
        key: 'knowledge',
        dataKind: 'knowledge',
        canonicalPath: '/admin/knowledge/',
        contentId: undefined,
        operationKey: undefined,
        status: 200,
      },
      {
        path: '/admin/media/',
        key: 'media',
        dataKind: 'media',
        canonicalPath: '/admin/media/',
        contentId: undefined,
        operationKey: undefined,
        status: 200,
      },
      {
        path: '/admin/jobs/',
        key: 'jobs',
        dataKind: 'operations',
        canonicalPath: '/admin/jobs/',
        contentId: undefined,
        operationKey: 'jobs',
        status: 200,
      },
      {
        path: '/admin/audit/',
        key: 'audit',
        dataKind: 'operations',
        canonicalPath: '/admin/audit/',
        contentId: undefined,
        operationKey: 'audit',
        status: 200,
      },
      {
        path: '/admin/performance/',
        key: 'performance',
        dataKind: 'rum',
        canonicalPath: '/admin/performance/',
        contentId: undefined,
        operationKey: undefined,
        status: 200,
      },
      {
        path: '/admin/settings/',
        key: 'settings',
        dataKind: 'settings',
        canonicalPath: '/admin/settings/',
        contentId: undefined,
        operationKey: undefined,
        status: 200,
      },
      {
        path: '/admin/tags/',
        key: 'tags',
        dataKind: 'tags',
        canonicalPath: '/admin/tags/',
        contentId: undefined,
        operationKey: undefined,
        status: 200,
      },
      {
        path: '/admin/unknown/',
        key: 'not-found',
        dataKind: 'not-found',
        canonicalPath: '/admin/unknown/',
        contentId: undefined,
        operationKey: undefined,
        status: 404,
      },
    ],
  );
});

test('admin shell model exposes stable navigation for one SPA boundary', () => {
  const model = createAdminShellModel('/admin/media/');

  assert.equal(model.initialPath, '/admin/media/');
  assert.equal(model.activeKey, 'media');
  assert.equal(model.shellApiHref, '/api/admin/shell');
  assert.deepEqual(
    model.navItems.map((item) => ({
      key: item.key,
      href: item.href,
      group: item.group,
      dataKind: item.dataKind,
    })),
    [
      { key: 'content', href: '/admin/content/', group: 'content', dataKind: 'content-list' },
      { key: 'knowledge', href: '/admin/knowledge/', group: 'content', dataKind: 'knowledge' },
      { key: 'media', href: '/admin/media/', group: 'library', dataKind: 'media' },
      { key: 'jobs', href: '/admin/jobs/', group: 'operations', dataKind: 'operations' },
      { key: 'audit', href: '/admin/audit/', group: 'operations', dataKind: 'operations' },
      { key: 'performance', href: '/admin/performance/', group: 'operations', dataKind: 'rum' },
      { key: 'settings', href: '/admin/settings/', group: 'operations', dataKind: 'settings' },
      { key: 'tags', href: '/admin/tags/', group: 'operations', dataKind: 'tags' },
    ],
  );
});
