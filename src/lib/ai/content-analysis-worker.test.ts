import test from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';
import {
  createContentDatabase,
  migrateContentDatabase,
  type ContentDatabase,
} from '../db/client.ts';
import type { ContentItem } from '../content/types.ts';
import * as schema from '../db/schema.ts';
import { createJobQueue } from '../jobs/job-queue.ts';
import { FakeAiProvider, type AiProvider } from './ai-provider.ts';
import { createAiUsageService } from './ai-usage.ts';
import { createContentAnalysisService } from './content-analysis.ts';
import { createContentAnalysisWorker } from './content-analysis-worker.ts';

function createContent(overrides: Partial<ContentItem> = {}): ContentItem {
  return {
    id: 'content-1',
    type: 'post',
    slug: 'worker-source',
    title: 'Worker Source',
    status: 'published',
    visibility: 'public',
    listed: true,
    publishedRevisionId: 'revision-1',
    publishedAt: '2026-07-05T08:00:00.000Z',
    updatedAt: '2026-07-05T08:00:00.000Z',
    createdAt: '2026-07-05T08:00:00.000Z',
    excerpt: 'Worker source excerpt.',
    readingMinutes: 3,
    tags: ['AI'],
    body: [{ type: 'paragraph', text: 'Worker source body.' }],
    ...overrides,
  };
}

async function createWorkerFixture() {
  const database = createContentDatabase({ url: 'file::memory:' });
  await migrateContentDatabase(database);

  let jobId = 0;
  let usageId = 0;
  let analysisId = 0;
  const now = () => new Date('2026-07-05T11:00:00.000Z');
  const jobQueue = createJobQueue(database, {
    now,
    createId: () => {
      jobId += 1;
      return `job-${jobId}`;
    },
  });
  const analysis = createContentAnalysisService(database, {
    now,
    createId: () => {
      analysisId += 1;
      return `analysis-${analysisId}`;
    },
  });
  const usage = createAiUsageService(database, {
    now,
    createId: () => {
      usageId += 1;
      return `usage-${usageId}`;
    },
  });

  return { analysis, database, jobQueue, usage };
}

async function insertContent(database: ContentDatabase, content: ContentItem) {
  await database.db.insert(schema.contentItems).values({
    id: content.id,
    type: content.type,
    slug: content.slug,
    title: content.title,
    subtitle: content.subtitle,
    status: content.status,
    visibility: content.visibility,
    listed: content.listed,
    publishedRevisionId: content.publishedRevisionId,
    publishedAt: content.publishedAt,
    updatedAt: content.updatedAt,
    createdAt: content.createdAt,
    excerpt: content.excerpt,
    readingMinutes: content.readingMinutes,
    tagsJson: JSON.stringify(content.tags),
    bodyJson: JSON.stringify(content.body),
    category: content.category,
    series: content.series,
    location: content.location,
  });
}

async function updateContentBody(
  database: ContentDatabase,
  content: ContentItem,
  body: ContentItem['body'],
) {
  await database.db
    .update(schema.contentItems)
    .set({ bodyJson: JSON.stringify(body), updatedAt: content.updatedAt })
    .where(eq(schema.contentItems.id, content.id));
}

