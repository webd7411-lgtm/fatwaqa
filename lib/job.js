'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const { fetchText, downloadFile } = require('./http');
const { parseDetail, categoryFromUrl } = require('./site');
const { detectType, imageToPdf, normalizePdf } = require('./pdf');
const { qpdfMerge, qpdfPageCount, DATA_DIR } = require('./catalog');

const DETAIL_CACHE = path.join(DATA_DIR, 'details.json');
const AVG_ITEM_BYTES = 1.15 * 1024 * 1024; // site ke sample ki average

let detailCache = null;
let detailDirty = 0;

function getDetailCache() {
  if (!detailCache) {
    try {
      detailCache = JSON.parse(fs.readFileSync(DETAIL_CACHE, 'utf8'));
    } catch (_) {
      detailCache = {};
    }
  }
  return detailCache;
}

function saveDetailCache(force = false) {
  if (!detailCache) return;
  if (!force && detailDirty < 25) return;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${DETAIL_CACHE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(detailCache));
  fs.renameSync(tmp, DETAIL_CACHE);
  detailDirty = 0;
}

async function resolveDetail(url, { refresh = false } = {}) {
  const cache = getDetailCache();
  if (!refresh && cache[url] && cache[url].download) return cache[url];

  const html = await fetchText(url);
  const { title, downloads } = parseDetail(html);
  if (!downloads.length) {
    throw new Error('is fatwe me download link nahi mila');
  }
  const record = {
    title,
    download: downloads[0],
    downloads,
    at: new Date().toISOString(),
  };
  cache[url] = record;
  detailDirty += 1;
  saveDetailCache();
  return record;
}

function sanitizeName(name, fallback = 'fatawa') {
  const cleaned = String(name || '')
    .replace(/[\\/:*?"<>|\n\r\t]+/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s-]+|[.\s-]+$/g, '')
    .slice(0, 120);
  return cleaned || fallback;
}

function groupByCategory(items) {
  const map = new Map();
  for (const item of items) {
    const cat = item.category || categoryFromUrl(item.url) || 'mutafariq';
    if (!map.has(cat)) map.set(cat, []);
    map.get(cat).push(item);
  }
  return [...map.entries()].map(([key, list]) => ({ key, items: list }));
}

function freeBytes(dir) {
  try {
    const st = fs.statfsSync(dir);
    return Number(st.bavail) * Number(st.bsize);
  } catch (_) {
    return null;
  }
}

function ensureSpace(dir, count, force) {
  if (force) return;
  const free = freeBytes(dir);
  if (free === null) return;
  // temp files + final PDF = taqreeban 2.2 guna
  const needed = Math.round(count * AVG_ITEM_BYTES * 2.2) + 15 * 1024 * 1024;
  if (free < needed) {
    const fmt = (n) => `${(n / 1024 / 1024).toFixed(0)} MB`;
    throw new Error(
      `Jagah kam hai: ${count} fatwon ke liye taqreeban ${fmt(needed)} chahiye, ` +
        `magar sirf ${fmt(free)} free hai. Chhoti selection karein ya --force istemal karein.`
    );
  }
}

async function pool(list, limit, worker) {
  let next = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, list.length)) }, async () => {
    while (true) {
      const index = next++;
      if (index >= list.length) return;
      await worker(list[index], index);
    }
  });
  await Promise.all(workers);
}

function pad(n, width = 5) {
  return String(n).padStart(width, '0');
}

/**
 * items: [{url, title, category}]
 */
