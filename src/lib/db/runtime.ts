import { createContentRepository } from './content-repository.ts';
import { shouldAutoSeedContent } from '../config/runtime.ts';
import {
  createContentDatabase,
  migrateContentDatabase,
  seedContentDatabase,
  type ContentDatabase,
} from './client.ts';

let databasePromise: Promise<ContentDatabase> | undefined;

export async function getContentDatabase(): Promise<ContentDatabase> {
  databasePromise ??= initializeContentDatabase();
  return databasePromise;
}

export function resetContentDatabaseForTesting(): void {
  databasePromise = undefined;
}

export async function getContentRepository() {
  return createContentRepository(await getContentDatabase());
}

async function initializeContentDatabase(): Promise<ContentDatabase> {
  const database = createContentDatabase();
  await migrateContentDatabase(database);

  if (shouldAutoSeedContent() && await shouldSeedDatabase(database)) {
    await seedContentDatabase(database);
  }

  return database;
}

async function shouldSeedDatabase(database: ContentDatabase): Promise<boolean> {
  const result = await database.client.execute('SELECT COUNT(*) AS total FROM content_items');
  const total = Number(result.rows[0]?.total ?? 0);
  return total === 0;
}
