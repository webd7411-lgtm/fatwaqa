'use strict';

/**
 * Urdu/Arabic text ki shaping (harf-joṛī), RTL order aur PDF par drawing.
 *
 * Ye helpers pehle `render.js` ke andar the; ab fehrist (TOC) aur page numbers
 * bhi inhi ko istemal karte hain, taake har jagah Urdu ek jaisi likhi jaye.
 */

const fs = require('fs');
const path = require('path');
const { PDFHexString, StandardFonts, rgb, degrees, drawLinesOfText } = require('pdf-lib');
const fontkit = require('@pdf-lib/fontkit');
const bidiFactory = require('bidi-js');

const FONT_DIR = path.join(__dirname, '..', 'assets', 'fonts');
const ARABIC_FONT_PATH = path.join(FONT_DIR, 'NotoNaskhArabic-Regular.ttf');

const bidi = bidiFactory();

let fontBytesCache = null;

function loadFontBytes() {
  if (!fontBytesCache) {
    fontBytesCache = fs.readFileSync(ARABIC_FONT_PATH);
  }
  return fontBytesCache;
}

const ARABIC_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;

function isArabicChar(ch) {
  return ARABIC_RE.test(ch) || ch === '\u200c' || ch === '\u200d';
}

function styleKey(s) {
  return `${s.size}|${s.color}|${s.bold ? 1 : 0}|${s.underline ? 1 : 0}`;
}

function wordDirection(text) {
  if (ARABIC_RE.test(text)) return 'rtl';
  if (/[A-Za-z0-9]/.test(text)) return 'ltr';
  return 'neutral';
}

function latinSafe(text) {
  return String(text)
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/[^\x00-\xff]/g, '?');
}

/**
 * Ek style object banata hai (default values ke saath).
 */
function makeStyle({ size = 12, color = '#000000', bold = false, underline = false } = {}) {
  return { size, color, bold, underline };
}

/**
 * Shaping ke liye fonts embed karta hai. Har nayi PDFDocument ke liye ek baar.
 */
async function createTextContext(doc) {
  doc.registerFontkit(fontkit);
  const arabic = await doc.embedFont(loadFontBytes());
  const helv = await doc.embedFont(StandardFonts.Helvetica);
  const helvBold = await doc.embedFont(StandardFonts.HelveticaBold);
  return {
    arabic,
    arabicKit: arabic.embedder.font,
    helv,
    helvBold,
    fontKeys: new Map(),
    wordCache: new Map(),
  };
}

/**
 * Ek word ke andar bidi runs bana kar unhein visual order mein rakhta hai.
 * Har run ka apna font/style hota hai aur x offset word ke left se hota hai.
 */
function buildWord(chars, baseDir, ctx) {
  const text = chars.map((c) => c.ch).join('');
  if (!text) return { text, runs: [], width: 0 };

  const firstKey = styleKey(chars[0].style);
  const uniformStyle = chars.every((c) => styleKey(c.style) === firstKey);
  const cacheKey = uniformStyle ? `${baseDir}|${text}|${firstKey}` : null;
  if (cacheKey && ctx.wordCache.has(cacheKey)) return ctx.wordCache.get(cacheKey);

  const levels = bidi.getEmbeddingLevels(text, baseDir).levels;
  const runs = [];
  let i = 0;
  while (i < chars.length) {
    const level = levels[i];
    const font = isArabicChar(chars[i].ch) ? 'arabic' : 'latin';
    const key = styleKey(chars[i].style);
    let j = i + 1;
    while (
      j < chars.length &&
      levels[j] === level &&
      (isArabicChar(chars[j].ch) ? 'arabic' : 'latin') === font &&
      styleKey(chars[j].style) === key
    ) {
      j += 1;
    }

    let runText = text.slice(i, j);
    if (level % 2 === 1) {
      runText = Array.from(runText)
        .map((ch) => bidi.getMirroredCharacter(ch) || ch)
        .join('');
    }
    const style = chars[i].style;
    const shaped =
      font === 'arabic'
        ? shapeArabic(runText, style, ctx, level)
        : shapeLatin(runText, style, ctx);
    shaped.level = level;
    shaped.font = font;
    shaped.style = style;
    runs.push(shaped);
    i = j;
  }

  reorderRuns(runs);

  let x = 0;
  for (const run of runs) {
    run.x = x;
    x += run.width;
  }
  const result = { text, runs, width: x };
  if (cacheKey) ctx.wordCache.set(cacheKey, result);
  return result;
}

