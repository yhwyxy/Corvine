#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { createContentImportService } from '../src/lib/content/import-service.ts';
import {
  createContentDatabase,
  migrateContentDatabase,
} from '../src/lib/db/client.ts';

const args = new Set(process.argv.slice(2));
const backupPath = process.argv.slice(2).find((arg) => !arg.startsWith('--'));

if (args.has('--help') || !backupPath) {
  console.log([
    'Usage: npm run restore:backup -- <backup.json> [--apply --yes]',
    '',
    'Runs a local JSON backup restore rehearsal by default.',
    'Use --apply --yes to write to the local file database in TURSO_DATABASE_URL.',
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

console.log(JSON.stringify({ dryRun }, null, 2));

if (args.has('--apply')) {
  const result = await service.applyJsonBackupRestore(backup, {
    confirmLocalRestore: args.has('--yes'),
    databaseUrl,
  });

  console.log(JSON.stringify({ apply: result }, null, 2));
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
