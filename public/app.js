'use strict';

const $ = (sel) => document.querySelector(sel);

const isMobile = () => window.matchMedia('(max-width: 760px)').matches;

const state = {
  catalog: null,
  category: '',
  q: '',
  page: 1,
  perPage: isMobile() ? 40 : 100,
  selected: new Map(),
  job: null,
  timer: null,
  freeBytes: null,
  pending: [],
};

const AVG_ITEM_BYTES = 1.15 * 1024 * 1024;

function norm(text) {
  return String(text || '')
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[إأآا]/g, 'ا')
    .replace(/ى/g, 'ی')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ی')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function esc(text) {
  return String(text == null ? '' : text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtBytes(n) {
  if (!n) return '0 MB';
  if (n > 1024 * 1024 * 1024) return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

let toastTimer = null;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

function categoryName(slug) {
  if (!state.catalog) return slug;
  const found = state.catalog.categories.find((c) => c.slug === slug);
  return found ? found.name : slug;
}

function filtered() {
  if (!state.catalog) return [];
  let list = state.catalog.fatwas;
  if (state.category) {
    list = list.filter(
      (f) =>
        (Array.isArray(f.categories) && f.categories.includes(state.category)) ||
        (!Array.isArray(f.categories) && f.category === state.category)
    );
  }
  if (state.q) {
    const needle = norm(state.q);
    list = list.filter(
      (f) => norm(f.title).includes(needle) || norm(f.url).includes(needle)
    );
  }
  return list;
}

function renderCats() {
  const cats = state.catalog.categories;
  const total = state.catalog.total;
  let html = `<div class="cat ${state.category === '' ? 'active' : ''}" data-cat="">
      <span>تمام فتاویٰ</span><span class="n">${total}</span></div>`;
  for (const c of cats) {
    html += `<div class="cat ${state.category === c.slug ? 'active' : ''}" data-cat="${esc(c.slug)}">
      <span>${esc(c.name)}</span><span class="n">${c.count ?? ''}</span></div>`;
  }
  $('#cats').innerHTML = html;
  const label = $('#catLabel');
  if (label) label.textContent = state.category ? categoryName(state.category) : 'تمام فتاویٰ';
}

function openCats() {
  if (!isMobile()) return;
  $('#sidebar').classList.add('open');
  $('#scrim').classList.add('show');
  $('#catBtn').setAttribute('aria-expanded', 'true');
  document.body.classList.add('no-scroll');
}

function closeCats() {
  $('#sidebar').classList.remove('open');
  $('#scrim').classList.remove('show');
  $('#catBtn').setAttribute('aria-expanded', 'false');
  document.body.classList.remove('no-scroll');
}

function setOptions(open) {
  $('#selbar').classList.toggle('expanded', open);
  $('#selToggle').setAttribute('aria-expanded', open ? 'true' : 'false');
}

function pageWindow(current, last) {
  const pages = [];
  const push = (p) => pages.includes(p) || pages.push(p);
  push(1);
  for (let p = current - 2; p <= current + 2; p++) if (p > 1 && p < last) push(p);
  if (last > 1) push(last);
  pages.sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i < pages.length; i++) {
    if (i && pages[i] - pages[i - 1] > 1) out.push('…');
    out.push(pages[i]);
  }
  return out;
}

function render() {
  if (!state.catalog) return;
  const list = filtered();
  const lastPage = Math.max(1, Math.ceil(list.length / state.perPage));
  if (state.page > lastPage) state.page = lastPage;
  const start = (state.page - 1) * state.perPage;
  const slice = list.slice(start, start + state.perPage);

  const info = $('#resultInfo');
  info.textContent = list.length
    ? `${list.length.toLocaleString('en')} فتاویٰ — صفحہ ${state.page} / ${lastPage}`
    : 'کوئی فتوٰی نہیں ملا';

  if (!slice.length) {
    $('#list').innerHTML = `<div class="empty">اس فلٹر میں کوئی فتوٰی نہیں ملا۔</div>`;
  } else {
    $('#list').innerHTML = slice
      .map((f) => {
        const checked = state.selected.has(f.url);
        return `<div class="row ${checked ? 'checked' : ''}" data-url="${esc(f.url)}">
          <input type="checkbox" ${checked ? 'checked' : ''} aria-label="منتخب" />
          <div class="body">
            <div class="title"><a href="${esc(f.url)}" target="_blank" rel="noopener">${esc(f.title)}</a></div>
            <div class="sub">
              <span class="badge">${esc(
                state.category &&
                  Array.isArray(f.categories) &&
                  f.categories.includes(state.category)
                  ? categoryName(state.category)
                  : categoryName(f.category)
              )}</span>
              ${f.date ? `<span class="badge date">${esc(f.date)}</span>` : ''}
            </div>
          </div>
        </div>`;
      })
      .join('');
  }

  renderPager(lastPage);
  renderSelection();
}

function renderPager(lastPage) {
  if (lastPage <= 1) {
    $('#pager').innerHTML = '';
    return;
  }
  const btns = [];
  btns.push(`<button data-page="${state.page - 1}" ${state.page <= 1 ? 'disabled' : ''}>‹ پچھلا</button>`);
  for (const p of pageWindow(state.page, lastPage)) {
    if (p === '…') btns.push(`<span class="info">…</span>`);
    else btns.push(`<button data-page="${p}" class="${p === state.page ? 'active' : ''}">${p}</button>`);
  }
  btns.push(`<button data-page="${state.page + 1}" ${state.page >= lastPage ? 'disabled' : ''}>اگلا ›</button>`);
  $('#pager').innerHTML = btns.join('');
}

function renderSelection() {
  $('#selCount').textContent = state.selected.size.toLocaleString('en');
  const est = state.selected.size * AVG_ITEM_BYTES;
  let text = state.selected.size ? `تقریباً ${fmtBytes(est)}` : '';
  if (state.freeBytes) text += ` · دستیاب جگہ ${fmtBytes(state.freeBytes)}`;
  $('#selSize').textContent = text;
  $('#build').disabled = state.selected.size === 0 || (state.job && state.job.status === 'running');
}

async function loadStatus() {
  try {
    const res = await fetch('/api/status');
    const data = await res.json();
    state.freeBytes = data.freeBytes;
    let text;
    if (data.catalog) {
      text = `${data.catalog.total.toLocaleString('en')} فتاویٰ · ${data.catalog.categories} کیٹیگریز · catalog ${new Date(
        data.catalog.builtAt
      ).toLocaleDateString('en-GB')}`;
    } else {
      text = 'catalog موجود نہیں';
    }
    $('#meta').textContent = text;
    const meta2 = $('#meta2');
    if (meta2) meta2.textContent = text;
  } catch (_) {
    /* ignore */
  }
}

async function loadCatalog() {
  let res = await fetch('/api/catalog');
  if (!res.ok) res = await fetch('/catalog.json');
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    $('#list').innerHTML = `<div class="setup">
      <strong>Catalog ابھی نہیں بنا۔</strong><br />
      Terminal کھول کر اس فولڈر میں یہ کمانڈ چلائیں:
      <div style="margin-top:8px"><code>node cli.js catalog</code></div>
      <div style="margin-top:8px">یہ ایک بار چلانا کافی ہے (چند منٹ لگتے ہیں)۔ اس کے بعد یہ صفحہ ری لوڈ کریں۔</div>
      ${data.error ? `<div style="margin-top:8px;color:#8a6d3b">${esc(data.error)}</div>` : ''}
    </div>`;
    $('#resultInfo').textContent = '';
    return;
  }
  state.catalog = await res.json();
  renderCats();
  render();
  await loadStatus();
  renderSelection();
}

