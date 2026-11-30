'use strict';

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const DATA_DIR = path.join(__dirname, '..', 'data');
const CATALOG_FILE = path.join(DATA_DIR, 'catalog.json');

function ensureDataDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function loadCatalog() {
  try {
    return JSON.parse(fs.readFileSync(CATALOG_FILE, 'utf8'));
  } catch (_) {
    return null;
  }
}

function saveCatalog(catalog) {
  ensureDataDir();
  const tmp = `${CATALOG_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(catalog));
  fs.renameSync(tmp, CATALOG_FILE);
}

function normalizeForSearch(text) {
  return String(text || '')
    .replace(/[\u064B-\u065F\u0670]/g, '') // harakat
    .replace(/[إأآا]/g, 'ا')
    .replace(/ى/g, 'ی')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ی')
    .replace(/ک/g, 'ک')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function inCategory(fatwa, category) {
  if (!category) return true;
  if (Array.isArray(fatwa.categories)) return fatwa.categories.includes(category);
  return fatwa.category === category;
}

function searchFatwas(catalog, { q = '', category = '', limit = 200, offset = 0 } = {}) {
  const needle = normalizeForSearch(q);
  let list = catalog.fatwas.filter((f) => inCategory(f, category));
  if (needle) {
    list = list.filter((f) => {
      if (normalizeForSearch(f.title).includes(needle)) return true;
      if (normalizeForSearch(f.url).includes(needle)) return true;
      return false;
    });
  }
  const total = list.length;
  return { total, items: list.slice(offset, offset + limit) };
}

function qpdfMerge(files, outFile) {
  return new Promise((resolve, reject) => {
    if (!files.length) return reject(new Error('merge ke liye koi PDF nahi mili'));
    const listFile = `${outFile}.files.txt`;
    fs.writeFileSync(listFile, files.join('\n') + '\n');
    execFile(
      'qpdf',
      ['--empty', '--pages', `@${listFile}`, '--', outFile],
      { maxBuffer: 64 * 1024 * 1024 },
      (err, stdout, stderr) => {
        try {
          fs.rmSync(listFile, { force: true });
        } catch (_) {
          /* ignore */
        }
        if (err && err.code !== 3) {
          return reject(new Error(`qpdf merge fail: ${stderr || err.message}`));
        }
        resolve(outFile);
      }
    );
  });
}

function qpdfPageCount(file) {
  return new Promise((resolve) => {
    execFile('qpdf', ['--show-npages', file], (err, stdout) => {
      if (err) return resolve(0);
      const n = Number(String(stdout).trim());
      resolve(Number.isFinite(n) ? n : 0);
    });
  });
}

module.exports = {
  DATA_DIR,
  CATALOG_FILE,
  ensureDataDir,
  loadCatalog,
  saveCatalog,
  searchFatwas,
  normalizeForSearch,
  inCategory,
  qpdfMerge,
  qpdfPageCount,
};
