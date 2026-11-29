'use strict';

/**
 * Fatwa page ke HTML se A4 PDF banata hai.
 *
 * Yeh fallback hai un fatwon ke liye jin ki asal PDF site par mojood nahi hoti
 * (404). Content `#captureDiv` se liya jata hai, Urdu ko RTL shaping ke saath
 * likha jata hai, aur har page A4 hota hai.
 */

const fs = require('fs');
const path = require('path');
const { PDFDocument, PDFHexString, StandardFonts, rgb, drawLinesOfText, degrees } = require('pdf-lib');
const fontkit = require('@pdf-lib/fontkit');
const bidiFactory = require('bidi-js');
const { parse } = require('node-html-parser');

const FONT_DIR = path.join(__dirname, '..', 'assets', 'fonts');
const ARABIC_FONT_PATH = path.join(FONT_DIR, 'NotoNaskhArabic-Regular.ttf');

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const MARGIN = { top: 46, bottom: 50, left: 44, right: 44 };
const CONTENT_W = PAGE_W - MARGIN.left - MARGIN.right;
const BODY_SCALE = 0.9;

const bidi = bidiFactory();

let fontBytesCache = null;

function loadFontBytes() {
  if (!fontBytesCache) {
    fontBytesCache = fs.readFileSync(ARABIC_FONT_PATH);
  }
  return fontBytesCache;
}

// ---------------------------------------------------------------------------
// HTML se blocks nikalna
// ---------------------------------------------------------------------------

const BLOCK_TAGS = new Set([
  'p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'blockquote',
  'section', 'article', 'tr', 'td', 'th', 'pre',
]);
const SKIP_TAGS = new Set([
  'style', 'script', 'button', 'noscript', 'svg', 'iframe', 'input',
  'select', 'option', 'textarea', 'head', 'meta', 'link',
]);

const DEFAULT_STYLE = { size: 14, color: '#000000', bold: false, underline: false };

const NAMED_COLORS = {
  black: '#000000',
  white: '#ffffff',
  red: '#ff0000',
  green: '#008000',
  blue: '#0000ff',
  gray: '#808080',
  grey: '#808080',
  silver: '#c0c0c0',
  maroon: '#800000',
  olive: '#808000',
  lime: '#00ff00',
  teal: '#008080',
  navy: '#000080',
  purple: '#800080',
};

