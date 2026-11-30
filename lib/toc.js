'use strict';

/**
 * PDF ke shuru me "unwan waraq" aur Urdu fehrist (TOC) banata hai — premium
 * Arabic style: gold frame, ornamental rules, hierarchy.
 *
 * Unwan waraq par: «دارالافتاء اہلسنت (دعوتِ اسلامی)», category ka naam aur
 * fatawa ki tadaad. Fehrist sada hai: har fatwe ka unwan daayein (RTL) aur
 * safha number (Latin digits) baayein. Page numbers body ke numbering ke
 * mutabiq hote hain — body hamesha 1 se shuru hoti hai.
 */

const fs = require('fs');
const { PDFDocument, rgb } = require('pdf-lib');
const {
  makeStyle,
  createTextContext,
  buildLine,
  textWidth,
  truncateToWidth,
  drawLine,
} = require('./urdu-text');

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const MARGIN = { top: 56, bottom: 56, left: 48, right: 48 };
const CONTENT_W = PAGE_W - MARGIN.left - MARGIN.right;

// Palette — premium Arabic/Islamic style
const INK = '#1f2f33'; // dark teal-gray
const ACCENT = '#0b586c'; // app teal
const GOLD_HEX = '#8a6d3b'; // bronze gold text
const GOLD = rgb(0.69, 0.56, 0.35); // gold rules
const GOLD_LIGHT = rgb(0.79, 0.68, 0.48);
const HAIRLINE = rgb(0.55, 0.62, 0.63);

const ORG_TITLE = 'دارالافتاء اہلسنت';
const ORG_SUBTITLE = '(دعوتِ اسلامی)';
const TOC_TITLE = 'فہرستِ فتاویٰ';
const BOOK_TITLE = 'فتاویٰ';

const TOC_HEADER_SIZE = 24;
const TOC_ENTRY_SIZE = 16;
const TOC_ENTRY_LINE = 32;
const TOC_NUM_SIZE = 14;
const TOC_NUM_COL = 58; // safha number ke liye baayein jagah
const TOC_TOP_GAP = 56; // header ke baad pehli entry

const TITLE_SIZE = 36;
const KICKER_SIZE = 17;

function fitTitleSize(text, ctx, maxWidth) {
  let size = TITLE_SIZE;
  while (size > 20 && textWidth(text, makeStyle({ size, bold: true }), ctx) > maxWidth) {
    size -= 1;
  }
  return size;
}

function writeText(page, text, style, { align = 'right', x = MARGIN.left, y = 0, width = CONTENT_W }, ctx) {
  drawLine(page, buildLine(text, style, ctx), { align, x, y, width }, ctx);
}

// ---------------------------------------------------------------------------
// Ornaments
// ---------------------------------------------------------------------------

function drawDiamond(page, x, y, r, color) {
  page.drawSvgPath(
    `M ${x} ${y + r} L ${x + r} ${y} L ${x} ${y - r} L ${x - r} ${y} Z`,
    { color }
  );
}

/** Centered ornamental rule with a diamond in the middle. */
function ornamentRule(page, y, width, color = GOLD, accent = GOLD) {
  const cx = PAGE_W / 2;
  const gap = 10;
  page.drawLine({ start: { x: cx - width / 2, y }, end: { x: cx - gap, y }, thickness: 0.9, color });
  page.drawLine({ start: { x: cx + gap, y }, end: { x: cx + width / 2, y }, thickness: 0.9, color });
  drawDiamond(page, cx, y, 4.2, accent);
}

/** Gold double frame around the page. */
function drawFrame(page) {
  page.drawRectangle({ x: 24, y: 24, width: PAGE_W - 48, height: PAGE_H - 48, borderColor: GOLD, borderWidth: 1 });
  page.drawRectangle({ x: 28.5, y: 28.5, width: PAGE_W - 57, height: PAGE_H - 57, borderColor: GOLD_LIGHT, borderWidth: 0.4 });
}

// ---------------------------------------------------------------------------
// Pages
// ---------------------------------------------------------------------------

/**
 * Unwan waraq: org name, category, fatawa ki tadaad.
 */
