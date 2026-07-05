#!/usr/bin/env node
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, relative } from 'node:path';

const defaultForbiddenPatterns = [
  /components\/admin/i,
  /PlateContentEditor/i,
  /platejs/i,
  /admin-content/i,
  /\/admin\//i,
];

const defaultPublicPattern = /^(public-|Content|SiteLayout).+\.js$/;

async function main() {
  const options = parseArgs(process.argv.slice(2));

  if (options.help) {
    printHelp();
    return;
  }

  const jsFiles = await listJavaScriptFiles(options.dist);
  const publicFiles = jsFiles.filter((path) => options.publicPattern.test(path.split('/').at(-1) ?? path));
  let totalBytes = 0;
  const failures = [];

  for (const file of publicFiles) {
    const fileStat = await stat(file);
    const source = await readFile(file, 'utf8');
    totalBytes += fileStat.size;

    for (const pattern of options.forbiddenPatterns) {
      if (pattern.test(source)) {
        failures.push(`forbidden public chunk reference: ${relative(process.cwd(), file)} matched ${pattern}`);
      }
    }
  }

  const totalKb = totalBytes / 1024;

  if (totalKb > options.maxPublicJsKb) {
    failures.push(
      `public-js budget exceeds ${options.maxPublicJsKb} KB: ${formatKb(totalKb)} KB`,
    );
  }

  if (failures.length > 0) {
    for (const failure of failures) {
      console.error(failure);
    }
    process.exitCode = 1;
    return;
  }

  console.log(
    `public-js ${formatKb(totalKb)} KB across ${publicFiles.length} chunk(s), budget ${options.maxPublicJsKb} KB`,
  );
}

function parseArgs(args) {
  const options = {
    dist: 'dist/client',
    maxPublicJsKb: Number.parseFloat(process.env.CORVINE_PUBLIC_JS_BUDGET_KB ?? '80'),
    publicPattern: defaultPublicPattern,
    forbiddenPatterns: defaultForbiddenPatterns,
    help: false,
  };

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    const next = args[index + 1];

    if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else if (arg === '--dist' && next) {
      options.dist = next;
      index += 1;
    } else if (arg === '--max-public-js-kb' && next) {
      options.maxPublicJsKb = Number.parseFloat(next);
      index += 1;
    } else if (arg === '--public-js-pattern' && next) {
      options.publicPattern = new RegExp(next);
      index += 1;
    } else {
      throw new Error(`Unknown or incomplete argument: ${arg}`);
    }
  }

  if (!Number.isFinite(options.maxPublicJsKb) || options.maxPublicJsKb < 0) {
    throw new Error('--max-public-js-kb must be a non-negative number');
  }

  return options;
}

async function listJavaScriptFiles(root) {
  const entries = await readdir(root, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    const path = join(root, entry.name);

    if (entry.isDirectory()) {
      files.push(...await listJavaScriptFiles(path));
    } else if (entry.isFile() && path.endsWith('.js')) {
      files.push(path);
    }
  }

  return files;
}

function formatKb(value) {
  return value.toFixed(2);
}

function printHelp() {
  console.log(`Usage: node scripts/check-performance-budget.mjs [options]

Options:
  --dist <path>                 Built client dist directory (default: dist/client)
  --max-public-js-kb <number>   Maximum public JavaScript KB (default: 80 or CORVINE_PUBLIC_JS_BUDGET_KB)
  --public-js-pattern <regex>   Basename regex for chunks considered public
`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
