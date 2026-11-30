#!/usr/bin/env node
'strict';

/**
 * FatwaQA — cPanel ke liye "package layout" seedha GitHub par bhejta hai.
 *
 * Repo ROOT aisa hoga:
 *   index.html         <- php/index.html (static UI)
 *   catalog.json       <- php/catalog.json (static fallback)
 *   style.css, app.js, sw.js, icons...  <- php/* (static assets)
 *   index.php          <- php/index.php (/api/*)
 *   .htaccess          <- php/.htaccess
 *   fatwaqa/data/...   <- data/catalog.json, data/details.json
 *   fatwaqa/lib/...    <- php/lib/*.php
 *   fatwaqa/public/... <- public/*
 *
 * Iska matlab: cPanel terminal se clone karte hi doc root me index.php hai.
 * Koi document-root badalne ki zarurat nahi.
 *
 * Istemal:
 *   node tools/push-github-php.js USERNAME/REPO --dry-run
 *   GITHUB_TOKEN=ghp_xxx node tools/push-github-php.js USERNAME/REPO
 */

const fs = require('fs');
const path = require('path');

const API = 'https://api.github.com';
const ROOT = path.join(__dirname, '..');

const DIRECT_MAP = [
  ['index.html', 'php/index.html'],
  ['catalog.json', 'php/catalog.json'],
  ['index.php', 'php/index.php'],
  ['.htaccess', 'php/.htaccess'],
  ['style.css', 'php/style.css'],
  ['app.js', 'php/app.js'],
  ['sw.js', 'php/sw.js'],
  ['manifest.webmanifest', 'php/manifest.webmanifest'],
  ['icon.svg', 'php/icon.svg'],
  ['icon-192.png', 'php/icon-192.png'],
  ['icon-512.png', 'php/icon-512.png'],
  ['robots.txt', 'php/robots.txt'],
  ['fatwaqa/data/catalog.json', 'data/catalog.json'],
  ['fatwaqa/data/details.json', 'data/details.json'],
];

function encodePath(p) {
  return p.split('/').map(encodeURIComponent).join('/');
}

function collect() {
  const files = [];
  const push = (repoPath, localRel) => {
    const abs = path.join(ROOT, localRel);
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) files.push([repoPath, localRel]);
  };

  for (const [repoPath, localRel] of DIRECT_MAP) push(repoPath, localRel);

  const walk = (localDir, repoDir) => {
    const abs = path.join(ROOT, localDir);
    if (!fs.existsSync(abs)) return;
    for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
      const localRel = path.join(localDir, entry.name).split(path.sep).join('/');
      const repoRel = repoDir + '/' + entry.name;
      if (entry.isDirectory()) walk(localRel, repoRel);
      else if (entry.isFile()) push(repoRel, localRel);
    }
  };

  walk('php/lib', 'fatwaqa/lib');
  walk('public', 'fatwaqa/public');

  const seen = new Set();
  return files.filter(([repoPath]) => {
    if (seen.has(repoPath)) return false;
    seen.add(repoPath);
    return true;
  }).sort((a, b) => a[0].localeCompare(b[0]));
}

async function api(token, method, url, body) {
  const res = await fetch(API + url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'fatwaqa-cpanel-push',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (_) { data = text; }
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
    console.error('Istemal: GITHUB_TOKEN=ghp_xxx node tools/push-github-php.js USERNAME/REPO');
    process.exit(1);
  }

  const repo = repoArg
    .replace(/^https?:\/\/github\.com\//, '')
    .replace(/\.git$/, '')
    .replace(/\/+$/, '');
  const files = collect();

  let total = 0;
  for (const [, localRel] of files) total += fs.statSync(path.join(ROOT, localRel)).size;

  console.log(`Repo  : ${repo}`);
  console.log(`Files : ${files.length}  (${(total / 1024 / 1024).toFixed(2)} MB)`);
  console.log('Layout: repo root = cPanel document root (index.php + fatwaqa/)');
  for (const [repoPath] of files) console.log(`  ${repoPath}`);

  if (dryRun) {
    console.log('\n--dry-run: kuch upload nahi hua.');
    return;
  }
  if (!token) {
    console.error('\nGITHUB_TOKEN nahi mila. Pehle token banayein, phir command ke sath dein.');
    process.exit(1);
  }

  console.log('\nGitHub par bheja ja raha hai...');
  let done = 0, failed = 0;
  for (const [repoPath, localRel] of files) {
    const content = fs.readFileSync(path.join(ROOT, localRel)).toString('base64');
    const url = `/repos/${repo}/contents/${encodePath(repoPath)}`;
    try {
      let sha;
      try {
        const cur = await api(token, 'GET', url);
        sha = cur && cur.sha;
      } catch (err) {
        if (err.status !== 404) throw err;
      }
      await api(token, 'PUT', url, {
        message: `cPanel package: ${repoPath}`,
        content,
        ...(sha ? { sha } : {}),
      });
      done += 1;
      console.log(`  ✓ ${repoPath}`);
    } catch (err) {
      failed += 1;
      console.log(`  ✗ ${repoPath} — ${err.message}`);
    }
  }

  console.log(`\nMukammal: ${done} upload, ${failed} fail.`);
  if (failed) {
    console.log('\nCheck karein: repo naam, token scope "repo", token expire to nahi hua.');
    process.exit(1);
  }
  console.log(`\nAb cPanel terminal me: git clone https://github.com/${repo}.git`);
  console.log('Kaam ke baad token revoke kar dein: github.com/settings/tokens');
}

main().catch((err) => {
  console.error('Error:', err.message);
  process.exit(1);
});
