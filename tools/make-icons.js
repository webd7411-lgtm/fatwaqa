'use strict';

/**
 * App icons banata hai (public/icon-192.png, icon-512.png).
 * Chalane ke liye: node tools/make-icons.js
 */

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const OUT = path.join(__dirname, '..', 'public');

/* ---------------- PNG encoder ---------------- */

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/* ---------------- geometry helpers ---------------- */

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

function insideRoundRect(x, y, x0, y0, x1, y1, r) {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  const cx = x < x0 + r ? x0 + r : x > x1 - r ? x1 - r : x;
  const cy = y < y0 + r ? y0 + r : y > y1 - r ? y1 - r : y;
  if (cx === x || cy === y) return true;
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}

function insideTriangle(x, y, ax, ay, bx, by, cx, cy) {
  const s = (ax - cx) * (y - cy) - (ay - cy) * (x - cx);
  const t = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
  if (s < 0 !== t < 0 && s !== 0 && t !== 0) return false;
  const d = (cx - bx) * (y - by) - (cy - by) * (x - bx);
  return !((d < 0 !== s < 0 && d !== 0) || (d < 0 !== t < 0 && d !== 0));
}

function insideCircle(x, y, cx, cy, r) {
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}

function insideCapsule(x, y, ax, ay, bx, by, r) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 ? ((x - ax) * dx + (y - ay) * dy) / len2 : 0;
  t = clamp01(t);
  const px = ax + t * dx;
  const py = ay + t * dy;
  return (x - px) ** 2 + (y - py) ** 2 <= r * r;
}

/* ---------------- icon drawing ---------------- */

const TOP = [11, 88, 108];
const BOTTOM = [20, 120, 143];
const GREEN = [90, 154, 55];
const INK = [20, 120, 143];

function blend(dst, src, alpha) {
  dst[0] = dst[0] + (src[0] - dst[0]) * alpha;
  dst[1] = dst[1] + (src[1] - dst[1]) * alpha;
  dst[2] = dst[2] + (src[2] - dst[2]) * alpha;
  dst[3] = dst[3] + (1 - dst[3]) * alpha;
}

function shade(px, py, size) {
  const k = (px / size + py / size) / 2;
  return [
    TOP[0] + (BOTTOM[0] - TOP[0]) * k,
    TOP[1] + (BOTTOM[1] - TOP[1]) * k,
    TOP[2] + (BOTTOM[2] - TOP[2]) * k,
  ];
}

function render(size, ss = 3) {
  const out = Buffer.alloc(size * size * 4);
  const S = size;
  const unit = S / 512;

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const acc = [0, 0, 0, 0];
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const px = (x + (sx + 0.5) / ss) / unit;
          const py = (y + (sy + 0.5) / ss) / unit;
          const c = [0, 0, 0, 0];

          // background
          if (insideRoundRect(px, py, 0, 0, 512, 512, 112)) {
            const g = shade(px, py, 512);
            blend(c, g, 1);
          }

          // document (top-right corner cut)
          const inDoc =
            insideRoundRect(px, py, 144, 104, 368, 432, 24) &&
            !insideTriangle(px, py, 296, 104, 368, 104, 368, 176);
          if (inDoc) blend(c, [255, 255, 255], 1);

          // folded corner
          if (insideTriangle(px, py, 296, 104, 368, 176, 296, 176)) {
            blend(c, [207, 227, 232], 1);
          }

          // text lines
          if (insideRoundRect(px, py, 184, 224, 328, 240, 8)) blend(c, INK, 0.75);
          if (insideRoundRect(px, py, 184, 272, 328, 288, 8)) blend(c, INK, 0.55);
          if (insideRoundRect(px, py, 184, 320, 280, 336, 8)) blend(c, INK, 0.4);

          // green badge + check
          if (insideCircle(px, py, 352, 368, 64)) blend(c, GREEN, 1);
          if (insideCapsule(px, py, 322, 368, 344, 390, 9)) blend(c, [255, 255, 255], 1);
          if (insideCapsule(px, py, 344, 390, 384, 346, 9)) blend(c, [255, 255, 255], 1);

          acc[0] += c[0] * c[3];
          acc[1] += c[1] * c[3];
          acc[2] += c[2] * c[3];
          acc[3] += c[3];
        }
      }
      const n = ss * ss;
      const a = acc[3] / n;
      const i = (y * S + x) * 4;
      if (a > 0) {
        out[i] = Math.round(acc[0] / acc[3]);
        out[i + 1] = Math.round(acc[1] / acc[3]);
        out[i + 2] = Math.round(acc[2] / acc[3]);
      }
      out[i + 3] = Math.round(a * 255);
    }
  }
  return out;
}

for (const size of [192, 512]) {
  const rgba = render(size, size >= 512 ? 3 : 4);
  const file = path.join(OUT, `icon-${size}.png`);
  fs.writeFileSync(file, encodePng(size, size, rgba));
  console.log('likha:', file);
}
