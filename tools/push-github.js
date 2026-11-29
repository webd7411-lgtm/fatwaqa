#!/usr/bin/env node
'use strict';

/**
 * FatwaQA — project ko seedha GitHub par bhejne ka tool.
 *
 * Phone ki private storage se files parhti hai aur GitHub Contents API se
 * repo mein upload karti hai. Na file manager chahiye, na storage permission,
 * na folder structure ka masla.
 *
 * Istemal:
 *   GITHUB_TOKEN=ghp_xxxxxxxx node tools/push-github.js USERNAME/fatwaqa
 *
 * Pehle sirf dekhein kaun si files jayengi (kuch upload nahi hoga):
 *   node tools/push-github.js USERNAME/fatwaqa --dry-run
 *
 * Token banane ka tareeqa (README mein bhi likha hai):
 *   github.com -> Settings -> Developer settings -> Personal access tokens
 *   -> Tokens (classic) -> Generate new token -> scope: repo -> Generate
 */

const fs = require('fs');
const path = require('path');

const API = 'https://api.github.com';
const ROOT = path.join(__dirname, '..');

const ROOT_FILES = [
  'cli.js',
  'server.js',
  'app.js',
  'package.json',
  'render.yaml',
  'start.sh',
  'README.md',
  '.gitignore',
  '.dockerignore',
];

const DIRS = ['lib', 'public', 'deploy', 'tools', 'php'];

const EXTRA_FILES = ['data/catalog.json'];

const SKIP_NAMES = new Set(['node_modules', 'output', '.git', 'tmp']);
const SKIP_EXT = new Set(['.log']);

function collect() {
  const files = [];

  for (const name of ROOT_FILES) {
    const abs = path.join(ROOT, name);
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) files.push(name);
  }

  for (const rel of EXTRA_FILES) {
    const abs = path.join(ROOT, rel);
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) files.push(rel);
  }

  const walk = (dirRel) => {
    const abs = path.join(ROOT, dirRel);
    if (!fs.existsSync(abs)) return;
    for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
      if (SKIP_NAMES.has(entry.name)) continue;
      if (SKIP_EXT.has(path.extname(entry.name))) continue;
      const rel = path.join(dirRel, entry.name).split(path.sep).join('/');
      if (entry.isDirectory()) walk(rel);
      else if (entry.isFile()) files.push(rel);
    }
  };

  for (const dir of DIRS) walk(dir);

  return [...new Set(files)].sort();
}

function encodePath(p) {
  return p.split('/').map(encodeURIComponent).join('/');
}

async function api(token, method, url, body) {
  const res = await fetch(API + url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'fatwaqa-push',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch (_) {
    data = text;
  }

  if (!res.ok) {
    const msg = (data && data.message) || String(text).slice(0, 200);
    const err = new Error(`${res.status} ${msg}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

async function main() {
  const args = process.argv.slice(2);
  const repoArg = args.find((a) => !a.startsWith('--'));
  const dryRun = args.includes('--dry-run');
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';

  if (!repoArg || !repoArg.includes('/')) {
    console.error('Istemal: GITHUB_TOKEN=ghp_xxx node tools/push-github.js USERNAME/fatwaqa');
    process.exit(1);
  }

  const repo = repoArg.replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/+$/, '');
  const files = collect();

  let total = 0;
  for (const f of files) total += fs.statSync(path.join(ROOT, f)).size;

  console.log(`Repo   : ${repo}`);
  console.log(`Files  : ${files.length}  (${(total / 1024 / 1024).toFixed(2)} MB)`);
  for (const f of files) console.log(`  ${f}`);

  if (dryRun) {
    console.log('\n--dry-run: kuch upload nahi hua.');
    return;
  }

  if (!token) {
    console.error('\nGITHUB_TOKEN nahi mila. Token banayein aur isi command ke sath dein.');
    process.exit(1);
  }

  console.log('\nGitHub par bheja ja raha hai...');

  let done = 0;
  let failed = 0;

  for (const f of files) {
    const abs = path.join(ROOT, f);
    const content = fs.readFileSync(abs).toString('base64');
    const url = `/repos/${repo}/contents/${encodePath(f)}`;

    try {
      let sha;
      try {
        const cur = await api(token, 'GET', url);
        sha = cur && cur.sha;
      } catch (err) {
        if (err.status !== 404) throw err;
      }

      await api(token, 'PUT', url, {
        message: `add ${f}`,
        content,
        ...(sha ? { sha } : {}),
      });

      done += 1;
      console.log(`  ✓ ${f}`);
    } catch (err) {
      failed += 1;
      console.log(`  ✗ ${f} — ${err.message}`);
    }
  }

  console.log(`\nMukammal: ${done} files upload, ${failed} fail.`);

  if (failed) {
    console.log('\nAgar 403/404 aaya to check karein:');
    console.log('  - repo ka naam sahi hai? (USERNAME/fatwaqa)');
    console.log('  - token mein "repo" scope hai?');
    console.log('  - token expire nahi hua?');
    process.exit(1);
  }

  console.log(`\nAb: https://github.com/${repo} kholein — files wahan hongi.`);
  console.log('Phir render.com -> New -> Blueprint -> repo select -> Apply.');
  console.log('\nKaam ke baad token revoke kar dein: github.com/settings/tokens');
}

main().catch((err) => {
  console.error('Error:', err.message);
  process.exit(1);
});
