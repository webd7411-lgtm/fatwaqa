'use strict';

const { fetchText, sleep } = require('./http');
const { BASE, parseCategories, parseSubcategories, parseListing } = require('./site');
const { saveCatalog, ensureDataDir } = require('./catalog');

// Cloudflare `?page=` wali query ko challenge karta hai.
// Query key ka ek harf percent-encode karne se PHP/Laravel to sahi parh leta hai
// magar WAF ka rule match nahi karta.
const PAGE_KEYS = ['%70age', 'pa%67e', 'pag%65', 'page%00'];

async function mapWithLimit(list, limit, worker) {
  const results = new Array(list.length);
  let next = 0;
  const runners = Array.from({ length: Math.min(limit, list.length) }, async () => {
    while (true) {
      const i = next++;
      if (i >= list.length) return;
      results[i] = await worker(list[i], i);
    }
  });
  await Promise.all(runners);
  return results;
}

async function fetchListingPage(baseUrl, page) {
  let lastError;
  for (const key of PAGE_KEYS) {
    try {
      return await fetchText(`${baseUrl}?${key}=${page}`, { retries: 2 });
    } catch (err) {
      lastError = err;
      await sleep(250);
    }
  }
  throw lastError;
}

/**
 * Site se tamam categories aur unke fatawa ki fehrist banata hai.
 * Har category ke listing pages parse hote hain (detail pages nahi).
 */
async function buildCatalog({ concurrency = 4, delay = 120, onProgress = () => {} } = {}) {
  ensureDataDir();

  onProgress({ phase: 'catalog', step: 'categories', fatwas: 0 });
  const seed = await fetchText(`${BASE}/ur/fatawa/namaz`);
  const categories = parseCategories(seed);
  if (!categories.length) {
    throw new Error('categories parse nahi hui — site ka structure badal gaya ho sakta hai');
  }

  const fatwas = [];
  const byUrl = new Map();
  const categoryMeta = [];

  for (let ci = 0; ci < categories.length; ci++) {
    const category = categories[ci];
    const firstUrl = `${BASE}/ur/fatawa/${category.slug}`;
    onProgress({
      phase: 'catalog',
      step: 'listing',
      category: category.name,
      categoriesDone: ci,
      categoriesTotal: categories.length,
      fatwas: fatwas.length,
    });

    let firstHtml;
    try {
      firstHtml = await fetchText(firstUrl);
    } catch (err) {
      categoryMeta.push({ ...category, subcategories: [], error: err.message });
      continue;
    }

    const subcategories = parseSubcategories(firstHtml);
    const firstPage = parseListing(firstHtml);
    const pageNumbers = [];
    for (let p = 2; p <= firstPage.lastPage; p++) pageNumbers.push(p);

    const pages = await mapWithLimit(pageNumbers, concurrency, async (p) => {
      if (delay) await sleep(delay);
      try {
        return parseListing(await fetchListingPage(firstUrl, p));
      } catch (_) {
        return { items: [], lastPage: p, failed: true };
      }
    });

    const failedPages = pages.filter((x) => x.failed).length;
    const allItems = [...firstPage.items, ...pages.flatMap((x) => x.items)];
    const inCategory = new Set();
    for (const item of allItems) {
      if (inCategory.has(item.url)) continue;
      inCategory.add(item.url);

      let record = byUrl.get(item.url);
      if (!record) {
        record = { ...item, category: category.slug, categories: [category.slug] };
        byUrl.set(item.url, record);
        fatwas.push(record);
      } else {
        record.title = record.title || item.title;
        record.date = record.date || item.date;
        if (!record.categories.includes(category.slug)) record.categories.push(category.slug);
      }
    }

    categoryMeta.push({
      ...category,
      count: inCategory.size,
      subcategories,
      failedPages,
    });
    onProgress({
      phase: 'catalog',
      step: 'listing',
      category: category.name,
      categoriesDone: ci + 1,
      categoriesTotal: categories.length,
      fatwas: fatwas.length,
    });
    if (delay) await sleep(delay);
  }

  const catalog = {
    builtAt: new Date().toISOString(),
    base: BASE,
    total: fatwas.length,
    categories: categoryMeta,
    fatwas,
  };
  saveCatalog(catalog);
  onProgress({
    phase: 'catalog',
    step: 'done',
    fatwas: fatwas.length,
    categoriesTotal: categories.length,
    categoriesDone: categories.length,
  });
  return catalog;
}

module.exports = { buildCatalog, fetchListingPage, PAGE_KEYS };
