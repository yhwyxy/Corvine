#!/usr/bin/env node

async function main() {
  const options = parseArgs(process.argv.slice(2));

  if (options.help) {
    printHelp();
    return;
  }

  const url = parseUrl(options.url);
  const command = [
    'npx',
    'lighthouse',
    url.href,
    '--only-categories=performance,accessibility,best-practices,seo',
    '--view',
  ].join(' ');

  if (!isLighthouseInstalled()) {
    console.log(`Lighthouse is not installed locally. Run:\n${command}`);
    return;
  }

  console.log(`Run:\n${command}`);
}

function parseArgs(args) {
  const options = {
    url: undefined,
    help: false,
  };

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    const next = args[index + 1];

    if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else if (arg === '--url' && next) {
      options.url = next;
      index += 1;
    } else {
      throw new Error(`Unknown or incomplete argument: ${arg}`);
    }
  }

  return options;
}

function parseUrl(value) {
  if (!value) {
    throw new Error('--url is required, for example: npm run lighthouse:local -- --url http://localhost:4321/');
  }

  const url = new URL(value);

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('--url must be an http or https URL');
  }

  return url;
}

function isLighthouseInstalled() {
  try {
    import.meta.resolve('lighthouse');
    return true;
  } catch {
    return false;
  }
}

function printHelp() {
  console.log(`Usage: node scripts/run-lighthouse-local.mjs --url <url>

Options:
  --url <url>  Local preview URL to audit, for example http://localhost:4321/
`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