async function runJob(options) {
  const {
    items,
    mode = 'single',
    name = 'fatawa',
    outDir,
    concurrency = 3,
    force = false,
    keepTemp = false,
    uniform = true,
    outputSuffix = '',
    onProgress = () => {},
    jobId = crypto.randomBytes(6).toString('hex'),
  } = options;

  if (!Array.isArray(items) || !items.length) throw new Error('koi fatwa select nahi hua');
  if (!outDir) throw new Error('outDir zaroori hai');

  fs.mkdirSync(outDir, { recursive: true });
  const workRoot = path.join(DATA_DIR, 'tmp', jobId);
  fs.mkdirSync(workRoot, { recursive: true });

  const groups =
    mode === 'per-category'
      ? groupByCategory(items)
      : [{ key: sanitizeName(name, 'fatawa'), items }];

  const outputs = [];
  const errors = [];
  let doneTotal = 0;
  let bytesTotal = 0;
  let current = '';

  const report = (extra = {}) => {
    onProgress({
      phase: 'downloading',
      total: items.length,
      done: doneTotal,
      failed: errors.length,
      bytes: bytesTotal,
      current,
      outputs,
      errors: errors.slice(-30),
      ...extra,
    });
  };

  try {
    for (let gi = 0; gi < groups.length; gi++) {
      const group = groups[gi];
      try {
        ensureSpace(outDir, group.items.length, force);
      } catch (err) {
        if (mode === 'per-category') {
          errors.push({ group: group.key, error: err.message });
          doneTotal += group.items.length;
          continue;
        }
        throw err;
      }

      const groupDir = path.join(workRoot, `${pad(gi, 2)}-${sanitizeName(group.key, 'group')}`);
      fs.mkdirSync(groupDir, { recursive: true });

      const pdfPaths = new Array(group.items.length).fill(null);
      let doneGroup = 0;

      report({ phase: 'downloading', group: group.key, groupIndex: gi, groupTotal: groups.length });

      await pool(group.items, concurrency, async (item, index) => {
        current = item.title || item.url;
        report({ group: group.key, groupIndex: gi, groupTotal: groups.length });
        try {
          const detail = await resolveDetail(item.url);
          const downloadUrl = detail.download;

          let ext = '';
          try {
            const m = new URL(downloadUrl).pathname.match(/(\.[a-z0-9]{2,5})$/i);
            if (m) ext = m[1].toLowerCase();
          } catch (_) {
            /* ignore */
          }

          const rawPath = path.join(groupDir, `${pad(index)}${ext || '.bin'}`);
          const size = await downloadFile(downloadUrl, rawPath);
          bytesTotal += size;

          const type = await detectType(rawPath);
          let pdfPath;
          if (type === 'pdf') {
            pdfPath = rawPath.endsWith('.pdf') ? rawPath : rawPath.replace(/\.[^.]+$/, '') + '.pdf';
            if (pdfPath !== rawPath) fs.renameSync(rawPath, pdfPath);

            if (uniform) {
              const normalized = pdfPath.replace(/\.pdf$/i, '') + '-a4.pdf';
              try {
                await normalizePdf(pdfPath, normalized);
                fs.rmSync(pdfPath, { force: true });
                pdfPath = normalized;
              } catch (_) {
                fs.rmSync(normalized, { force: true });
                // normalization fail ho to original PDF hi rahegi
              }
            }
          } else if (type === 'jpg' || type === 'png') {
            pdfPath = rawPath.replace(/\.[^.]+$/, '') + '.pdf';
            await imageToPdf(rawPath, pdfPath, type);
            fs.rmSync(rawPath, { force: true });
          } else {
            throw new Error(`file type support nahi (${type})`);
          }

          const pages = await qpdfPageCount(pdfPath);
          if (!pages) throw new Error('PDF kharab ya khali hai');
          pdfPaths[index] = pdfPath;
        } catch (err) {
          errors.push({ url: item.url, title: item.title, error: err.message });
        } finally {
          doneGroup += 1;
          doneTotal += 1;
          report({ group: group.key, groupIndex: gi, groupTotal: groups.length });
        }
      });

      const valid = pdfPaths.filter(Boolean);
      if (!valid.length) {
        errors.push({ group: group.key, error: 'is group me koi PDF tayyar nahi hui' });
        continue;
      }

      report({ phase: 'merging', group: group.key, groupIndex: gi, groupTotal: groups.length });

      const baseName =
        mode === 'per-category'
          ? sanitizeName(group.key, 'category')
          : sanitizeName(name, 'fatawa');
      const fileName = `${baseName}.pdf`;
      const outPath = path.join(outDir, `${baseName}${outputSuffix}.pdf`);

      fs.rmSync(outPath, { force: true });
      await qpdfMerge(valid, outPath);
      const pages = await qpdfPageCount(outPath);
      const bytes = fs.statSync(outPath).size;
      outputs.push({
        name: fileName,
        path: outPath,
        pages,
        bytes,
        items: valid.length,
        category: mode === 'per-category' ? group.key : null,
      });

      if (!keepTemp) fs.rmSync(groupDir, { recursive: true, force: true });
    }
  } finally {
    saveDetailCache(true);
    if (!keepTemp) {
      try {
        fs.rmSync(workRoot, { recursive: true, force: true });
      } catch (_) {
        /* ignore */
      }
    }
  }

  const result = {
    outputs,
    errors,
    total: items.length,
    done: doneTotal,
    failed: errors.length,
    bytes: bytesTotal,
  };
  onProgress({ phase: outputs.length ? 'done' : 'error', ...result, current: '' });
  return result;
}

module.exports = { runJob, resolveDetail, sanitizeName, freeBytes, groupByCategory };