function shapeArabic(text, style, ctx, level) {
  const layout = ctx.arabicKit.layout(text, { direction: 'rtl' });
  const glyphs = layout.glyphs.slice();
  const positions = layout.positions.map((p) => ({
    xAdvance: p.xAdvance,
    xOffset: p.xOffset || 0,
    yOffset: p.yOffset || 0,
  }));
  const width =
    (positions.reduce((a, p) => a + p.xAdvance, 0) * style.size) / ctx.arabicKit.unitsPerEm;

  // fontkit RTL text ke glyphs pehle hi visual (left-to-right) tarteeb me deta
  // hai, is liye inhein ulta nahi karna — warna Urdu ulṭi likhi jati hai.

  return {
    kind: 'arabic',
    text,
    glyphs,
    positions,
    width,
    size: style.size,
    bold: style.bold,
    underline: style.underline,
    color: style.color,
  };
}

function shapeLatin(text, style, ctx) {
  const safe = latinSafe(text);
  const font = style.bold ? ctx.helvBold : ctx.helv;
  const width = font.widthOfTextAtSize(safe, style.size);
  return {
    kind: 'latin',
    text: safe,
    width,
    size: style.size,
    bold: style.bold,
    underline: style.underline,
    color: style.color,
    pdfFont: font,
  };
}

/**
 * Unicode Bidirectional Algorithm ka run-reordering step.
 */
function reorderRuns(runs) {
  if (runs.length < 2) return;
  const levels = runs.map((r) => r.level);
  const maxLevel = Math.max(...levels);
  const minOdd = Math.min(...levels.filter((l) => l % 2 === 1));
  if (!Number.isFinite(minOdd)) return;
  for (let level = maxLevel; level >= minOdd; level -= 1) {
    let i = 0;
    while (i < runs.length) {
      if (levels[i] >= level) {
        let j = i + 1;
        while (j < runs.length && levels[j] >= level) j += 1;
        reverseRange(runs, levels, i, j - 1);
        i = j;
      } else {
        i += 1;
      }
    }
  }
}

function reverseRange(arr, levels, start, end) {
  while (start < end) {
    const tmp = arr[start];
    arr[start] = arr[end];
    arr[end] = tmp;
    const ltmp = levels[start];
    levels[start] = levels[end];
    levels[end] = ltmp;
    start += 1;
    end -= 1;
  }
}

// ---------------------------------------------------------------------------
// Line layout
// ---------------------------------------------------------------------------

function spaceWidth(ctx, style) {
  // Simple aur consistent space width.
  return style.size * 0.26;
}

function charsToWords(chars, baseDir, ctx) {
  const words = [];
  let buf = [];
  let pendingSpaceStyle = null;

  function flush() {
    if (!buf.length) return;
    const spaceBefore =
      words.length && pendingSpaceStyle ? spaceWidth(ctx, pendingSpaceStyle) : 0;
    words.push({
      type: 'word',
      word: buildWord(buf, baseDir, ctx),
      spaceBefore,
    });
    buf = [];
    pendingSpaceStyle = null;
  }

  for (const c of chars) {
    if (c.ch === ' ') {
      flush();
      if (words.length && !pendingSpaceStyle) pendingSpaceStyle = c.style;
    } else {
      buf.push(c);
    }
  }
  flush();
  return words;
}

/**
 * Ek text ko ek line me shape karta hai (RTL base direction ke saath).
 */
function buildLine(text, style, ctx) {
  const chars = Array.from(String(text || '')).map((ch) => ({ ch, style }));
  const words = charsToWords(chars, 'rtl', ctx);
  let width = 0;
  for (let i = 0; i < words.length; i += 1) {
    width += (i ? words[i].spaceBefore : 0) + words[i].word.width;
  }
  return { words, width };
}

function textWidth(text, style, ctx) {
  return buildLine(text, style, ctx).width;
}

/**
 * Text ko itna kaat deta hai ke di gayi width me aa jaye; aakhir me '...'
 * lagta hai. Urdu me kaatne se pehle aakhri space par rukta hai.
 */
function truncateToWidth(text, style, maxWidth, ctx, ellipsis = '...') {
  const source = String(text || '');
  if (textWidth(source, style, ctx) <= maxWidth) return source;

  const chars = Array.from(source);
  const fits = (list) => textWidth(list.join('') + ellipsis, style, ctx) <= maxWidth;

  let cut = chars.length;
  while (cut > 1 && !fits(chars.slice(0, cut))) cut -= 1;
  if (cut <= 1) return ellipsis;

  // Aakhri adhure lafz ko hata do (agar is se zyada nuqsan na ho).
  const keep = chars.slice(0, cut);
  const lastSpace = keep.lastIndexOf(' ');
  if (lastSpace > cut * 0.6) return keep.slice(0, lastSpace).join('').trimEnd() + ellipsis;
  return keep.join('').trimEnd() + ellipsis;
}

function groupSegments(words, baseDir) {
  const segments = [];
  let lastDir = baseDir;
  for (const w of words) {
    let dir = wordDirection(w.word.text);
    if (dir === 'neutral') dir = lastDir;
    lastDir = dir;
    if (!segments.length || segments[segments.length - 1].dir !== dir) {
      segments.push({ dir, words: [] });
    }
    segments[segments.length - 1].words.push(w);
  }
  for (const seg of segments) {
    seg.width = seg.words.reduce(
      (a, w, i) => a + w.word.width + (i ? w.spaceBefore : 0),
      0
    );
  }
  return segments;
}

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------

