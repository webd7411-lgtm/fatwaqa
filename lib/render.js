'use strict';

/**
 * Fatwa page ke HTML se A4 PDF banata hai.
 *
 * Yeh fallback hai un fatwon ke liye jin ki asal PDF site par mojood nahi hoti
 * (404). Content `#captureDiv` se liya jata hai, Urdu ko RTL shaping ke saath
 * likha jata hai, aur har page A4 hota hai.
 */

const fs = require('fs');
const { PDFDocument, rgb } = require('pdf-lib');
const { parse } = require('node-html-parser');
const { createTextContext, charsToWords, drawLine, latinSafe } = require('./urdu-text');

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const MARGIN = { top: 46, bottom: 50, left: 44, right: 44 };
const CONTENT_W = PAGE_W - MARGIN.left - MARGIN.right;
const BODY_SCALE = 0.9;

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

/**
 * Block ke chars ko CONTENT_W ke andar lines mein todta hai.
 */
function layoutBlock(block, ctx) {
  const words = charsToWords(block.chars, 'rtl', ctx);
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
  const ctx = await createTextContext(doc);
  const { helv } = ctx;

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
      drawLine(page, line, { align: block.align || 'right', x: MARGIN.left, y, width: CONTENT_W }, ctx);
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
