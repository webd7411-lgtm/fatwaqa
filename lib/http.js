'use strict';

const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');

const USER_AGENT =
  'Mozilla/5.0 (Linux; Android 13) FatwaQA-Archiver/1.0 (personal offline copy)';

const HEADERS = {
  'User-Agent': USER_AGENT,
  'Accept-Language': 'ur,en;q=0.8',
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchText(url, { retries = 3, timeout = 45000 } = {}) {
  let lastError;
  for (let attempt = 1; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const res = await fetch(url, {
        headers: HEADERS,
        redirect: 'follow',
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) throw new Error(`HTTP ${res.status} (${url})`);
      return await res.text();
    } catch (err) {
      clearTimeout(timer);
      lastError = err;
      if (attempt < retries) await sleep(400 * attempt);
    }
  }
  throw lastError;
}

async function fetchBuffer(url, { retries = 3, timeout = 60000 } = {}) {
  let lastError;
  for (let attempt = 1; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const res = await fetch(url, {
        headers: HEADERS,
        redirect: 'follow',
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) throw new Error(`HTTP ${res.status} (${url})`);
      const buf = Buffer.from(await res.arrayBuffer());
      const expected = Number(res.headers.get('content-length') || 0);
      if (expected && buf.length !== expected) {
        throw new Error(`incomplete response ${buf.length}/${expected}`);
      }
      return buf;
    } catch (err) {
      clearTimeout(timer);
      lastError = err;
      if (attempt < retries) await sleep(600 * attempt);
    }
  }
  throw lastError;
}

/**
 * File ko disk par download karta hai aur content-length se verify karta hai.
 * Adhoori download ho to dobara koshish karta hai.
 */
async function downloadFile(url, dest, { retries = 4, timeout = 180000 } = {}) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  let lastError;
  for (let attempt = 1; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    const part = `${dest}.part`;
    try {
      const res = await fetch(url, {
        headers: HEADERS,
        redirect: 'follow',
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) {
        const err = new Error(`HTTP ${res.status} (${url})`);
        err.status = res.status;
        throw err;
      }

      const expected = Number(res.headers.get('content-length') || 0);
      await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(part));
      const size = fs.statSync(part).size;
      if (expected && size !== expected) {
        throw new Error(`incomplete download ${size}/${expected}`);
      }
      fs.renameSync(part, dest);
      return size;
    } catch (err) {
      clearTimeout(timer);
      lastError = err;
      try {
        fs.rmSync(part, { force: true });
      } catch (_) {
        /* ignore */
      }
      if (err.status && err.status >= 400 && err.status < 500 && err.status !== 429) {
        break;
      }
      if (attempt < retries) await sleep(800 * attempt);
    }
  }
  throw lastError;
}

async function contentLength(url) {
  try {
    const res = await fetch(url, {
      method: 'HEAD',
      headers: HEADERS,
      redirect: 'follow',
    });
    if (!res.ok) return 0;
    return Number(res.headers.get('content-length') || 0);
  } catch (_) {
    return 0;
  }
}

module.exports = { fetchText, fetchBuffer, downloadFile, contentLength, sleep, HEADERS };
