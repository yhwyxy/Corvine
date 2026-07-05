#!/usr/bin/env node
import { readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

const sourceExtensions = new Set(['.astro', '.js', '.mjs', '.ts', '.tsx']);
const scanRoots = ['src/pages', 'src/components', 'src/lib', 'scripts'];

async function main() {
  const options = parseArgs(process.argv.slice(2));

  if (options.help) {
    printHelp();
    return;
  }

  const files = await listSourceFiles(options.root);
  const failures = [];

  for (const file of files) {
    const source = await readFile(file, 'utf8');
    failures.push(...checkSource(file, options.root, source));
  }

  if (failures.length > 0) {
    for (const failure of failures) {
      console.error(failure);
    }
    process.exitCode = 1;
    return;
  }

  console.log(`Cloudflare compatibility smoke check passed: scanned ${files.length} file(s).`);
}

function parseArgs(args) {
  const options = {
    root: '.',
    help: false,
  };

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    const next = args[index + 1];

    if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else if (arg === '--root' && next) {
      options.root = next;
      index += 1;
    } else {
      throw new Error(`Unknown or incomplete argument: ${arg}`);
    }
  }

  return options;
}

async function listSourceFiles(root) {
  const files = [];

  for (const scanRoot of scanRoots) {
    files.push(...await listFiles(join(root, scanRoot)));
  }

  return files.filter((file) => {
    const normalized = toProjectPath(relative(root, file));
    return sourceExtensions.has(getExtension(file)) && !isTestFile(normalized);
  });
}

async function listFiles(root) {
  let entries;

  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
      return [];
    }

    throw error;
  }

  const files = [];

  for (const entry of entries) {
    const path = join(root, entry.name);

    if (entry.isDirectory()) {
      files.push(...await listFiles(path));
    } else if (entry.isFile()) {
      files.push(path);
    }
  }

  return files;
}

function checkSource(file, root, source) {
  const projectPath = toProjectPath(relative(root, file));
  const failures = [];

  if (importsPackage(source, 'bcrypt')) {
    failures.push(formatFailure(projectPath, 'bcrypt import is not portable to Cloudflare edge runtimes'));
  }

  if (importsNodeSqlite(source)) {
    failures.push(formatFailure(projectPath, 'node:sqlite is not available in Cloudflare edge runtimes'));
  }

  if (isPublicPage(projectPath) && importsNodeFs(source)) {
    failures.push(formatFailure(projectPath, 'node:fs access is not allowed from public src/pages routes'));
  }

  if (importsPackage(source, 'sharp') && !isAllowedSharpAdapter(projectPath)) {
    failures.push(
      formatFailure(projectPath, 'sharp usage must stay inside the media variant adapter/runtime'),
    );
  }

  return failures;
}

function importsPackage(source, packageName) {
  const escapedName = packageName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(
    String.raw`(?:from\s+['"]${escapedName}['"]|import\s*\(\s*['"]${escapedName}['"]\s*\)|require\s*\(\s*['"]${escapedName}['"]\s*\))`,
  ).test(source);
}

function importsNodeFs(source) {
  return /(?:from\s+['"](?:node:)?fs(?:\/promises)?['"]|import\s*\(\s*['"](?:node:)?fs(?:\/promises)?['"]\s*\)|require\s*\(\s*['"](?:node:)?fs(?:\/promises)?['"]\s*\))/.test(
    source,
  );
}

function importsNodeSqlite(source) {
  return /(?:from\s+['"]node:sqlite(?:\/promises)?['"]|import\s*\(\s*['"]node:sqlite(?:\/promises)?['"]\s*\)|require\s*\(\s*['"]node:sqlite(?:\/promises)?['"]\s*\))/.test(
    source,
  );
}

function isPublicPage(projectPath) {
  if (!projectPath.startsWith('src/pages/')) {
    return false;
  }

  return !projectPath.startsWith('src/pages/admin/') && !projectPath.startsWith('src/pages/api/admin/');
}

function isAllowedSharpAdapter(projectPath) {
  return projectPath === 'src/lib/media/image-variants.ts';
}

function isTestFile(projectPath) {
  return /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(projectPath);
}

function getExtension(file) {
  const basename = file.split(/[\\/]/).at(-1) ?? file;
  const parts = basename.split('.');

  if (parts.length < 2) {
    return '';
  }

  return `.${parts.at(-1)}`;
}

function toProjectPath(path) {
  return path.split(sep).join('/');
}

function formatFailure(projectPath, message) {
  return `${projectPath}: ${message}`;
}

function printHelp() {
  console.log(`Usage: node scripts/check-cloudflare-compat.mjs [options]

Options:
  --root <path>  Repository root to scan (default: current directory)

Checks:
  - bcrypt imports
  - node:sqlite usage
  - direct node:fs imports from public src/pages routes
  - sharp imports outside src/lib/media/image-variants.ts
`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
