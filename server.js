'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { pipeline } = require('stream');

const { loadCatalog, ensureDataDir } = require('./lib/catalog');
const { runJob, resolveDetail, freeBytes } = require('./lib/job');
const { isFatwaUrl, normalizeUrl, categoryFromUrl } = require('./lib/site');

const PUBLIC_DIR = path.join(__dirname, 'public');
const OUTPUT_DIR = path.join(__dirname, 'output');

const jobs = new Map();

// Jo PDF download nahi hui, woh bhi itne ghante baad khud delete ho jaye
const OUTPUT_TTL_HOURS = Math.max(1, Number(process.env.OUTPUT_TTL_HOURS) || 24);

function cleanupOldOutputs() {
  fs.readdir(OUTPUT_DIR, { withFileTypes: true }, (err, entries) => {
    if (err) return;
    const now = Date.now();
    const ttl = OUTPUT_TTL_HOURS * 3600 * 1000;
    for (const entry of entries) {
      if (!entry.isFile() || !/\.pdf$/i.test(entry.name)) continue;
      const filePath = path.join(OUTPUT_DIR, entry.name);
      fs.stat(filePath, (statErr, stat) => {
        if (statErr || !stat.isFile()) return;
        if (now - stat.mtimeMs > ttl) fs.rm(filePath, { force: true }, () => {});
      });
    }
  });
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.pdf': 'application/pdf',
};

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readBody(req, limit = 16 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('request body bohat bara hai'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch (err) {
        reject(new Error('JSON ghalat hai'));
      }
    });
    req.on('error', reject);
  });
}

function serveStatic(res, filePath) {
  const resolved = path.resolve(filePath);
  if (!resolved.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  fs.readFile(resolved, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Not found');
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(resolved).toLowerCase()] || 'application/octet-stream',
      'Content-Length': data.length,
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  });
}