async function addUrl() {
  const input = $('#urlInput');
  const value = input.value.trim();
  if (!value) return;
  input.value = '';
  toast('لنک چیک ہو رہا ہے…');
  try {
    const res = await fetch(`/api/fatwa?url=${encodeURIComponent(value)}`);
    const data = await res.json();
    if (!data.ok) return toast(data.error || 'لنک درست نہیں');
    state.selected.set(data.url, {
      url: data.url,
      title: data.title,
      category: data.category,
    });
    renderSelection();
    toast(`شامل ہو گیا: ${data.title}`);
  } catch (err) {
    toast('لنک شامل نہیں ہو سکا');
  }
}

// Checkbox maujood na ho (purani cache) to true samjho.
function cbChecked(id) {
  const el = document.getElementById(id);
  return el ? el.checked : true;
}

async function buildPdf() {
  if (!state.selected.size) return toast('پہلے فتاویٰ منتخب کریں');
  const mode = document.querySelector('input[name="mode"]:checked').value;
  const name = ($('#fname').value || 'fatawa').trim();
  const selected = [...state.selected.values()];
  const urls = selected.map((f) => f.url);
  const selectedItems = selected.map((f) => ({
    url: f.url,
    title: f.title || '',
    category:
      state.category && Array.isArray(f.categories) && f.categories.includes(state.category)
        ? state.category
        : f.category || '',
  }));

  const needed = urls.length * AVG_ITEM_BYTES * 2.2;
  if (state.freeBytes && needed > state.freeBytes) {
    const ok = confirm(
      `ممکنہ طور پر جگہ کم پڑ سکتی ہے۔\nمنتخب: ${urls.length} فتاویٰ\nاندازہ: ${fmtBytes(
        needed
      )}\nدستیاب: ${fmtBytes(state.freeBytes)}\n\nپھر بھی کوشش کریں؟`
    );
    if (!ok) return;
  }

  $('#build').disabled = true;
  try {
    const res = await fetch('/api/jobs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        urls,
        items: selectedItems,
        mode,
        name,
        uniform: cbChecked('uniform'),
        cover: cbChecked('cover'),
        toc: cbChecked('toc'),
        pageNumbers: cbChecked('pageNumbers'),
      }),
    });
    const data = await res.json();
    if (!data.ok) {
      $('#build').disabled = false;
      return toast(data.error || 'PDF شروع نہیں ہو سکی');
    }
    state.job = data.job;
    setOptions(false);
    document.body.classList.add('job-open');
    $('#jobPanel').classList.remove('hidden');
    renderJob();
    pollJob();
  } catch (err) {
    $('#build').disabled = false;
    toast('سرور بند ہے یا جواب نہیں دے رہا — دوبارہ کوشش کریں');
  }
}