function parseColor(value) {
  if (!value) return null;
  const v = String(value).trim().toLowerCase();
  if (NAMED_COLORS[v]) return NAMED_COLORS[v];
  let m = v.match(/^#([0-9a-f]{3})$/i);
  if (m) {
    return '#' + m[1].split('').map((c) => c + c).join('');
  }
  m = v.match(/^#([0-9a-f]{6})$/i);
  if (m) return '#' + m[1];
  m = v.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (m) {
    const hex = [m[1], m[2], m[3]].map((n) => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, '0'));
    return '#' + hex.join('');
  }
  return null;
}

function cssFontSize(styleText) {
  const m = String(styleText).match(/font-size\s*:\s*([\d.]+)\s*(pt|px|em|rem)?/i);
  if (!m) return null;
  let n = Number(m[1]);
  if (!Number.isFinite(n)) return null;
  const unit = (m[2] || 'pt').toLowerCase();
  if (unit === 'px') n = n * 0.75;
  else if (unit === 'em' || unit === 'rem') n = n * 16;
  return n;
}

function styleFor(el, parent) {
  const s = { ...parent };
  const styleText = el.getAttribute('style') || '';
  const size = cssFontSize(styleText);
  if (size != null) s.size = Math.min(28, Math.max(8, size * BODY_SCALE));
  const color = parseColor((styleText.match(/(?:^|;)\s*color\s*:\s*([^;]+)/i) || [])[1]);
  if (color) s.color = color;
  const weight = styleText.match(/font-weight\s*:\s*([^;]+)/i);
  if (weight) {
    const w = weight[1].trim().toLowerCase();
    if (w === 'bold' || w === 'bolder' || Number(w) >= 600) s.bold = true;
    if (w === 'normal' || (Number(w) && Number(w) < 600)) s.bold = false;
  }
  if (el.rawTagName === 'strong' || el.rawTagName === 'b') s.bold = true;
  if (el.rawTagName === 'u') s.underline = true;
  const deco = styleText.match(/text-decoration[^:]*:\s*([^;]+)/i);
  if (deco && /underline/i.test(deco[1])) s.underline = true;
  return s;
}

function blockAlign(el, parentAlign) {
  const styleText = el.getAttribute('style') || '';
  const m = styleText.match(/text-align\s*:\s*(left|right|center|justify)/i);
  if (m) return m[1].toLowerCase();
  const tag = el.rawTagName;
  if (['h1', 'h2', 'h3'].includes(tag)) return 'center';
  return parentAlign || 'right';
}

function normalizeSpace(text) {
  return String(text).replace(/\u00a0/g, ' ').replace(/\s+/g, ' ');
}

function isShareMenu(el) {
  const text = el.text || '';
  if (/شیئر|ڈاؤن لوڈ|ڈاؤنلوڈ/.test(text)) return true;
  return Boolean(el.querySelector && el.querySelector('button'));
}

function collectBlocks(root) {
  const blocks = [];
  let current = null;

  function ensureBlock(style, align, tag) {
    current = { chars: [], align, tag: tag || 'p', style };
    blocks.push(current);
  }

  function addText(text, style) {
    if (!current) ensureBlock(style, 'right', 'p');
    const normalized = normalizeSpace(text);
    for (const ch of normalized) {
      current.chars.push({ ch, style });
    }
  }

  function walk(node, style, align, parentTag) {
    if (node.nodeType === 3) {
      addText(node.text, style);
      return;
    }
    if (node.nodeType !== 1) return;
    const tag = String(node.rawTagName || '').toLowerCase();
    if (!tag || SKIP_TAGS.has(tag)) return;
    if (tag === 'br') {
      current = null;
      return;
    }
    if (tag === 'hr') {
      blocks.push({ type: 'hr' });
      current = null;
      return;
    }
    if (tag === 'ul' || tag === 'ol') {
      if (isShareMenu(node)) return;
      current = null;
      for (const child of node.childNodes) walk(child, style, align, tag);
      return;
    }
    if (tag === 'li') {
      const st = styleFor(node, style);
      const al = blockAlign(node, align);
      current = null;
      ensureBlock(st, al, 'li');
      addText('• ', { ...st, bold: false, underline: false });
      for (const child of node.childNodes) walk(child, st, al, tag);
      return;
    }

    const st = styleFor(node, style);
    const al = blockAlign(node, align);

    if (BLOCK_TAGS.has(tag)) {
      const hasBlockChildren = node.childNodes.some(
        (c) => c.nodeType === 1 && BLOCK_TAGS.has(String(c.rawTagName || '').toLowerCase())
      );
      if (hasBlockChildren) {
        current = null;
        for (const child of node.childNodes) walk(child, st, al, tag);
        return;
      }
      current = null;
      ensureBlock(st, al, tag);
      for (const child of node.childNodes) walk(child, st, al, tag);
      return;
    }

    // Inline element
    if (!current) ensureBlock(st, al, parentTag || 'p');
    for (const child of node.childNodes) walk(child, st, al, parentTag);
  }

  walk(root, DEFAULT_STYLE, 'right', 'p');

  // Khali blocks aur trailing spaces hatao
  return blocks
    .map((b) => {
      if (b.type === 'hr') return b;
      const chars = [];
      let lastSpace = true;
      for (const c of b.chars) {
        const ch = c.ch === '\u00a0' ? ' ' : c.ch;
        if (/\s/.test(ch)) {
          if (!lastSpace) {
            chars.push({ ch: ' ', style: c.style });
            lastSpace = true;
          }
        } else {
          chars.push({ ch, style: c.style });
          lastSpace = false;
        }
      }
      while (chars.length && chars[chars.length - 1].ch === ' ') chars.pop();
      return { ...b, chars };
    })
    .filter((b) => b.type === 'hr' || (b.chars && b.chars.length > 0));
}

// ---------------------------------------------------------------------------
// Bidi + shaping
// ---------------------------------------------------------------------------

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
  const advances = layout.positions.map((p) => p.xAdvance);
  const width =
    (advances.reduce((a, b) => a + b, 0) * style.size) / ctx.arabicKit.unitsPerEm;

  // Visual order: RTL run ke glyphs ulta kar do (PDF string left-to-right
  // draw hoti hai).
  if (level % 2 === 1) {
    glyphs.reverse();
    advances.reverse();
  }

  return {
    kind: 'arabic',
    text,
    glyphs,
    advances,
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

function spaceWidth(ctx, style) {
  // Simple aur consistent space width.
  return style.size * 0.26;
}

function layoutBlock(block, ctx) {
  const baseDir = 'rtl';
  const words = charsToWords(block.chars, baseDir, ctx);
  if (!words.length) return [];

  const lines = [];
  let line = { words: [], width: 0 };
  for (const w of words) {
    const add = (line.words.length ? w.spaceBefore : 0) + w.word.width;
    if (line.words.length && line.width + add > CONTENT_W) {
      lines.push(line);
      line = { words: [], width: 0 };
      line.words.push(w);
      line.width = w.word.width;
    } else {
      line.words.push(w);
      line.width += add;
    }
  }
  if (line.words.length) lines.push(line);
  return lines;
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
  const c = parseColor(color) || '#000000';
  const n = parseInt(c.slice(1), 16);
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

function drawArabicRun(page, run, x, y, ctx) {
  if (!run.glyphs.length) return;
  const hex = run.glyphs
    .map((g) => g.id.toString(16).padStart(4, '0'))
    .join('');
  drawTextAt(page, ctx.arabic, PDFHexString.of(hex), x, y, run.size, run.color, ctx);
  if (run.bold) {
    drawTextAt(page, ctx.arabic, PDFHexString.of(hex), x + 0.35, y, run.size, run.color, ctx);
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

function drawLine(page, line, align, y, ctx) {
  const baseDir = 'rtl';
  const segments = groupSegments(line.words, baseDir);
  let startX;
  if (align === 'center') startX = MARGIN.left + (CONTENT_W - line.width) / 2;
  else if (align === 'left') startX = MARGIN.left;
  else startX = PAGE_W - MARGIN.right - line.width;

  let cursor = startX + line.width; // right edge for RTL placement
  for (let si = 0; si < segments.length; si += 1) {
    const seg = segments[si];
    const first = seg.words[0];
    if (si > 0) cursor -= first.spaceBefore;
    const left = cursor - seg.width;
    if (seg.dir === 'ltr') {
      let x = left;
      for (let wi = 0; wi < seg.words.length; wi += 1) {
        const w = seg.words[wi];
        if (wi > 0) x += w.spaceBefore;
        drawWord(page, w.word, x, y, ctx);
        x += w.word.width;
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

function lineHeightFor(line) {
  let maxSize = 0;
  for (const w of line.words) {
    for (const r of w.word.runs) maxSize = Math.max(maxSize, r.size);
  }
  return Math.max(12, maxSize * 1.72);
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function renderFatwaPdf({ html, title, url, outPath }) {
  const root = parse(String(html || ''), { decodeEntities: true });
  const content =
    root.querySelector('#captureDiv') ||
    root.querySelector('.ans_div') ||
    root.querySelector('article') ||
    root.querySelector('main') ||
    root;

  const blocks = collectBlocks(content);
  const totalChars = blocks.reduce((a, b) => a + (b.chars ? b.chars.length : 0), 0);
  if (!blocks.length || totalChars < 20) {
    throw new Error('fatwe ka content nahi mila');
  }

  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const arabic = await doc.embedFont(loadFontBytes());
  const helv = await doc.embedFont(StandardFonts.Helvetica);
  const helvBold = await doc.embedFont(StandardFonts.HelveticaBold);

  const ctx = {
    arabic,
    arabicKit: arabic.embedder.font,
    helv,
    helvBold,
    fontKeys: new Map(),
    wordCache: new Map(),
  };

  const pages = [];
  let page = null;
  let y = 0;

  function newPage() {
    page = doc.addPage([PAGE_W, PAGE_H]);
    page.setMediaBox(0, 0, PAGE_W, PAGE_H);
    page.setCropBox(0, 0, PAGE_W, PAGE_H);
    pages.push(page);
    y = PAGE_H - MARGIN.top;
    return page;
  }

  newPage();

  const bottomLimit = MARGIN.bottom;

  for (const block of blocks) {
    if (block.type === 'hr') {
      if (y - 14 < bottomLimit) newPage();
      page.drawLine({
        start: { x: MARGIN.left, y },
        end: { x: PAGE_W - MARGIN.right, y },
        thickness: 0.7,
        color: rgb(0.72, 0.72, 0.72),
      });
      y -= 14;
      continue;
    }

    const tag = block.tag || 'p';
    const lines = layoutBlock(block, ctx);
    if (!lines.length) continue;

    if (tag === 'h1' || tag === 'h2' || tag === 'h3') {
      y -= 4;
    }

    for (const line of lines) {
      const lh = lineHeightFor(line);
      if (y - lh < bottomLimit) newPage();
      drawLine(page, line, block.align || 'right', y, ctx);
      y -= lh;
    }

    if (tag === 'h1' || tag === 'h2' || tag === 'h3') y -= 6;
    else if (tag === 'li') y -= 2;
    else y -= 4;
  }

  // Footer: source URL + page number
  const footerSize = 7;
  const gray = rgb(0.45, 0.45, 0.45);
  const shortUrl = String(url || '').replace(/^https?:\/\//, '');
  const footerText = latinSafe(shortUrl.length > 95 ? shortUrl.slice(0, 92) + '...' : shortUrl);
  pages.forEach((p, index) => {
    p.drawText(footerText, {
      x: MARGIN.left,
      y: 22,
      size: footerSize,
      font: helv,
      color: gray,
    });
    const label = `${index + 1} / ${pages.length}`;
    const w = helv.widthOfTextAtSize(label, footerSize);
    p.drawText(label, {
      x: PAGE_W - MARGIN.right - w,
      y: 22,
      size: footerSize,
      font: helv,
      color: gray,
    });
  });

  doc.setTitle(String(title || 'Fatwa').slice(0, 200));
  doc.setProducer('FatwaQA Archiver');
  doc.setCreator('FatwaQA Archiver');
  doc.setCreationDate(new Date());

  const bytes = await doc.save();
  fs.writeFileSync(outPath, bytes);
  return { pages: pages.length, bytes: bytes.length };
}

module.exports = { renderFatwaPdf };
