#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { createContentImportService } from '../src/lib/content/import-service.ts';
import {
  createContentDatabase,
  migrateContentDatabase,
} from '../src/lib/db/client.ts';
import { getMediaStorage } from '../src/lib/media/runtime.ts';

const args = new Set(process.argv.slice(2));
const backupPath = process.argv.slice(2).find((arg) => !arg.startsWith('--'));
const mediaManifestPath = readArgValue('--media-manifest');
const attachmentsRoot = readArgValue('--attachments-root');

if (args.has('--help') || !backupPath) {
  console.log([
    'Usage: npm run restore:backup -- <backup.json> [--media-manifest <media/manifest.json> --attachments-root <attachments>] [--apply --yes]',
    '',
    'Runs a local JSON backup restore rehearsal by default.',
    'Use --apply --yes to write to the local file database in TURSO_DATABASE_URL.',
    'When --media-manifest is provided, the script also plans media object restore.',
    'Media object apply requires --attachments-root and writes to the configured media storage.',
  ].join('\n'));
  process.exit(args.has('--help') ? 0 : 1);
}

const databaseUrl = process.env.TURSO_DATABASE_URL ?? 'file:data/content.sqlite';
const raw = JSON.parse(await readFile(backupPath, 'utf8'));
const backup = normalizeBackupPayload(raw);
const database = createContentDatabase({ url: databaseUrl });
await migrateContentDatabase(database);

const service = createContentImportService(database);
const dryRun = await service.planJsonBackupImport(backup);
const mediaManifest = mediaManifestPath
  ? normalizeMediaManifestPayload(JSON.parse(await readFile(mediaManifestPath, 'utf8')))
  : undefined;
const mediaDryRun = mediaManifest
  ? await service.planMediaManifestImport(mediaManifest)
  : undefined;

console.log(JSON.stringify({ dryRun, mediaDryRun }, null, 2));

if (args.has('--apply')) {
  const result = await service.applyJsonBackupRestore(backup, {
    confirmLocalRestore: args.has('--yes'),
    databaseUrl,
  });
  const mediaApply = mediaManifest
    ? await service.applyMediaManifestRestore(mediaManifest, {
        confirmLocalRestore: args.has('--yes'),
        databaseUrl,
        attachmentsRoot: requireArgValue('--attachments-root', attachmentsRoot),
        mediaStorage: getMediaStorage(),
      })
    : undefined;

  console.log(JSON.stringify({ apply: result, mediaApply }, null, 2));
}

function readArgValue(name) {
  const values = process.argv.slice(2);
  const index = values.indexOf(name);

  if (index === -1) {
    return undefined;
  }

  return values[index + 1]?.startsWith('--') ? undefined : values[index + 1];
}

function requireArgValue(name, value) {
  if (!value) {
    throw new Error(`${name} is required for media restore apply`);
  }

  return value;
}

function normalizeBackupPayload(payload) {
  if (payload?.schemaVersion === 1 && payload?.tables) {
    return payload;
  }

  if (payload?.siteBackup?.jsonBackup?.content) {
    return payload.siteBackup.jsonBackup.content;
  }

  if (payload?.export?.jsonBackup?.content) {
    return payload.export.jsonBackup.content;
  }

  if (payload?.jsonBackup?.content) {
    return payload.jsonBackup.content;
  }

  throw new Error('Could not find a Phase 6 JSON backup payload');
}

function normalizeMediaManifestPayload(payload) {
  if (Array.isArray(payload?.assets)) {
    return payload;
  }

  if (payload?.siteBackup?.mediaManifest?.content?.assets) {
    return payload.siteBackup.mediaManifest.content;
  }

  if (payload?.export?.mediaManifest?.content?.assets) {
    return payload.export.mediaManifest.content;
  }

  if (payload?.mediaManifest?.content?.assets) {
    return payload.mediaManifest.content;
  }

  throw new Error('Could not find a media manifest payload');
}
