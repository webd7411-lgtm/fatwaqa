'use strict';

const fs = require('fs');
const path = require('path');
const { execFile, execFileSync } = require('child_process');
const {
  PDFDocument,
  StandardFonts,
  degrees,
  rgb,
  pushGraphicsState,
  popGraphicsState,
  concatTransformationMatrix,
} = require('pdf-lib');

const A4_WIDTH = 595.28;
const A4_HEIGHT = 841.89;
const PAGE_MARGIN = 12;
// Page number ke liye upar thori jagah chhorte hain, warna number content
// ke qareeb aa kar ganda lagta hai.
const PAGE_NUMBER_MARGIN = 34;

// ek waqt mein kitni PDFs memory mein load hongi (kam RAM wale hosting ke liye)
const MERGE_BATCH = 6;

let qpdfChecked = false;
let qpdfOk = false;

/**
 * qpdf mojood hai ya nahi. Shared hosting (cPanel) par aksar nahi hota,
 * us surat mein pdf-lib se merge hota hai — result wahi, sirf thora slow.
 */
function hasQpdf() {
  if (qpdfChecked) return qpdfOk;
  qpdfChecked = true;
  try {
    execFileSync('qpdf', ['--version'], { stdio: 'ignore' });
    qpdfOk = true;
  } catch (_) {
    qpdfOk = false;
  }
  return qpdfOk;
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

async function mergeBatch(files, outFile) {
  const out = await PDFDocument.create();
  for (const file of files) {
    const src = await PDFDocument.load(fs.readFileSync(file), {
      ignoreEncryption: true,
      updateMetadata: false,
    });
    const copied = await out.copyPages(src, src.getPageIndices());
    for (const page of copied) out.addPage(page);
  }
  fs.writeFileSync(outFile, await out.save());
  return outFile;
}

/**
 * pdf-lib se merge — bari tadaad ke liye batches mein, taake RAM bharti na ho.
 */
async function mergeWithPdfLib(files, outFile) {
  const tmpFiles = [];
  const tmpDir = path.dirname(outFile);
  let current = files.slice();
  let round = 0;

  try {
    while (current.length > MERGE_BATCH) {
      const next = [];
      for (let i = 0; i < current.length; i += MERGE_BATCH) {
        const chunk = current.slice(i, i + MERGE_BATCH);
        if (chunk.length === 1) {
          next.push(chunk[0]);
          continue;
        }
        const tmp = path.join(tmpDir, `.merge-${process.pid}-${round}-${i}.pdf`);
        await mergeBatch(chunk, tmp);
        tmpFiles.push(tmp);
        next.push(tmp);
      }
      current = next;
      round += 1;
    }

    await mergeBatch(current, outFile);
    return outFile;
  } finally {
    for (const tmp of tmpFiles) {
      try {
        fs.rmSync(tmp, { force: true });
      } catch (_) {
        /* ignore */
      }
    }
  }
}

/**
 * PDFs ko ek file mein jorta hai. qpdf ho to qpdf, warna pdf-lib.
 */
async function mergePdfs(files, outFile) {
  if (!files.length) throw new Error('merge ke liye koi PDF nahi mili');
  if (hasQpdf()) return qpdfMerge(files, outFile);
  return mergeWithPdfLib(files, outFile);
}

/**
 * PDF ke pages ki tadaad.
 */
async function pdfPageCount(file) {
  if (hasQpdf()) {
    const n = await new Promise((resolve) => {
      execFile('qpdf', ['--show-npages', file], (err, stdout) => {
        if (err) return resolve(0);
        const value = Number(String(stdout).trim());
        resolve(Number.isFinite(value) ? value : 0);
      });
    });
    if (n) return n;
  }
  try {
    const doc = await PDFDocument.load(fs.readFileSync(file), {
      ignoreEncryption: true,
      updateMetadata: false,
    });
    return doc.getPageCount();
  } catch (_) {
    return 0;
  }
}

/**
 * Margin number ya {top,right,bottom,left} object ho sakta hai.
 */
function normalizeMargins(margin) {
  if (margin == null) {
    return { top: PAGE_MARGIN, right: PAGE_MARGIN, bottom: PAGE_MARGIN, left: PAGE_MARGIN };
  }
  if (typeof margin === 'number') {
    return { top: margin, right: margin, bottom: margin, left: margin };
  }
  return {
    top: margin.top ?? PAGE_MARGIN,
    right: margin.right ?? PAGE_MARGIN,
    bottom: margin.bottom ?? PAGE_MARGIN,
    left: margin.left ?? PAGE_MARGIN,
  };
}

function fitBox(contentWidth, contentHeight, margin) {
  const m = normalizeMargins(margin);
  const maxWidth = A4_WIDTH - m.left - m.right;
  const maxHeight = A4_HEIGHT - m.top - m.bottom;
  const scale = Math.min(maxWidth / contentWidth, maxHeight / contentHeight);
  const width = contentWidth * scale;
  const height = contentHeight * scale;
  return {
    x: m.left + (maxWidth - width) / 2,
    y: m.bottom + (maxHeight - height) / 2,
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
async function imageToPdf(src, dest, type, { margin } = {}) {
  const bytes = fs.readFileSync(src);
  const doc = await PDFDocument.create();

  let image;
  if (type === 'jpg') image = await doc.embedJpg(bytes);
  else if (type === 'png') image = await doc.embedPng(bytes);
  else throw new Error(`image type support nahi: ${type}`);

  const page = doc.addPage([A4_WIDTH, A4_HEIGHT]);
  page.setMediaBox(0, 0, A4_WIDTH, A4_HEIGHT);
  page.setCropBox(0, 0, A4_WIDTH, A4_HEIGHT);
  const box = fitBox(image.width, image.height, margin);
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
function transformPageToA4(page, doc, margin) {
  const media = page.getMediaBox();
  const rotation = normalizeAngle(page.getRotation().angle);
  const rotated = rotation === 90 || rotation === 270;

  const displayWidth = rotated ? media.height : media.width;
  const displayHeight = rotated ? media.width : media.height;
  if (!(displayWidth > 0) || !(displayHeight > 0)) {
    throw new Error('page ka size theek nahi');
  }

  const m = normalizeMargins(margin);
  const maxWidth = A4_WIDTH - m.left - m.right;
  const maxHeight = A4_HEIGHT - m.top - m.bottom;
  const scale = Math.min(maxWidth / displayWidth, maxHeight / displayHeight);
  const offsetX = m.left + (maxWidth - displayWidth * scale) / 2;
  const offsetY = m.bottom + (maxHeight - displayHeight * scale) / 2;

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
  // CropBox (aur baqi boxes) bhi A4 par set karna zaroori hai. Warna viewer
  // purana CropBox (A5 / Letter) istemal karta hai aur page adha ya alag size
  // ka dikhta hai — MediaBox badalne se CropBox khud nahi badalta.
  page.setCropBox(0, 0, A4_WIDTH, A4_HEIGHT);
  if (page.node.BleedBox()) page.setBleedBox(0, 0, A4_WIDTH, A4_HEIGHT);
  if (page.node.TrimBox()) page.setTrimBox(0, 0, A4_WIDTH, A4_HEIGHT);
  if (page.node.ArtBox()) page.setArtBox(0, 0, A4_WIDTH, A4_HEIGHT);
  if (rotation !== 0) page.setRotation(degrees(0));
}

/**
 * Kisi bhi PDF ke tamam pages ko A4 page par fit karta hai.
 * Content ko dobara embed nahi karta, is liye size barhta nahi.
 */
async function normalizePdf(src, dest, { margin } = {}) {
  const bytes = fs.readFileSync(src);
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  const pages = doc.getPages();
  if (!pages.length) throw new Error('PDF me koi page nahi');

  for (const page of pages) {
    transformPageToA4(page, doc, margin);
  }

  fs.writeFileSync(dest, await doc.save());
  return dest;
}

// Page number ka box color — app teal.
const NUMBER_ACCENT = rgb(0.043, 0.345, 0.424); // #0b586c

/**
 * Kisi (A4) PDF ke har page par UPAR beech me chote box me safha number
 * likhta hai (Latin digits). File wahin update ho jati hai.
 *
 * @param {string} file
 * @param {object} opts
 * @param {number} opts.start    pehla page number (default 1)
 * @param {number} opts.size     font size (default 11)
 * @param {number} opts.reserve  upar reserve ki gayi jagah (box isi ke andar)
 */
async function addPageNumbers(file, { start = 1, size = 11, reserve = PAGE_NUMBER_MARGIN } = {}) {
  const bytes = fs.readFileSync(file);
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const pages = doc.getPages();

  const boxH = size + 8; // chhota box
  const padX = 6;

  pages.forEach((page, index) => {
    const label = String(start + index);
    const textWidth = font.widthOfTextAtSize(label, size);
    const boxW = Math.max(26, textWidth + padX * 2);
    const pageWidth = page.getWidth();
    const pageHeight = page.getHeight();
    const x = (pageWidth - boxW) / 2;
    const y = pageHeight - reserve + 2; // reserved strip ke andar

    page.drawRectangle({
      x,
      y,
      width: boxW,
      height: boxH,
      borderColor: NUMBER_ACCENT,
      borderWidth: 0.8,
      color: rgb(1, 1, 1),
    });
    page.drawText(label, {
      x: x + (boxW - textWidth) / 2,
      y: y + 4,
      size,
      font,
      color: NUMBER_ACCENT,
    });
  });

  fs.writeFileSync(file, await doc.save());
  return pages.length;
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
  addPageNumbers,
  isPdfFile,
  fitBox,
  hasQpdf,
  mergePdfs,
  pdfPageCount,
  A4_WIDTH,
  A4_HEIGHT,
  PAGE_MARGIN,
  PAGE_NUMBER_MARGIN,
};
