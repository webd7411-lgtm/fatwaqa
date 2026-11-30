'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const { fetchText, downloadFile } = require('./http');
const { parseDetail, categoryFromUrl } = require('./site');
const {
  detectType,
  imageToPdf,
  normalizePdf,
  addPageNumbers,
  mergePdfs,
  pdfPageCount,
  PAGE_NUMBER_MARGIN,
} = require('./pdf');
const { DATA_DIR, loadCatalog } = require('./catalog');
const { buildFrontMatter } = require('./toc');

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
  const cached = !refresh ? cache[url] : null;
  if (cached && cached.download && cached.downloadNames) return cached;

  let html;
  try {
    html = await fetchText(url);
  } catch (err) {
    if (cached && cached.download) return cached;
    throw err;
  }
  const { title, downloads, downloadNames } = parseDetail(html);
  if (!downloads.length) {
    if (cached && cached.download) return cached;
    throw new Error('is fatwe me download link nahi mila');
  }
  const record = {
    title,
    download: downloads[0],
    downloads,
    downloadNames,
    at: new Date().toISOString(),
  };
  cache[url] = record;
  detailDirty += 1;
  saveDetailCache();
  return record;
}

function fileNameOf(url) {
  try {
    return decodeURIComponent(new URL(url).pathname.split('/').pop() || '');
  } catch (_) {
    return '';
  }
}

function withFileName(url, name) {
  try {
    const u = new URL(url);
    const dir = u.pathname.slice(0, u.pathname.lastIndexOf('/') + 1);
    u.pathname = dir + encodeURIComponent(name);
    u.search = '';
    u.hash = '';
    return u.toString();
  } catch (_) {
    return null;
  }
}

function swapPathDir(url) {
  try {
    const u = new URL(url);
    const swaps = [
      ['/images/fatawa/', '/pdf/fatawa/'],
      ['/pdf/fatawa/', '/images/fatawa/'],
      ['/images/fatwa/', '/pdf/fatwa/'],
      ['/pdf/fatwa/', '/images/fatwa/'],
      ['/pdf/fatawa/', '/pdf/fatwa/'],
      ['/pdf/fatwa/', '/pdf/fatawa/'],
    ];
    for (const [from, to] of swaps) {
      if (u.pathname.includes(from)) {
        u.pathname = u.pathname.replace(from, to);
        return u.toString();
      }
    }
    return null;
  } catch (_) {
    return null;
  }
}

function swapExt(url, ext) {
  try {
    const u = new URL(url);
    const next = u.pathname.replace(/\.[a-z0-9]{2,5}$/i, ext);
    if (next === u.pathname) return null;
    u.pathname = next;
    return u.toString();
  } catch (_) {
    return null;
  }
}

/**
 * Site par kabhi href purana/ghalat hota hai magar asal file `download`
 * attribute ke naam se mojood hoti hai. Yeh function mumkin variants banata hai.
 */
function downloadCandidates(record) {
  const urls = [];
  const add = (u) => {
    if (u && !urls.includes(u)) urls.push(u);
  };

  const downloads =
    record.downloads && record.downloads.length ? record.downloads : [record.download];
  const names = record.downloadNames || [];

  for (let i = 0; i < downloads.length; i += 1) {
    const url = downloads[i];
    if (!url) continue;
    const name = names[i] || '';
    add(url);

    const dirSwap = swapPathDir(url);
    if (dirSwap) add(dirSwap);

    for (const ext of ['.pdf', '.jpg', '.jpeg', '.png']) {
      const alt = swapExt(url, ext);
      if (alt) add(alt);
    }

    if (name) {
      add(withFileName(url, name));
      if (dirSwap) add(withFileName(dirSwap, name));

      const origName = fileNameOf(url);
      const prefix = (origName.match(/^([a-z]+-\d+-)/i) || [])[1] || '';
      const nameBase = name.replace(/\.[^.]+$/, '');
      const origExt = (origName.match(/\.[a-z0-9]{2,5}$/i) || ['.pdf'])[0];
      const variants = new Set();
      for (const base of [nameBase, prefix + nameBase]) {
        for (const ext of [origExt, '.pdf', '.jpg', '.jpeg', '.png']) {
          variants.add(base + ext);
        }
      }
      for (const variant of variants) add(withFileName(url, variant));
    }
  }

  return urls.slice(0, 18);
}

