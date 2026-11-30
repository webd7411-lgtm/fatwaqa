#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const { buildCatalog } = require('./lib/build');
const { loadCatalog, searchFatwas, ensureDataDir } = require('./lib/catalog');
const { runJob, freeBytes } = require('./lib/job');
const { isFatwaUrl, normalizeUrl, categoryFromUrl } = require('./lib/site');

function parseArgs(argv) {
  const args = { _: [] };
  const add = (key, value) => {
    if (args[key] === undefined) args[key] = value;
    else if (Array.isArray(args[key])) args[key].push(value);
    else args[key] = [args[key], value];
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq !== -1) {
        add(a.slice(2, eq), a.slice(eq + 1));
      } else {
        const key = a.slice(2);
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith('--')) {
          add(key, next);
          i++;
        } else {
          add(key, true);
        }
      }
    } else {
      args._.push(a);
    }
  }
  return args;
}

function toArray(v) {
  if (v === undefined) return [];
  return Array.isArray(v) ? v : [v];
}

function fmtBytes(n) {
  if (!n) return '0 MB';
  if (n > 1024 * 1024 * 1024) return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function printProgress(p) {
  if (p.phase === 'catalog') {
    const cat = p.category ? ` | ${p.category}` : '';
    process.stderr.write(
      `\r[catalog] categories ${p.categoriesDone || 0}/${p.categoriesTotal || '?'} | ` +
        `fatawa ${p.fatwas || 0}${cat}          `
    );
    if (p.step === 'done') process.stderr.write('\n');
    return;
  }
  if (p.phase === 'downloading' || p.phase === 'merging') {
    const group = p.group ? ` | ${p.group}` : '';
    process.stderr.write(
      `\r[${p.phase}] ${p.done}/${p.total} | fail ${p.failed} | ${fmtBytes(p.bytes)}${group}          `
    );
  }
  if (p.phase === 'done' || p.phase === 'error') {
    process.stderr.write(`\r[${p.phase}] ${p.done}/${p.total} | fail ${p.failed}\n`);
  }
}

async function cmdCatalog(args) {
  const existing = loadCatalog();
  if (existing && !args.force) {
    console.log(
      `Catalog pehle se maujood hai: ${existing.total} fatawa, ${existing.categories.length} categories.`
    );
    console.log('Dobara banane ke liye: node cli.js catalog --force');
    return;
  }
  console.log('Catalog ban raha hai... (site se listing pages parhi ja rahi hain)');
  const catalog = await buildCatalog({ concurrency: Number(args.concurrency) || 3, onProgress: printProgress });
  console.log(`\nMukammal: ${catalog.total} fatawa, ${catalog.categories.length} categories.`);
  console.log('File: data/catalog.json');
}

async function cmdCategories() {
  const catalog = loadCatalog();
  if (!catalog) return console.error('Pehle catalog banayein: node cli.js catalog');
  for (const c of catalog.categories) {
    const n = String(c.count ?? '').padStart(5);
    console.log(`${n}  ${c.slug.padEnd(32)} ${c.name}`);
  }
}

async function cmdSearch(args) {
  const catalog = loadCatalog();
  if (!catalog) return console.error('Pehle catalog banayein: node cli.js catalog');
  const q = args._.slice(1).join(' ') || args.q || '';
  const { total, items } = searchFatwas(catalog, {
    q,
    category: args.category || '',
    limit: Number(args.limit) || 50,
    offset: Number(args.offset) || 0,
  });
  console.log(`Total: ${total}`);
  for (const f of items) {
    console.log(`- ${f.title}\n  ${f.url}  [${f.category}]`);
  }
}

async function cmdDownload(args) {
  const catalog = loadCatalog();
  if (!catalog) return console.error('Pehle catalog banayein: node cli.js catalog');

  let items = [];
  const urls = toArray(args.url).map(normalizeUrl).filter(Boolean);

  if (args.all) {
    items = catalog.fatwas.slice();
  } else if (args.category) {
    items = catalog.fatwas.filter(
      (f) =>
        (Array.isArray(f.categories) && f.categories.includes(args.category)) ||
        (!Array.isArray(f.categories) && f.category === args.category)
    );
  } else if (args.q) {
    items = searchFatwas(catalog, { q: args.q, category: args.category || '', limit: 1e9 }).items;
  } else if (!urls.length) {
    console.error(
      'Selection dein: --all | --category <slug> | --q "<text>" | --url <fatwa-url> (ek se zyada baar)'
    );
    process.exitCode = 1;
    return;
  }

  for (const u of urls) {
    if (!isFatwaUrl(u)) {
      console.error(`Ghalat fatwa URL: ${u}`);
      process.exitCode = 1;
      return;
    }
    if (!items.some((x) => x.url === u)) {
      items.push({ url: u, title: '', category: categoryFromUrl(u), date: null });
    }
  }

  const offset = Number(args.offset) || 0;
  const limit = args.limit ? Number(args.limit) : Infinity;
  items = items.slice(offset, offset + limit);

  if (!items.length) {
    console.error('Koi fatwa select nahi hua.');
    process.exitCode = 1;
    return;
  }

  const perCategory = Boolean(args['per-category']);
  let outDir = path.resolve(args.outdir || 'output');
  if (args.out && path.dirname(String(args.out)) !== '.') {
    outDir = path.resolve(path.dirname(String(args.out)));
  }
  const name = args.out ? path.basename(String(args.out), '.pdf') : `fatawa-${Date.now()}`;

  console.log(`Selected: ${items.length} fatwe`);
  const free = freeBytes(outDir);
  if (free !== null) {
    console.log(
      `Free space: ${fmtBytes(free)} | andaza: ${fmtBytes(items.length * 1.15 * 1024 * 1024)} (output)`
    );
  }

  const result = await runJob({
    items,
    mode: perCategory ? 'per-category' : 'single',
    name,
    outDir,
    concurrency: Number(args.concurrency) || 3,
    force: Boolean(args.force),
    keepTemp: Boolean(args['keep-temp']),
    uniform: !args['no-uniform'],
    cover: !args['no-cover'],
    toc: !args['no-toc'],
    pageNumbers: !args['no-page-numbers'],
    onProgress: printProgress,
  });

  console.log('\nNatije:');
  for (const o of result.outputs) {
    console.log(`- ${o.name}: ${o.pages} pages, ${fmtBytes(o.bytes)} (${o.items} fatwe)`);
  }
  if (result.errors.length) {
    console.log(`\nFail hue: ${result.errors.length}`);
    for (const e of result.errors.slice(0, 20)) console.log(`  ! ${e.url || e.group}: ${e.error}`);
  }
}

async function cmdServe(args) {
  const { startServer } = require('./server');
  // hosting (Render / cPanel / Docker / VPS) PORT aur HOST env se deti hai.
  // cPanel/Passenger PORT mein unix socket path deta hai — startServer usay bhi samajhta hai.
  await startServer({
    port: args.port || process.env.PORT || 8080,
    host: args.host || process.env.HOST || '127.0.0.1',
  });
}

async function main() {
  ensureDataDir();
  const args = parseArgs(process.argv.slice(2));
  const cmd = args._[0];

  if (!cmd || cmd === 'help' || cmd === '--help') {
    console.log(`FatwaQA Archiver

Commands:
  node cli.js catalog [--force]                  site se catalog banayein
  node cli.js categories                         categories ki fehrist
  node cli.js search "<text>" [--category slug]  fatawa search karein
  node cli.js download --category namaz [--limit 50] --out namaz.pdf
  node cli.js download --all --per-category --outdir output
  node cli.js download --url <fatwa-url> --out ek.pdf
  node cli.js serve [--port 8080]                web UI chalayein

Options:
  --concurrency N   ek waqt me kitni requests (default 3-4)
  --offset N        list me se N chhor kar shuru karein
  --force           jagah ki warning ignore karein
  --keep-temp       temp files na delete karein
  --no-uniform      pages ko A4 par fit na karein (original page sizes)
  --no-cover        shuru me unwan waraq na banayein
  --no-toc          shuru me Urdu fehrist na banayein
  --no-page-numbers PDF ke pages par number na lagayein
`);
    return;
  }

  if (cmd === 'catalog') return cmdCatalog(args);
  if (cmd === 'categories') return cmdCategories(args);
  if (cmd === 'search') return cmdSearch(args);
  if (cmd === 'download') return cmdDownload(args);
  if (cmd === 'serve') return cmdServe(args);

  console.error(`Unknown command: ${cmd}`);
  process.exitCode = 1;
}

main().catch((err) => {
  console.error(`\nError: ${err.message}`);
  process.exitCode = 1;
});