function hexColor(color) {
  const c = String(color || '#000000');
  let hex = null;
  if (/^#[0-9a-f]{6}$/i.test(c)) hex = c.slice(1);
  else if (/^#[0-9a-f]{3}$/i.test(c)) hex = c.slice(1).split('').map((x) => x + x).join('');
  if (!hex) return rgb(0, 0, 0);
  const n = parseInt(hex, 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

function fontKeyFor(page, font, ctx) {
  let map = ctx.fontKeys.get(page);
  if (!map) {
    map = new Map();
    ctx.fontKeys.set(page, map);
  }
  let key = map.get(font);
  if (!key) {
    key = page.node.newFontDictionary(font.name, font.ref);
    map.set(font, key);
  }
  return key;
}

function drawTextAt(page, font, encoded, x, y, size, color, ctx) {
  const key = fontKeyFor(page, font, ctx);
  page.pushOperators(
    ...drawLinesOfText([encoded], {
      color: hexColor(color),
      font: key,
      size,
      rotate: degrees(0),
      xSkew: degrees(0),
      ySkew: degrees(0),
      x,
      y,
      lineHeight: 0,
    })
  );
}

/**
 * Har glyph apni jagah par draw hota hai taake harakat (zer/zabar, superscript
 * alef waghera) sahi jagah baithein — sirf advance se ye maloom nahi hota.
 */
function drawArabicRun(page, run, x, y, ctx) {
  if (!run.glyphs.length) return;
  const scale = run.size / ctx.arabicKit.unitsPerEm;
  let pen = x;

  for (let i = 0; i < run.glyphs.length; i += 1) {
    const glyph = run.glyphs[i];
    const pos = run.positions[i] || { xAdvance: 0, xOffset: 0, yOffset: 0 };
    const gx = pen + pos.xOffset * scale;
    const gy = y + pos.yOffset * scale;
    const hex = glyph.id.toString(16).padStart(4, '0');
    drawTextAt(page, ctx.arabic, PDFHexString.of(hex), gx, gy, run.size, run.color, ctx);
    if (run.bold) {
      drawTextAt(page, ctx.arabic, PDFHexString.of(hex), gx + 0.35, gy, run.size, run.color, ctx);
    }
    pen += pos.xAdvance * scale;
  }
}

function drawLatinRun(page, run, x, y, ctx) {
  const encoded = run.pdfFont.encodeText(run.text);
  drawTextAt(page, run.pdfFont, encoded, x, y, run.size, run.color, ctx);
}

function drawWord(page, word, left, y, ctx) {
  for (const run of word.runs) {
    const x = left + run.x;
    if (run.kind === 'arabic') drawArabicRun(page, run, x, y, ctx);
    else drawLatinRun(page, run, x, y, ctx);
    if (run.underline) {
      page.drawLine({
        start: { x, y: y - run.size * 0.16 },
        end: { x: x + run.width, y: y - run.size * 0.16 },
        thickness: 0.6,
        color: hexColor(run.color),
      });
    }
  }
}

/**
 * Ek line ko diye gaye box (x, width) ke andar align kar ke draw karta hai.
 * align: 'right' (RTL default), 'left' ya 'center'.
 */
function drawLine(page, line, { align = 'right', x, y, width = line.width }, ctx) {
  const segments = groupSegments(line.words, 'rtl');
  let startX;
  if (align === 'center') startX = x + (width - line.width) / 2;
  else if (align === 'left') startX = x;
  else startX = x + width - line.width;

  let cursor = startX + line.width; // right edge for RTL placement
  for (let si = 0; si < segments.length; si += 1) {
    const seg = segments[si];
    const first = seg.words[0];
    if (si > 0) cursor -= first.spaceBefore;
    const left = cursor - seg.width;
    if (seg.dir === 'ltr') {
      let x2 = left;
      for (let wi = 0; wi < seg.words.length; wi += 1) {
        const w = seg.words[wi];
        if (wi > 0) x2 += w.spaceBefore;
        drawWord(page, w.word, x2, y, ctx);
        x2 += w.word.width;
      }
    } else {
      let right = cursor;
      for (let wi = 0; wi < seg.words.length; wi += 1) {
        const w = seg.words[wi];
        if (wi > 0) right -= w.spaceBefore;
        drawWord(page, w.word, right - w.word.width, y, ctx);
        right -= w.word.width;
      }
    }
    cursor = left;
  }
}

module.exports = {
  ARABIC_FONT_PATH,
  ARABIC_RE,
  isArabicChar,
  latinSafe,
  makeStyle,
  createTextContext,
  charsToWords,
  buildLine,
  textWidth,
  truncateToWidth,
  drawLine,
};