function pollJob() {
  clearInterval(state.timer);
  state.timer = setInterval(async () => {
    if (!state.job) return;
    try {
      const res = await fetch(`/api/jobs/${state.job.id}`);
      const data = await res.json();
      if (!data.ok) return;
      state.job = data.job;
      renderJob();
      if (data.job.status === 'done' || data.job.status === 'error') {
        clearInterval(state.timer);
        renderSelection();
        loadPending();
      }
    } catch (_) {
      /* ignore */
    }
  }, 1200);
}

function renderJob() {
  const job = state.job;
  if (!job) return;
  const pct = job.total ? Math.round((job.done / job.total) * 100) : 0;
  $('#barFill').style.width = `${pct}%`;

  const phaseNames = {
    starting: 'شروع ہو رہا ہے…',
    downloading: 'ڈاؤن لوڈ ہو رہا ہے',
    merging: 'PDF جوڑی جا رہی ہے',
    done: 'مکمل',
    error: 'خرابی',
  };
  $('#jobTitle').textContent =
    job.status === 'done' ? 'PDF تیار ہے' : job.status === 'error' ? 'کام مکمل نہیں ہو سکا' : 'PDF تیار ہو رہی ہے…';
  const outputs = job.outputs || [];
  const pending = outputs.filter((o) => !o.downloaded);

  let status =
    `${phaseNames[job.phase] || job.phase} — ${job.done}/${job.total}` +
    (job.failed ? `، ناکام ${job.failed}` : '') +
    (job.skipped ? `، چھوڑے گئے ${job.skipped}` : '') +
    (job.fallbacks && job.fallbacks.length
      ? `، صفحے سے تیار ${job.fallbacks.length}`
      : '') +
    (job.bytes ? `، ${fmtBytes(job.bytes)}` : '') +
    (job.current && job.status === 'running' ? `\n${job.current}` : '') +
    (job.error ? `\n${job.error}` : '');

  if (job.status === 'done' && pending.length) {
    status += '\nڈاؤن لوڈ مکمل ہوتے ہی فائل app data سے حذف ہو جائے گی۔';
  } else if (job.status === 'done' && outputs.length && !pending.length) {
    status += '\nفائل ڈاؤن لوڈ ہو کر حذف ہو گئی۔';
  }
  $('#jobStatus').textContent = status;

  $('#jobOutputs').innerHTML = outputs
    .map((o) =>
      o.downloaded
        ? `<div class="outdone">
            <span>✓ ${esc(o.name)}</span>
            <span>ڈاؤن لوڈ ہو گئی</span>
          </div>`
        : `<a href="${o.url}" data-index="${o.index}">
            <span>${esc(o.name)}</span>
            <span>${o.pages} صفحات · ${fmtBytes(o.bytes)}</span>
          </a>`
    )
    .join('');

  $('#jobErrors').innerHTML = (job.errors || [])
    .slice(-6)
    .map((e) => `<div>${esc(e.title || e.url || e.group || '')}: ${esc(e.error)}</div>`)
    .join('');
}

async function loadPending() {
  try {
    const res = await fetch('/api/pending');
    const data = await res.json();
    if (data.ok) {
      state.pending = data.items || [];
      renderPending();
    }
  } catch (_) {
    /* ignore */
  }
}

function renderPending() {
  const panel = $('#pendingPanel');
  const items = state.pending || [];
  if (!items.length) {
    panel.classList.add('hidden');
    return;
  }
  panel.classList.remove('hidden');
  const hrs = (ms) => Math.max(0, Math.round(ms / 3600000));
  $('#pendingStatus').textContent =
    `${items.length} فائلیں باقی — ڈاؤن لوڈ مکمل ہوتے ہی حذف ہو جائیں گی۔ (TTL 24h)`;
  $('#pendingList').innerHTML = items
    .map(
      (it) =>
        `<a href="${it.url}" data-job="${it.jobId}" data-index="${it.index}">
          <span>${esc(it.name)}</span>
          <span>${it.pages} صفحات · ${fmtBytes(it.bytes)} · ~${hrs(it.remainingMs)}h باقی</span>
        </a>`
    )
    .join('');
}

