import test from 'node:test';
import assert from 'node:assert/strict';
import { createContentDatabase, migrateContentDatabase } from '../db/client.ts';
import {
  canonicalizeSiteSettings,
  createSiteSettingsService,
  diagnoseSiteSettings,
  validateSiteSettings,
} from './site-settings.ts';

async function createSettingsFixture() {
  const database = createContentDatabase({ url: 'file::memory:' });
  await migrateContentDatabase(database);
  return database;
}

test('site settings canonicalize unknown input into stable defaults', () => {
  assert.deepEqual(canonicalizeSiteSettings({}), {
    siteName: 'Corvine',
    siteDescription: 'Corvine keeps public reading light and private drafting separate.',
    theme: {
      mode: 'system',
      accentColor: '#3f6f5f',
    },
    observability: {
      rumEnabled: false,
    },
  });
});

test('site settings validate theme mode and accent color', () => {
  const settings = canonicalizeSiteSettings({
    siteName: '',
    siteDescription: 'x'.repeat(181),
    theme: { mode: 'sepia', accentColor: 'blue' },
    observability: { rumEnabled: true },
  });

  assert.deepEqual(validateSiteSettings(settings), [
    { field: 'siteName', message: 'Site name is required' },
    { field: 'siteDescription', message: 'Site description must be 180 characters or fewer' },
    { field: 'theme.mode', message: 'Theme mode must be system, light, or dark' },
    { field: 'theme.accentColor', message: 'Accent color must be a 6-digit hex color' },
  ]);
});

test('site settings service persists canonical settings', async () => {
  const database = await createSettingsFixture();
  const service = createSiteSettingsService(database, {
    now: () => new Date('2026-07-05T13:00:00.000Z'),
  });

  const saved = await service.updateSettings({
    siteName: 'Field Notes',
    siteDescription: 'A quiet archive.',
    theme: { mode: 'dark', accentColor: '#225577' },
    observability: { rumEnabled: true },
  });

  assert.deepEqual(saved, {
    siteName: 'Field Notes',
    siteDescription: 'A quiet archive.',
    theme: { mode: 'dark', accentColor: '#225577' },
    observability: { rumEnabled: true },
  });
  assert.deepEqual(await service.getSettings(), saved);
  assert.deepEqual(diagnoseSiteSettings(saved), { status: 'ok', issues: [] });
});