function addTitlePage(doc, ctx, { title, count }) {
  const page = doc.addPage([PAGE_W, PAGE_H]);
  drawFrame(page);

  const cx = PAGE_W / 2;

  // Organization (upar)
  ornamentRule(page, 690, 320, GOLD, GOLD);
  writeText(page, ORG_TITLE, makeStyle({ size: KICKER_SIZE, bold: true, color: ACCENT }), { align: 'center', y: 650 }, ctx);
  writeText(page, ORG_SUBTITLE, makeStyle({ size: KICKER_SIZE - 1, color: GOLD_HEX }), { align: 'center', y: 624 }, ctx);
  ornamentRule(page, 582, 240, GOLD, GOLD);

  // Book title (category ka naam ya 'فتاویٰ')
  const size = fitTitleSize(title, ctx, CONTENT_W * 0.9);
  const titleY = 508;
  writeText(page, title, makeStyle({ size, bold: true, color: INK }), { align: 'center', y: titleY }, ctx);

  // title ke gird halka accent rule
  const titleW = Math.min(CONTENT_W * 0.72, textWidth(title, makeStyle({ size, bold: true }), ctx) + 44);
  const accentY = titleY - size * 0.8 - 5;
  page.drawLine({ start: { x: cx - titleW / 2, y: accentY }, end: { x: cx + titleW / 2, y: accentY }, thickness: 1.1, color: GOLD });
  ornamentRule(page, accentY - 24, 190, GOLD, GOLD);

  // Fatawa ki tadaad
  writeText(page, `کل فتاویٰ: ${count}`, makeStyle({ size: 20, bold: true, color: ACCENT }), { align: 'center', y: accentY - 58 }, ctx);

  // Fehrist ka ishara
  writeText(page, `فہرستِ فتاویٰ اگلے صفحے پر`, makeStyle({ size: 14, color: '#8a9698' }), { align: 'center', y: accentY - 90 }, ctx);

  // Bottom ornament
  ornamentRule(page, 150, 320, GOLD, GOLD);
  return page;
}

/**
 * Fehrist pages — sada titles + numbers, premium frame/ornaments.
 */
function addTocPages(doc, ctx, entries) {
  const headerStyle = makeStyle({ size: TOC_HEADER_SIZE, bold: true, color: INK });
  const entryStyle = makeStyle({ size: TOC_ENTRY_SIZE, color: INK });
  const numStyle = makeStyle({ size: TOC_NUM_SIZE, bold: true, color: ACCENT });

  const titleRight = PAGE_W - MARGIN.right; // right edge
  const titleWidth = CONTENT_W - TOC_NUM_COL - 10;

  let page = null;
  let y = 0;

  const newPage = () => {
    page = doc.addPage([PAGE_W, PAGE_H]);
    drawFrame(page);

    const headerY = PAGE_H - MARGIN.top - TOC_HEADER_SIZE * 0.75;
    writeText(page, TOC_TITLE, headerStyle, { align: 'center', y: headerY }, ctx);
    ornamentRule(page, headerY - 20, 190, GOLD, GOLD);

    // baayein number column ka alag karne wala line
    const sepX = MARGIN.left + TOC_NUM_COL - 4;
    const sepTop = headerY - 36;
    const sepBottom = MARGIN.bottom + 14;
    page.drawLine({ start: { x: sepX, y: sepTop }, end: { x: sepX, y: sepBottom }, thickness: 0.6, color: HAIRLINE });
    // halka separator header ke neeche
    page.drawLine({
      start: { x: MARGIN.left, y: headerY - 30 },
      end: { x: PAGE_W - MARGIN.right, y: headerY - 30 },
      thickness: 0.5,
      color: GOLD_LIGHT,
    });

    y = headerY - TOC_TOP_GAP;
  };

  newPage();

  let index = 0;
  for (const entry of entries) {
    if (y < MARGIN.bottom + 14) newPage();

    index += 1;
    const title = String(entry.title || BOOK_TITLE);
    // Her unwan se pehle serial number (1, 2, 3 …); RTL mein number shuru mein.
    const label = truncateToWidth(`${index}. ${title}`, entryStyle, titleWidth, ctx);
    writeText(page, label, entryStyle, { align: 'right', x: titleRight - titleWidth, y, width: titleWidth }, ctx);
    writeText(page, String(entry.page), numStyle, { align: 'left', x: MARGIN.left, y, width: TOC_NUM_COL }, ctx);
    y -= TOC_ENTRY_LINE;
  }

  return page;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

/**
 * Front matter PDF banata hai.
 *
 * @param {object} opts
 * @param {string} opts.outPath
 * @param {string} opts.title      unwan (category ka naam ya 'فتاویٰ')
 * @param {number} opts.count      fatawa ki tadaad
 * @param {Array}  opts.entries    [{title, page}]
 * @param {boolean} opts.cover     unwan waraq chahiye?
 * @param {boolean} opts.toc       fehrist chahiye?
 * @returns {Promise<{path: string, pages: number}>}
 */
async function buildFrontMatter({ outPath, title, count = 0, entries = [], cover = true, toc = true }) {
  const doc = await PDFDocument.create();
  const ctx = await createTextContext(doc);

  const cleanTitle = String(title || BOOK_TITLE).trim() || BOOK_TITLE;

  if (cover) addTitlePage(doc, ctx, { title: cleanTitle, count });
  if (toc && entries.length) addTocPages(doc, ctx, entries);

  doc.setTitle(cleanTitle);
  doc.setSubject(`${ORG_TITLE} — فتاویٰ کی فہرست — ${entries.length} فتاویٰ`);
  doc.setProducer('FatwaQA Archiver');
  doc.setCreator('FatwaQA Archiver');
  doc.setCreationDate(new Date());

  fs.writeFileSync(outPath, await doc.save());
  return { path: outPath, pages: doc.getPageCount() };
}

module.exports = { buildFrontMatter, TOC_TITLE, ORG_TITLE, ORG_SUBTITLE };
