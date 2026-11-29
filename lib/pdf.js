'use strict';

const fs = require('fs');
const {
  PDFDocument,
  degrees,
  pushGraphicsState,
  popGraphicsState,
  concatTransformationMatrix,
} = require('pdf-lib');

const A4_WIDTH = 595.28;
const A4_HEIGHT = 841.89;
const PAGE_MARGIN = 12;

function fitBox(contentWidth, contentHeight, margin = PAGE_MARGIN) {
  const maxWidth = A4_WIDTH - margin * 2;
  const maxHeight = A4_HEIGHT - margin * 2;
  const scale = Math.min(maxWidth / contentWidth, maxHeight / contentHeight);
  const width = contentWidth * scale;
  const height = contentHeight * scale;
  return {
    x: (A4_WIDTH - width) / 2,
    y: (A4_HEIGHT - height) / 2,
    width,
    height,
  };
}

async function detectType(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(16);
    const n = fs.readSync(fd, buf, 0, 16, 0);
    const head = buf.subarray(0, n);
    if (head.subarray(0, 4).toString('latin1') === '%PDF') return 'pdf';
    if (head[0] === 0xff && head[1] === 0xd8) return 'jpg';
    if (head[0] === 0x89 && head.subarray(1, 4).toString('latin1') === 'PNG') return 'png';
    if (head.subarray(0, 4).toString('latin1') === 'RIFF' && head.subarray(8, 12).toString('latin1') === 'WEBP') {
      return 'webp';
    }
    return 'unknown';
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Image ko A4 page par fit karta hai (aspect ratio barqarar, center).
 */
async function imageToPdf(src, dest, type) {
  const bytes = fs.readFileSync(src);
  const doc = await PDFDocument.create();

  let image;
  if (type === 'jpg') image = await doc.embedJpg(bytes);
  else if (type === 'png') image = await doc.embedPng(bytes);
  else throw new Error(`image type support nahi: ${type}`);

  const page = doc.addPage([A4_WIDTH, A4_HEIGHT]);
  const box = fitBox(image.width, image.height);
  page.drawImage(image, box);

  fs.writeFileSync(dest, await doc.save());
  return dest;
}

function normalizeAngle(angle) {
  return ((Number(angle) % 360) + 360) % 360;
}

/**
 * Page ke content ko usi page par scale/translate/rotate kar ke A4 me fit karta hai.
 * Content copy nahi hota, is liye file ka size taqreeban wahi rehta hai.
 */
function transformPageToA4(page, doc) {
  const media = page.getMediaBox();
  const rotation = normalizeAngle(page.getRotation().angle);
  const rotated = rotation === 90 || rotation === 270;

  const displayWidth = rotated ? media.height : media.width;
  const displayHeight = rotated ? media.width : media.height;
  if (!(displayWidth > 0) || !(displayHeight > 0)) {
    throw new Error('page ka size theek nahi');
  }

  const maxWidth = A4_WIDTH - PAGE_MARGIN * 2;
  const maxHeight = A4_HEIGHT - PAGE_MARGIN * 2;
  const scale = Math.min(maxWidth / displayWidth, maxHeight / displayHeight);
  const offsetX = (A4_WIDTH - displayWidth * scale) / 2;
  const offsetY = (A4_HEIGHT - displayHeight * scale) / 2;

  const { x: mx, y: my, width: w, height: h } = media;

  // [a b c d e f]: x' = a*x + c*y + e,  y' = b*x + d*y + f
  let a;
  let b;
  let c;
  let d;
  let e;
  let f;
  if (rotation === 0) {
    a = scale; b = 0; c = 0; d = scale;
    e = offsetX - scale * mx;
    f = offsetY - scale * my;
  } else if (rotation === 90) {
    a = 0; b = -scale; c = scale; d = 0;
    e = offsetX - scale * my;
    f = offsetY + scale * (w + mx);
  } else if (rotation === 180) {
    a = -scale; b = 0; c = 0; d = -scale;
    e = offsetX + scale * (w + mx);
    f = offsetY + scale * (h + my);
  } else {
    a = 0; b = scale; c = -scale; d = 0;
    e = offsetX + scale * (h + my);
    f = offsetY - scale * mx;
  }

  page.node.normalize();
  page.getContentStream();
  const start = page.createContentStream(
    pushGraphicsState(),
    concatTransformationMatrix(a, b, c, d, e, f),
  );
  const end = page.createContentStream(popGraphicsState());
  page.node.wrapContentStreams(doc.context.register(start), doc.context.register(end));

  page.setMediaBox(0, 0, A4_WIDTH, A4_HEIGHT);
  if (rotation !== 0) page.setRotation(degrees(0));
}

/**
 * Kisi bhi PDF ke tamam pages ko A4 page par fit karta hai.
 * Content ko dobara embed nahi karta, is liye size barhta nahi.
 */
async function normalizePdf(src, dest) {
  const bytes = fs.readFileSync(src);
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  const pages = doc.getPages();
  if (!pages.length) throw new Error('PDF me koi page nahi');

  for (const page of pages) {
    transformPageToA4(page, doc);
  }

  fs.writeFileSync(dest, await doc.save());
  return dest;
}

function isPdfFile(file) {
  try {
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(4);
    fs.readSync(fd, buf, 0, 4);
    fs.closeSync(fd);
    return buf.toString('latin1') === '%PDF';
  } catch (_) {
    return false;
  }
}

module.exports = {
  detectType,
  imageToPdf,
  normalizePdf,
  isPdfFile,
  fitBox,
  A4_WIDTH,
  A4_HEIGHT,
  PAGE_MARGIN,
};
