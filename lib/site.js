'use strict';

const BASE = 'https://fatwaqa.com';

const ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

function decodeEntities(text) {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&([a-z]+);/gi, (all, name) => ENTITIES[name.toLowerCase()] ?? all);
}

function stripTags(html) {
  return decodeEntities(String(html).replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeUrl(url) {
  if (!url) return url;
  let u = url.trim().replace(/^http:\/\//i, 'https://');
  u = u.replace(/^https:\/\/www\.fatwaqa\.com/i, 'https://fatwaqa.com');
  return u;
}

function categoryFromUrl(url) {
  const m = String(url).match(/\/ur\/fatawa\/([^/?#]+)/i);
  return m ? m[1] : null;
}

function isFatwaUrl(url) {
  return /^https:\/\/fatwaqa\.com\/ur\/fatawa\/[^/]+\/[^/?#]+/i.test(normalizeUrl(url));
}

function parseSitemap(xml) {
  const urls = [];
  for (const m of String(xml).matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/gi)) {
    const u = normalizeUrl(m[1]);
    if (/\/ur\/fatawa\/[^/]+\/[^/?#]+/.test(u)) urls.push(u);
  }
  return [...new Set(urls)];
}

function parseOptionsInSelect(html, selectName) {
  const select = String(html).match(
    new RegExp(`<select[^>]*name="${selectName}"[^>]*>([\\s\\S]*?)<\\/select>`, 'i')
  );
  if (!select) return [];
  const out = [];
  for (const m of select[1].matchAll(/<option\b([^>]*)>([\s\S]*?)<\/option>/gi)) {
    const valueMatch = m[1].match(/value="([^"]*)"/i);
    const value = valueMatch ? decodeEntities(valueMatch[1]).trim() : '';
    if (!value) continue;
    const label = stripTags(m[2]);
    const countMatch = label.match(/^(.*?)\s*\((\d+)\)\s*$/);
    out.push({
      slug: value,
      name: countMatch ? countMatch[1].trim() : label,
      count: countMatch ? Number(countMatch[2]) : null,
    });
  }
  return out;
}

function parseCategories(html) {
  return parseOptionsInSelect(html, 'category');
}

function parseSubcategories(html) {
  return parseOptionsInSelect(html, 'subcategory');
}

function parseListing(html) {
  const text = String(html);
  const items = [];
  const chunks = text.split('<span class="qAreaDiv"').slice(1);
  for (const chunk of chunks) {
    const anchor = chunk.match(
      /<a\s+href="([^"]+)"[^>]*class="[^"]*listAnchor[^"]*"[^>]*>([\s\S]*?)<\/a>/i
    );
    if (!anchor) continue;
    const url = normalizeUrl(anchor[1]);
    if (!/\/ur\/fatawa\/[^/]+\/[^/?#]+/.test(url)) continue;
    const dateMatch = chunk.match(
      /<i class="fa fa-calendar-alt"><\/i>\s*<span>\s*([0-9-]+)\s*<\/span>/i
    );
    items.push({
      url,
      title: stripTags(anchor[2]),
      date: dateMatch ? dateMatch[1] : null,
    });
  }

  let lastPage = 1;
  for (const m of text.matchAll(/\?page=(\d+)/g)) {
    const n = Number(m[1]);
    if (Number.isFinite(n) && n > lastPage) lastPage = n;
  }
  return { items, lastPage };
}

function parseDetail(html) {
  const text = String(html);

  let title = '';
  const og = text.match(/<meta\s+property="og:title"\s+content="([^"]*)"/i);
  if (og) title = decodeEntities(og[1]).trim();
  if (!title) {
    const h1 = text.match(/<h1[^>]*class="[^"]*page_heading[^"]*"[^>]*>([\s\S]*?)<\/h1>/i);
    if (h1) title = stripTags(h1[1]);
  }
  if (!title) {
    const t = text.match(/<title>([\s\S]*?)<\/title>/i);
    if (t) title = stripTags(t[1]);
  }

  const found = [];
  for (const m of text.matchAll(/<a\b[^>]*>/gi)) {
    const tag = m[0];
    if (!/\bdownload(?:\s*=|\s|>)/i.test(tag)) continue;
    const href = tag.match(/href="([^"]+)"/i);
    if (!href) continue;
    const url = decodeEntities(href[1]).replace(/&amp;/g, '&');
    if (!/^https?:\/\//i.test(url)) continue;
    if (found.some((f) => f.url === url)) continue;
    const nameMatch = tag.match(/\bdownload="([^"]*)"/i);
    found.push({
      url,
      name: nameMatch ? decodeEntities(nameMatch[1]).trim() : '',
    });
  }

  // Agar PDF aur image dono hon to PDF ko tarjeeh.
  found.sort((a, b) => {
    const ap = /\.pdf(\?|$)/i.test(a.url) ? 0 : 1;
    const bp = /\.pdf(\?|$)/i.test(b.url) ? 0 : 1;
    return ap - bp;
  });

  return {
    title,
    downloads: found.map((f) => f.url),
    downloadNames: found.map((f) => f.name),
  };
}

module.exports = {
  BASE,
  decodeEntities,
  stripTags,
  normalizeUrl,
  categoryFromUrl,
  isFatwaUrl,
  parseSitemap,
  parseCategories,
  parseSubcategories,
  parseListing,
  parseDetail,
};
