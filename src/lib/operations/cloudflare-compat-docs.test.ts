import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

test('cloudflare compatibility smoke check rejects forbidden node-only imports', async () => {
  const root = await createCompatFixture({
    'src/pages/index.ts': "import bcrypt from 'bcrypt';\nexport const GET = () => new Response('no');\n",
  });

  await assert.rejects(
    execFileAsync('node', ['scripts/check-cloudflare-compat.mjs', '--root', root]),
    /bcrypt/,
  );
});

test('cloudflare compatibility smoke check rejects node sqlite usage', async () => {
  const root = await createCompatFixture({
    'src/lib/db/edge-candidate.ts': "import sqlite from 'node:sqlite';\nexport { sqlite };\n",
  });

  await assert.rejects(
    execFileAsync('node', ['scripts/check-cloudflare-compat.mjs', '--root', root]),
    /node:sqlite/,
  );
});

test('cloudflare compatibility smoke check allows documentation strings about node sqlite', async () => {
  const root = await createCompatFixture({
    'scripts/check-cloudflare-compat.mjs': "console.log('node:sqlite is blocked by imports');\n",
  });
  const result = await execFileAsync('node', [
    'scripts/check-cloudflare-compat.mjs',
    '--root',
    root,
  ]);

  assert.match(result.stdout, /cloudflare compatibility smoke check passed/i);
});

test('cloudflare compatibility smoke check rejects direct fs access from public pages', async () => {
  const root = await createCompatFixture({
    'src/pages/posts/[slug].ts':
      "import { readFile } from 'node:fs/promises';\nexport const GET = () => readFile('x');\n",
  });

  await assert.rejects(
    execFileAsync('node', ['scripts/check-cloudflare-compat.mjs', '--root', root]),
    /node:fs/,
  );
});

test('cloudflare compatibility smoke check rejects sharp outside the media variant adapter', async () => {
  const root = await createCompatFixture({
    'src/lib/content/render-images.ts': "import sharp from 'sharp';\nexport { sharp };\n",
  });

  await assert.rejects(
    execFileAsync('node', ['scripts/check-cloudflare-compat.mjs', '--root', root]),
    /sharp/,
  );
});

test('cloudflare compatibility smoke check accepts web platform APIs', async () => {
  const root = await createCompatFixture({
    'src/pages/index.ts': "crypto.subtle.digest('SHA-256', new Uint8Array());\n",
  });
  const result = await execFileAsync('node', [
    'scripts/check-cloudflare-compat.mjs',
    '--root',
    root,
  ]);

  assert.match(result.stdout, /cloudflare compatibility smoke check passed/i);
});

test('cloudflare compatibility smoke check allows sharp in the media variant adapter', async () => {
  const root = await createCompatFixture({
    'src/lib/media/image-variants.ts': "import sharp from 'sharp';\nexport { sharp };\n",
  });
  const result = await execFileAsync('node', [
    'scripts/check-cloudflare-compat.mjs',
    '--root',
    root,
  ]);

  assert.match(result.stdout, /cloudflare compatibility smoke check passed/i);
});

async function createCompatFixture(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'corvine-cloudflare-compat-'));

  for (const [path, source] of Object.entries(files)) {
    const absolutePath = join(root, path);
    await mkdir(absolutePath.split('/').slice(0, -1).join('/'), { recursive: true });
    await writeFile(absolutePath, source);
  }

  return root;
}