function serveFile(res, filePath, downloadName, onDone) {
  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) return sendGone(res);
    res.writeHead(200, {
      'Content-Type': 'application/pdf',
      'Content-Length': stat.size,
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(downloadName)}`,
      'Cache-Control': 'no-store',
    });
    pipeline(fs.createReadStream(filePath), res, (pipeErr) => {
      // sirf mukammal download par delete — adhoori/aborted download par file bachi rahe
      if (!pipeErr && typeof onDone === 'function') onDone();
    });
  });
}

function sendGone(res) {
  const body = `<!doctype html>
<html lang="ur" dir="rtl"><head><meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>فائل دستیاب نہیں</title>
<style>
  body{margin:0;min-height:100dvh;display:grid;place-items:center;background:#f2f6f4;color:#1c2b2a;
    font-family:"Jameel Noori Nastaleeq","Noto Nastaliq Urdu","Segoe UI",Tahoma,sans-serif;line-height:1.9}
  .box{max-width:420px;margin:20px;padding:26px 22px;background:#fff;border:1px solid #dbe6e1;
    border-radius:16px;box-shadow:0 6px 24px rgba(11,88,108,.08);text-align:center}
  h1{margin:0 0 8px;font-size:20px;color:#0b586c}
  p{margin:0 0 14px;font-size:15px;color:#4d625e}
  a{display:inline-block;background:#447a29;color:#fff;text-decoration:none;
    padding:10px 22px;border-radius:12px;font-weight:700}
</style></head>
<body><div class="box">
  <h1>یہ فائل اب موجود نہیں</h1>
  <p>ڈاؤن لوڈ مکمل ہونے کے بعد فائل سرور (app data) سے حذف ہو جاتی ہے۔</p>
  <p>دوبارہ PDF بنانے کے لیے ایپ کھولیں۔</p>
  <a href="/">ایپ کھولیں</a>
</div></body></html>`;
  res.writeHead(410, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function createJob({
  urls,
  items: selectedItems = null,
  mode,
  name,
  catalog,
  uniform = true,
  cover = true,
  toc = true,
  pageNumbers = true,
}) {
  const byUrl = new Map();
  if (catalog) for (const f of catalog.fatwas) byUrl.set(f.url, f);

  const seenUrls = new Set();
  const selectedByUrl = new Map();
  if (Array.isArray(selectedItems)) {
    for (const s of selectedItems) {
      if (s && s.url) selectedByUrl.set(normalizeUrl(s.url), s);
    }
  }

  const items = [];
  for (const raw of urls) {
    const url = normalizeUrl(raw);
    if (seenUrls.has(url)) continue;
    seenUrls.add(url);
    const known = byUrl.get(url);
    const selected = selectedByUrl.get(url);
    items.push({
      url,
      title: (selected && selected.title) || (known && known.title) || '',
      category:
        (selected && selected.category) ||
        (known && known.category) ||
        categoryFromUrl(url),
    });
  }

  const id = `${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
  const job = {
    id,
    status: 'running',
    phase: 'starting',
    total: items.length,
    done: 0,
    failed: 0,
    bytes: 0,
    current: '',
    outputs: [],
    errors: [],
    mode,
    name,
    startedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  jobs.set(id, job);

  runJob({
    jobId: id,
    items,
    mode,
    name,
    uniform,
    cover,
    toc,
    pageNumbers,
    outputSuffix: `-${id.split('-').pop()}`,
    outDir: OUTPUT_DIR,
    concurrency: 3,
    onProgress: (p) => {
      Object.assign(job, p, { updatedAt: new Date().toISOString() });
    },
  })
    .then((result) => {
      job.status = 'done';
      job.phase = 'done';
      job.outputs = result.outputs;
      job.errors = result.errors;
      job.fallbacks = result.fallbacks || [];
      job.failed = result.errors.length;
      job.done = result.done;
      job.bytes = result.bytes;
      job.updatedAt = new Date().toISOString();
    })
    .catch((err) => {
      job.status = 'error';
      job.phase = 'error';
      job.error = err.message;
      job.updatedAt = new Date().toISOString();
    });

  return job;
}

function publicJob(job) {
  return {
    id: job.id,
    status: job.status,
    phase: job.phase,
    total: job.total,
    done: job.done,
    failed: job.failed,
    bytes: job.bytes,
    current: job.current,
    outputs: (job.outputs || []).map((o, index) => ({
      index,
      name: o.name,
      pages: o.pages,
      bytes: o.bytes,
      items: o.items,
      category: o.category,
      url: `/api/jobs/${job.id}/download/${index}`,
      downloaded: Boolean(o.downloaded) || !fs.existsSync(o.path),
    })),
    errors: (job.errors || []).slice(-20),
    fallbacks: (job.fallbacks || []).slice(-20),
    error: job.error,
    startedAt: job.startedAt,
    updatedAt: job.updatedAt,
  };
}

async function handler(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const pathname = decodeURIComponent(url.pathname);

  if (pathname === '/' || pathname === '/index.html') {
    return serveStatic(res, path.join(PUBLIC_DIR, 'index.html'));
  }
  if (pathname.startsWith('/static/')) {
    return serveStatic(res, path.join(PUBLIC_DIR, pathname.slice('/static/'.length)));
  }
  if (pathname === '/app.js' || pathname === '/style.css') {
    return serveStatic(res, path.join(PUBLIC_DIR, pathname.slice(1)));
  }
  if (req.method === 'GET' && !pathname.startsWith('/api/')) {
    // manifest, service worker, icons waghaira
    return serveStatic(res, path.join(PUBLIC_DIR, pathname));
  }

  if (pathname === '/api/status' && req.method === 'GET') {
    const catalog = loadCatalog();
    return sendJson(res, 200, {
      ok: true,
      catalog: catalog
        ? {
            builtAt: catalog.builtAt,
            total: catalog.total,
            categories: catalog.categories.length,
          }
        : null,
      freeBytes: freeBytes(OUTPUT_DIR),
    });
  }

  if (pathname === '/api/catalog' && req.method === 'GET') {
    const catalog = loadCatalog();
    if (!catalog) {
      return sendJson(res, 404, {
        ok: false,
        error: 'Catalog nahi bana. Terminal me chalayein: node cli.js catalog',
      });
    }
    return sendJson(res, 200, catalog);
  }

  if (pathname === '/api/fatwa' && req.method === 'GET') {
    const target = normalizeUrl(url.searchParams.get('url') || '');
    if (!isFatwaUrl(target)) {
      return sendJson(res, 400, { ok: false, error: 'Ghalat fatwa URL' });
    }
    try {
      const detail = await resolveDetail(target);
      return sendJson(res, 200, {
        ok: true,
        url: target,
        title: detail.title,
        download: detail.download,
        category: categoryFromUrl(target),
      });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err.message });
    }
  }

  if (pathname === '/api/jobs' && req.method === 'POST') {
    let body;
    try {
      body = await readBody(req);
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
    const urls = Array.isArray(body.urls) ? body.urls.map(normalizeUrl) : [];
    if (!urls.length) return sendJson(res, 400, { ok: false, error: 'Koi fatwa select nahi hua' });
    const invalid = urls.find((u) => !isFatwaUrl(u));
    if (invalid) return sendJson(res, 400, { ok: false, error: `Ghalat URL: ${invalid}` });

    const mode = body.mode === 'per-category' ? 'per-category' : 'single';
    const name = String(body.name || 'fatawa').trim() || 'fatawa';
    const uniform = body.uniform !== false;
    const cover = body.cover !== false;
    const toc = body.toc !== false;
    const pageNumbers = body.pageNumbers !== false;
    const catalog = loadCatalog();
    const job = createJob({
      urls,
      items: Array.isArray(body.items) ? body.items : null,
      mode,
      name,
      catalog,
      uniform,
      cover,
      toc,
      pageNumbers,
    });
    return sendJson(res, 200, { ok: true, job: publicJob(job) });
  }

  if (pathname === '/api/pending' && req.method === 'GET') {
    const ttl = OUTPUT_TTL_HOURS * 3600 * 1000;
    const now = Date.now();
    const items = [];
    for (const job of jobs.values()) {
      const outputs = job.outputs || [];
      outputs.forEach((o, index) => {
        const downloaded = Boolean(o.downloaded) || !fs.existsSync(o.path);
        if (downloaded) return;
        let mtime;
        try {
          mtime = fs.statSync(o.path).mtimeMs;
        } catch (_) {
          return;
        }
        items.push({
          jobId: job.id,
          index,
          name: o.name,
          pages: o.pages,
          bytes: o.bytes,
          items: o.items,
          category: o.category,
          url: `/api/jobs/${job.id}/download/${index}`,
          expiresAt: new Date(mtime + ttl).toISOString(),
          remainingMs: Math.max(0, mtime + ttl - now),
        });
      });
    }
    return sendJson(res, 200, { ok: true, items });
  }

  const jobMatch = pathname.match(/^\/api\/jobs\/([^/]+)$/);
  if (jobMatch && req.method === 'GET') {
    const job = jobs.get(jobMatch[1]);
    if (!job) return sendJson(res, 404, { ok: false, error: 'Job nahi mila' });
    return sendJson(res, 200, { ok: true, job: publicJob(job) });
  }

  const fileMatch = pathname.match(/^\/api\/jobs\/([^/]+)\/download\/(\d+)$/);
  if (fileMatch && req.method === 'GET') {
    const job = jobs.get(fileMatch[1]);
    const output = job && job.outputs[Number(fileMatch[2])];
    if (!output) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('File nahi mili');
    }
    return serveFile(res, output.path, output.name, () => {
      output.downloaded = true;
      fs.rm(output.path, { force: true }, () => {});
    });
  }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Not found');
}

/**
 * PORT numeric ho to TCP port, warna Passenger/cPanel ka unix socket path.
 */
function resolveListen(portRaw, hostRaw) {
  const raw = portRaw === undefined || portRaw === null || portRaw === '' ? 8080 : portRaw;
  if (typeof raw === 'number' || /^\d+$/.test(String(raw))) {
    return { port: Number(raw), host: hostRaw || '127.0.0.1' };
  }
  return { socketPath: String(raw) };
}

function startServer({ port = 8080, host = '127.0.0.1' } = {}) {
  ensureDataDir();
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });

  cleanupOldOutputs();
  setInterval(cleanupOldOutputs, 6 * 3600 * 1000).unref();

  const server = http.createServer((req, res) => {
    handler(req, res).catch((err) => {
      if (!res.headersSent) sendJson(res, 500, { ok: false, error: err.message });
      else res.end();
    });
  });

  const target = resolveListen(port, host);

  return new Promise((resolve) => {
    const done = () => {
      const where = target.socketPath ? `socket ${target.socketPath}` : `http://${target.host}:${target.port}`;
      console.log(`FatwaQA Archiver chal raha hai: ${where}`);
      if (!target.socketPath) console.log('Band karne ke liye Ctrl+C dabayein.');
      resolve(server);
    };

    if (target.socketPath) server.listen(target.socketPath, done);
    else server.listen(target.port, target.host, done);
  });
}

if (require.main === module) {
  process.on('uncaughtException', (err) => {
    console.error('uncaughtException:', err);
  });
  process.on('unhandledRejection', (err) => {
    console.error('unhandledRejection:', err);
  });

  startServer({
    port: process.env.PORT || 8080,
    host: process.env.HOST || '127.0.0.1',
  });
}

module.exports = { startServer, resolveListen };