test('content analysis worker generates analysis and completes the job', async () => {
  const { analysis, database, jobQueue, usage } = await createWorkerFixture();
  const content = createContent();
  await insertContent(database, content);
  const sourceHash = analysis.computeSourceHash(content);
  await jobQueue.enqueueJob({
    type: 'content_analysis_generate',
    payload: { contentId: content.id, kind: 'summary', sourceHash },
  });
  const provider = new FakeAiProvider({
    jsonResponses: [{ text: 'Generated summary.' }],
    usage: { inputTokens: 10, outputTokens: 4, totalTokens: 14 },
  });
  const worker = createContentAnalysisWorker(database, {
    workerId: 'analysis-worker-a',
    jobQueue,
    analysis,
    provider,
    usage,
    providerName: 'fake',
  });

  const result = await worker.runOnce();
  const generated = await analysis.getAnalysis({ content, kind: 'summary' });
  const [job] = await jobQueue.listJobs({ type: 'content_analysis_generate' });
  const usageLogs = await usage.listUsageLogs();

  assert.deepEqual(result, {
    status: 'succeeded',
    jobId: 'job-1',
    contentId: content.id,
    kind: 'summary',
  });
  assert.deepEqual(generated?.result, { text: 'Generated summary.' });
  assert.equal(generated?.sourceHash, sourceHash);
  assert.equal(job?.status, 'succeeded');
  assert.deepEqual(usageLogs.map((log) => ({
    operation: log.operation,
    provider: log.provider,
    model: log.model,
    totalTokens: log.totalTokens,
    entityId: log.entityId,
    metadata: log.metadata,
  })), [
    {
      operation: 'content_analysis.generate',
      provider: 'fake',
      model: 'fake-ai',
      totalTokens: 14,
      entityId: content.id,
      metadata: { kind: 'summary', jobId: 'job-1' },
    },
  ]);
});

test('content analysis worker retries the job when provider generation fails', async () => {
  const { analysis, database, jobQueue } = await createWorkerFixture();
  const content = createContent();
  await insertContent(database, content);
  await jobQueue.enqueueJob({
    type: 'content_analysis_generate',
    payload: {
      contentId: content.id,
      kind: 'mindmap',
      sourceHash: analysis.computeSourceHash(content),
    },
    maxAttempts: 2,
  });
  const provider: AiProvider = {
    async generateText() {
      throw new Error('unexpected text call');
    },
    async *streamText() {
      throw new Error('unexpected stream call');
    },
    async generateJson() {
      throw new Error('provider unavailable');
    },
  };
  const worker = createContentAnalysisWorker(database, {
    workerId: 'analysis-worker-a',
    retryDelaySeconds: 45,
    jobQueue,
    analysis,
    provider,
  });

  const result = await worker.runOnce();
  const [job] = await jobQueue.listJobs({ type: 'content_analysis_generate' });

  assert.deepEqual(result, {
    status: 'failed_retryable',
    jobId: 'job-1',
    contentId: content.id,
    kind: 'mindmap',
    error: 'provider unavailable',
  });
  assert.equal(job?.status, 'pending');
  assert.equal(job?.attempts, 1);
  assert.equal(job?.runAt, '2026-07-05T11:00:45.000Z');
  assert.equal(job?.lastError, 'provider unavailable');
});

test('content analysis worker completes stale payloads without overwriting fresh analysis', async () => {
  const { analysis, database, jobQueue } = await createWorkerFixture();
  const original = createContent();
  await insertContent(database, original);
  const staleHash = analysis.computeSourceHash(original);
  const updated = createContent({
    body: [{ type: 'paragraph', text: 'Updated body for fresh analysis.' }],
  });
  await updateContentBody(database, updated, updated.body);
  await analysis.saveGeneratedAnalysis({
    content: updated,
    kind: 'summary',
    result: { text: 'Fresh summary.' },
  });
  await jobQueue.enqueueJob({
    type: 'content_analysis_generate',
    payload: { contentId: original.id, kind: 'summary', sourceHash: staleHash },
  });
  const provider = new FakeAiProvider({
    jsonResponses: [{ text: 'Stale summary should not be written.' }],
  });
  const worker = createContentAnalysisWorker(database, {
    workerId: 'analysis-worker-a',
    jobQueue,
    analysis,
    provider,
  });

  const result = await worker.runOnce();
  const current = await analysis.getAnalysis({ content: updated, kind: 'summary' });
  const [job] = await jobQueue.listJobs({ type: 'content_analysis_generate' });

  assert.deepEqual(result, {
    status: 'stale',
    jobId: 'job-1',
    contentId: original.id,
    kind: 'summary',
  });
  assert.deepEqual(provider.calls, []);
  assert.deepEqual(current?.result, { text: 'Fresh summary.' });
  assert.equal(job?.status, 'succeeded');
});