function bind() {
  let qTimer = null;
  $('#q').addEventListener('input', (e) => {
    clearTimeout(qTimer);
    const value = e.target.value;
    qTimer = setTimeout(() => {
      state.q = value;
      state.page = 1;
      render();
    }, 180);
  });

  $('#addUrl').addEventListener('click', addUrl);
  $('#urlInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') addUrl();
  });

  $('#cats').addEventListener('click', (e) => {
    const el = e.target.closest('.cat');
    if (!el) return;
    state.category = el.dataset.cat;
    state.page = 1;
    renderCats();
    render();
    closeCats();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  $('#catBtn').addEventListener('click', openCats);
  $('#closeCats').addEventListener('click', closeCats);
  $('#scrim').addEventListener('click', closeCats);

  $('#toggleUrl').addEventListener('click', () => {
    const row = $('#urlRow');
    const open = !row.classList.contains('open');
    row.classList.toggle('open', open);
    $('#toggleUrl').setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) setTimeout(() => $('#urlInput').focus(), 50);
  });

  $('#selToggle').addEventListener('click', () => {
    if (!isMobile()) return;
    setOptions(!$('#selbar').classList.contains('expanded'));
  });

  document.addEventListener('click', (e) => {
    if (!isMobile()) return;
    if ($('#selbar').classList.contains('expanded') && !e.target.closest('#selbar')) {
      setOptions(false);
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeCats();
      setOptions(false);
    }
  });

  window.addEventListener('resize', () => {
    if (!isMobile()) closeCats();
  });

  $('#list').addEventListener('change', (e) => {
    if (e.target.type !== 'checkbox') return;
    const row = e.target.closest('.row');
    const url = row.dataset.url;
    if (e.target.checked) {
      const item = filtered().find((f) => f.url === url) || { url, title: '', category: '' };
      state.selected.set(url, item);
      row.classList.add('checked');
    } else {
      state.selected.delete(url);
      row.classList.remove('checked');
    }
    renderSelection();
  });

  $('#list').addEventListener('click', (e) => {
    if (e.target.closest('a') || e.target.type === 'checkbox') return;
    const row = e.target.closest('.row');
    if (!row) return;
    const cb = row.querySelector('input[type="checkbox"]');
    cb.checked = !cb.checked;
    cb.dispatchEvent(new Event('change', { bubbles: true }));
  });

  $('#pager').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-page]');
    if (!btn || btn.disabled) return;
    state.page = Number(btn.dataset.page);
    render();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  $('#selectAll').addEventListener('click', () => {
    const list = filtered();
    for (const f of list) state.selected.set(f.url, f);
    render();
    toast(`${list.length} فتاویٰ منتخب ہو گئے`);
  });

  $('#clearSel').addEventListener('click', () => {
    state.selected.clear();
    render();
    toast('انتخاب ختم ہو گیا');
  });

  $('#build').addEventListener('click', buildPdf);

  $('#jobOutputs').addEventListener('click', (e) => {
    const link = e.target.closest('a[data-index]');
    if (!link || !state.job) return;
    link.classList.add('downloading');
    toast('ڈاؤن لوڈ شروع — مکمل ہونے پر app data سے حذف ہو جائے گی');
    let tries = 0;
    const timer = setInterval(async () => {
      tries += 1;
      if (!state.job || tries > 15) return clearInterval(timer);
      try {
        const res = await fetch(`/api/jobs/${state.job.id}`);
        const data = await res.json();
        if (data.ok) {
          state.job = data.job;
          renderJob();
          loadPending();
        }
      } catch (_) {
        /* ignore */
      }
    }, 2000);
  });

  $('#pendingRefresh').addEventListener('click', () => loadPending());

  $('#pendingList').addEventListener('click', (e) => {
    const link = e.target.closest('a[data-job]');
    if (!link) return;
    link.classList.add('downloading');
    toast('ڈاؤن لوڈ شروع — مکمل ہونے پر حذف ہو جائے گی');
    let tries = 0;
    const timer = setInterval(async () => {
      tries += 1;
      if (tries > 15) return clearInterval(timer);
      await loadPending();
    }, 2000);
  });

  $('#jobClose').addEventListener('click', () => {
    $('#jobPanel').classList.add('hidden');
    document.body.classList.remove('job-open');
    clearInterval(state.timer);
  });

  $('#reloadCatalog').addEventListener('click', () => {
    state.catalog = null;
    state.selected.clear();
    loadCatalog();
  });
}

async function init() {
  bind();
  await loadStatus();
  await loadCatalog();
  await loadPending();
  registerServiceWorker();
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      /* offline cache optional hai */
    });
  });
}

init();