function sanitizeName(name, fallback = 'fatawa') {
  const cleaned = String(name || '')
    .replace(/[\\/:*?"<>|\n\r\t]+/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s-]+|[.\s-]+$/g, '')
    .slice(0, 120);
  return cleaned || fallback;
}

let categoryNames = null;

/**
 * Slug se Urdu category naam (catalog se). Na mile to slug hi wapas.
 */
function categoryName(slug) {
  if (!categoryNames) {
    categoryNames = new Map();
    const catalog = loadCatalog();
    if (catalog && Array.isArray(catalog.categories)) {
      for (const c of catalog.categories) {
        if (c.slug) categoryNames.set(c.slug, c.name);
        for (const sub of c.subcategories || []) {
          if (sub.slug) categoryNames.set(sub.slug, sub.name);
        }
      }
    }
  }
  return categoryNames.get(slug) || slug;
}

/**
 * Unwan waraq ka naam: ek hi category ho to uska Urdu naam, warna 'فتاویٰ'.
 */
function bookTitle(entries, mode, groupKey) {
  if (mode === 'per-category') return categoryName(groupKey);
  const cats = new Set(entries.map((e) => e.item.category).filter(Boolean));
  if (cats.size === 1) return categoryName([...cats][0]);
  return 'فتاویٰ';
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
    cover = true,
    toc = true,
    pageNumbers = true,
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
  const fallbacks = [];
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
      fallbacks: fallbacks.slice(-30),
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
      const pageCounts = new Array(group.items.length).fill(0);
      const titles = new Array(group.items.length).fill('');
      // Numbering on ho to upar thori jagah reserve karo, taake number
      // fatwe ke content se na takraye.
      const contentMargin = pageNumbers ? { top: PAGE_NUMBER_MARGIN } : undefined;
      let doneGroup = 0;

      report({ phase: 'downloading', group: group.key, groupIndex: gi, groupTotal: groups.length });

      await pool(group.items, concurrency, async (item, index) => {
        current = item.title || item.url;
        report({ group: group.key, groupIndex: gi, groupTotal: groups.length });
        try {
          const detail = await resolveDetail(item.url);
          const candidates = downloadCandidates(detail);

          let ext = '';
          try {
            const m = new URL(candidates[0] || detail.download).pathname.match(
              /(\.[a-z0-9]{2,5})$/i
            );
            if (m) ext = m[1].toLowerCase();
          } catch (_) {
            /* ignore */
          }

          const rawPath = path.join(groupDir, `${pad(index)}${ext || '.bin'}`);

          let size = 0;
          let lastDownloadError = null;
          for (const candidate of candidates) {
            try {
              size = await downloadFile(candidate, rawPath, { retries: 2, timeout: 120000 });
              break;
            } catch (err) {
              lastDownloadError = err;
            }
          }

          let pdfPath;
          if (!size) {
            // Source dead hai aur koi alternate nahi mila — is fatawa ko skip karna hai.
            throw new Error(
              `source file nahi mili (${lastDownloadError ? lastDownloadError.message : 'not found'})`
            );
          }

          bytesTotal += size;
          const type = await detectType(rawPath);
          if (type === 'pdf') {
            pdfPath = rawPath.endsWith('.pdf')
              ? rawPath
              : rawPath.replace(/\.[^.]+$/, '') + '.pdf';
            if (pdfPath !== rawPath) fs.renameSync(rawPath, pdfPath);

            if (uniform) {
              const normalized = pdfPath.replace(/\.pdf$/i, '') + '-a4.pdf';
              try {
                await normalizePdf(pdfPath, normalized, { margin: contentMargin });
                fs.rmSync(pdfPath, { force: true });
                pdfPath = normalized;
              } catch (_) {
                fs.rmSync(normalized, { force: true });
                // normalization fail ho to original PDF hi rahegi
              }
            }
          } else if (type === 'jpg' || type === 'png') {
            pdfPath = rawPath.replace(/\.[^.]+$/, '') + '.pdf';
            await imageToPdf(rawPath, pdfPath, type, { margin: contentMargin });
            fs.rmSync(rawPath, { force: true });
          } else {
            throw new Error(`file type support nahi (${type})`);
          }

          const pages = await pdfPageCount(pdfPath);
          if (!pages) throw new Error('PDF kharab ya khali hai');
          pdfPaths[index] = pdfPath;
          pageCounts[index] = pages;
          titles[index] = detail.title || item.title || '';
        } catch (err) {
          errors.push({ url: item.url, title: item.title, error: err.message });
        } finally {
          doneGroup += 1;
          doneTotal += 1;
          report({ group: group.key, groupIndex: gi, groupTotal: groups.length });
        }
      });

      // Sirf kamyab fatawa, tarteeb barqarar rakh kar.
      const entries = [];
      for (let i = 0; i < pdfPaths.length; i += 1) {
        if (!pdfPaths[i]) continue;
        entries.push({
          item: group.items[i],
          path: pdfPaths[i],
          pages: pageCounts[i] || 0,
          title: titles[i] || group.items[i].title || 'فتویٰ',
        });
      }
      if (!entries.length) {
        errors.push({ group: group.key, error: 'is group me koi PDF tayyar nahi hui' });
        continue;
      }

      // Har fatwe ka safha number (body hamesha 1 se shuru).
      let nextPage = 1;
      for (const entry of entries) {
        entry.startPage = nextPage;
        nextPage += entry.pages;
      }
      const bodyPages = nextPage - 1;

      // Page numbers body ki har file par alag stamp karo — poori PDF ek saath
      // memory me load karne ki zaroorat nahi.
      if (pageNumbers) {
        for (const entry of entries) {
          await addPageNumbers(entry.path, { start: entry.startPage });
        }
      }

      report({
        phase: 'merging',
        group: group.key,
        groupIndex: gi,
        groupTotal: groups.length,
        current: 'فہرست اور صفحہ نمبر تیار ہو رہے ہیں…',
      });

      // Shuru me unwan waraq + Urdu fehrist.
      let front = null;
      if (cover || toc) {
        front = await buildFrontMatter({
          outPath: path.join(groupDir, 'front-matter.pdf'),
          title: bookTitle(entries, mode, group.key),
          count: entries.length,
          entries: toc ? entries.map((e) => ({ title: e.title, page: e.startPage })) : [],
          cover,
          toc,
        });
      }

      const baseName =
        mode === 'per-category'
          ? sanitizeName(group.key, 'category')
          : sanitizeName(name, 'fatawa');
      const fileName = `${baseName}.pdf`;
      const outPath = path.join(outDir, `${baseName}${outputSuffix}.pdf`);

      const files = front ? [front.path, ...entries.map((e) => e.path)] : entries.map((e) => e.path);
      fs.rmSync(outPath, { force: true });
      await mergePdfs(files, outPath);

      const pages = await pdfPageCount(outPath);
      const expectedPages = bodyPages + (front ? front.pages : 0);
      if (pages && pages !== expectedPages) {
        throw new Error(
          `PDF ke pages ghalat hain (milay ${pages}, umeed ${expectedPages}) — ` +
            'fehrist ke page numbers is liye bharose ke qabil nahi.'
        );
      }

      const bytes = fs.statSync(outPath).size;
      outputs.push({
        name: fileName,
        path: outPath,
        pages,
        bytes,
        items: entries.length,
        category: mode === 'per-category' ? group.key : null,
        frontPages: front ? front.pages : 0,
        bodyPages,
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
    fallbacks,
    total: items.length,
    done: doneTotal,
    failed: errors.length,
    bytes: bytesTotal,
  };
  onProgress({ phase: outputs.length ? 'done' : 'error', ...result, current: '' });
  return result;
}

module.exports = { runJob, resolveDetail, sanitizeName, freeBytes, groupByCategory };
