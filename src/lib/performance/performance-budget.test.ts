import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

async function createBudgetFixture(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'corvine-performance-budget-'));
  const astroDir = join(root, '_astro');
  await mkdir(astroDir, { recursive: true });

  for (const [name, contents] of Object.entries(files)) {
    await writeFile(join(astroDir, name), contents);
  }

  return root;
}

async function runBudgetCheck(args: string[]) {
  try {
    const result = await execFileAsync('node', ['scripts/check-performance-budget.mjs', ...args], {
      cwd: process.cwd(),
    });

    return {
      status: 0,
      stdout: result.stdout,
      stderr: result.stderr,
    };
  } catch (error) {
    const failed = error as Error & {
      code?: number;
      stdout?: string;
      stderr?: string;
    };

    return {
      status: failed.code ?? 1,
      stdout: failed.stdout ?? '',
      stderr: failed.stderr ?? failed.message,
    };
  }
}

test('performance budget check ignores admin-only chunks while scanning public chunks', async () => {
  const dist = await createBudgetFixture({
    'public-home.js': 'console.log("public route");',
    'AdminContentWorkbench.js': 'import "platejs"; console.log("admin editor");',
  });

  const result = await runBudgetCheck(['--dist', dist, '--max-public-js-kb', '1']);

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /public-js/);
});

test('performance budget check fails when public JavaScript exceeds the configured budget', async () => {
  const dist = await createBudgetFixture({
    'public-home.js': 'x'.repeat(2048),
  });

  const result = await runBudgetCheck(['--dist', dist, '--max-public-js-kb', '1']);

  assert.notEqual(result.status, 0);
  assert.match(`${result.stdout}\n${result.stderr}`, /exceeds/i);
});

test('performance budget check rejects public chunks that include admin editor code', async () => {
  const dist = await createBudgetFixture({
    'public-home.js': 'import { PlateContentEditor } from "./PlateContentEditor.js";',
  });

  const result = await runBudgetCheck(['--dist', dist, '--max-public-js-kb', '50']);

  assert.notEqual(result.status, 0);
  assert.match(`${result.stdout}\n${result.stderr}`, /forbidden/i);
});
