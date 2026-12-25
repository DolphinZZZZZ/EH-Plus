const I18N = {
  'zh-CN': {
    pageTitle: '浏览历史',
    pageFilter: '来源',
    filterAll: '全部',
    filterGallery: '画廊页 /g/',
    filterReader: '阅读页 /s/',
    sortLastVisited: '按最近观看',
    sortVisitCount: '按观看次数',
    clearAll: '清空历史',
    clearConfirm: '确认清空？',
    empty: '暂无浏览历史',
    emptyHint: '打开 E-Hentai / ExHentai 的画廊页或阅读页后，这里会自动记录。',
    countSummary: '{count} / 上限 {limit}',
    visitTimes: '观看 <strong>{count}</strong> 次',
    lastPage: '继续阅读 P{pageNo}',
    lastPageUnknown: '继续阅读',
    deleteEntry: '删除',
    noGalleryUrl: '缺少画廊链接',
    pagesUnit: '{pages} 页',
    loadFailed: '读取浏览历史失败：{message}',
    documentTitle: '浏览历史 - EH-Plus'
  },
  'en-US': {
    pageTitle: 'Browsing History',
    pageFilter: 'Source',
    filterAll: 'All',
    filterGallery: 'Gallery /g/',
    filterReader: 'Reader /s/',
    sortLastVisited: 'By last visited',
    sortVisitCount: 'By visit count',
    clearAll: 'Clear all',
    clearConfirm: 'Confirm clear?',
    empty: 'No browsing history yet',
    emptyHint: 'Open an E-Hentai / ExHentai gallery or reader page and it will be recorded here.',
    countSummary: '{count} / limit {limit}',
    visitTimes: 'Visited <strong>{count}</strong> times',
    lastPage: 'Continue P{pageNo}',
    lastPageUnknown: 'Continue reading',
    deleteEntry: 'Delete',
    noGalleryUrl: 'No gallery link recorded',
    pagesUnit: '{pages} pages',
    loadFailed: 'Failed to load browsing history: {message}',
    documentTitle: 'Browsing History - EH-Plus'
  }
};

// EhViewer 分类色板（EhUtils）。
const CATEGORY_COLORS = {
  doujinshi: '#f44336',
  manga: '#ff9800',
  'artist cg': '#fbc02d',
  'artistcg': '#fbc02d',
  'game cg': '#4caf50',
  'gamecg': '#4caf50',
  western: '#8bc34a',
  'non-h': '#2196f3',
  'image set': '#3f51b5',
  'imageset': '#3f51b5',
  cosplay: '#9c27b0',
  'asian porn': '#9575cd',
  'asianporn': '#9575cd',
  misc: '#f06292',
  private: '#5f5f5f'
};

let language = 'zh-CN';
let sortBy = 'lastVisited';
let pageFilter = 'all';
let loadedEntries = [];
let loadedLimit = 100;
let clearConfirmTimer = null;
let managing = false;
let cache = null;
let generation = 0;
const byId = id => document.getElementById(id);
const text = (zh, en) => language === 'en-US' ? en : zh;
const library = (action, gid, extras = {}) => chrome.runtime.sendMessage({ type: 'EHPLUS_LIBRARY', action, gid, ...extras });
function notice(message = '') {
  byId('notice').textContent = message;
  byId('notice').hidden = !message;
}
function button(title, action) {
  const item = document.createElement('button');
  item.className = 'library-button';
  item.textContent = title;
  item.onclick = async () => {
    item.disabled = true;
    try { await action(); }
    catch (error) { notice(error.message); }
    finally { item.disabled = false; }
  };
  return item;
}
function size(bytes) {
  return bytes >= 1048576 ? (bytes / 1048576).toFixed(1) + ' MiB' : Math.ceil(bytes / 1024) + ' KiB';
}
function readingState(entry) {
  if (entry.finished) return 'finished';
  return entry.lastPageNo ? 'reading' : 'unread';
}

// /s/ 访问产生的历史没有 /g/ 封面时，回退用本地缓存的第一页（gid:1）图片；
// 只读扩展本地缓存，未命中不发起任何页面/图片请求（规划 §10 浏览历史）。
const FIRST_PAGE_COVER_CONCURRENCY = 4;
const firstPageCoverCache = new Map();
const firstPageCoverQueue = [];
let firstPageCoverActive = 0;

document.addEventListener('DOMContentLoaded', () => {
  bindActions();
  refresh();
});

function bindActions() {
  byId('find').oninput = () => render(loadedEntries, loadedLimit);
  byId('progress').onchange = () => byId('progress').value === 'complete' && !cache
    ? refresh() : render(loadedEntries, loadedLimit);
  byId('cache-sort').onchange = () => render(loadedEntries, loadedLimit);
  byId('manage').onclick = () => {
    managing = !managing;
    byId('manage').setAttribute('aria-pressed', String(managing));
    byId('cache-sort').hidden = !managing;
    document.querySelector('.topbar-actions').hidden = managing;
    byId('progress').hidden = managing;
    refresh();
  };
  window.addEventListener('focus', () => refresh());
  chrome.runtime.onMessage.addListener(message => {
    if (message.type === 'EHPLUS_HISTORY_REFRESH') refresh();
  });
  document.querySelectorAll('.sort-btn').forEach((button) => {
    button.addEventListener('click', () => {
      if (button.dataset.sort === sortBy) return;
      sortBy = button.dataset.sort === 'visitCount' ? 'visitCount' : 'lastVisited';
      document.querySelectorAll('.sort-btn').forEach((item) => {
        item.classList.toggle('active', item.dataset.sort === sortBy);
      });
      refresh();
    });
  });

  document.querySelector('[data-role="history-page-filter"]')?.addEventListener('change', (event) => {
    pageFilter = ['g', 's'].includes(event.target.value) ? event.target.value : 'all';
    render(loadedEntries, loadedLimit);
  });

  const clearButton = document.querySelector('[data-role="clear"]');
  clearButton.addEventListener('click', async () => {
    if (!clearButton.classList.contains('confirm')) {
      clearButton.classList.add('confirm');
      clearButton.textContent = t('clearConfirm');
      clearTimeout(clearConfirmTimer);
      clearConfirmTimer = setTimeout(() => resetClearButton(clearButton), 5000);
      return;
    }

    clearTimeout(clearConfirmTimer);
    resetClearButton(clearButton);
    await chrome.runtime.sendMessage({ type: 'EHPLUS_HISTORY_CLEAR' }).catch(() => null);
    refresh();
  });
}

function resetClearButton(button) {
  button.classList.remove('confirm');
  button.textContent = t('clearAll');
}

async function refresh() {
  const request = ++generation;
  const scroll = window.scrollY;
  notice();
  const errorNode = document.querySelector('[data-role="error"]');
  errorNode.hidden = true;

  let response = null;
  try {
    response = await chrome.runtime.sendMessage({ type: 'EHPLUS_HISTORY_LIST', sortBy });
  } catch (error) {
    response = { ok: false, error: error?.message ?? String(error) };
  }

  if (request !== generation) return;
  if (!response?.ok) {
    errorNode.hidden = false;
    errorNode.textContent = t('loadFailed', { message: response?.error ?? 'unknown' });
    return;
  }

  language = response.language === 'en-US' ? 'en-US' : 'zh-CN';
  applyLanguage();
  loadedEntries = response.entries ?? [];
  loadedLimit = response.limit ?? 100;
  cache = null;
  if (managing || byId('progress').value === 'complete') {
    notice(text('正在读取画廊索引…', 'Reading gallery indexes…'));
    const result = await library('cache').catch(() => null);
    if (request !== generation) return;
    if (!result?.ok) {
      notice(text('索引读取失败，请重试', 'Index unavailable. Please retry.'));
      return;
    }
    cache = new Map(result.groups.map(group => [group.gid, group]));
    for (const gid of result.pins) {
      if (!cache.has(gid)) cache.set(gid, { gid, cached: [], bytes: 0, pinned: true });
    }
    notice();
  }
  render(loadedEntries, loadedLimit);
  window.scrollTo(0, scroll);
}

function applyLanguage() {
  document.documentElement.lang = language;
  document.title = t('documentTitle');
  byId('find').placeholder = text('搜索标题、上传者或画廊编号', 'Search titles, uploaders or IDs');
  byId('manage').textContent = managing ? text('返回浏览历史', 'Back to history') : text('画廊缓存管理', 'Manage cache');
  const options = text(['全部进度','未读','未读完','已读完','已完整缓存','占用大小','最近阅读'],
    ['All progress','Unread','In progress','Finished','Fully cached','Storage used','Last read']);
  document.querySelectorAll('.library-tools option').forEach((option, i) => { option.textContent = options[i]; });
  document.querySelectorAll('[data-i18n]').forEach((node) => {
    node.textContent = t(node.dataset.i18n);
  });
}

function render(entries, limit) {
  const list = document.querySelector('[data-role="list"]');
  const empty = document.querySelector('[data-role="empty"]');
  const count = document.querySelector('[data-role="count"]');
  const visibleEntries = filterEntries(entries);

  count.textContent = managing ? visibleEntries.length + text(' 个画廊 · ', ' galleries · ') +
    size(visibleEntries.reduce((sum, row) => sum + row.group.bytes, 0))
    : t('countSummary', { count: String(visibleEntries.length), limit: String(limit) });
  document.querySelector('[data-i18n="pageTitle"]').textContent = managing ? text('画廊缓存', 'Gallery cache') : t('pageTitle');
  document.querySelector('[data-i18n="empty"]').textContent = byId('find').value || managing || byId('progress').value !== 'all'
    ? text('没有符合条件的画廊', 'No matching galleries') : t('empty');
  document.querySelector('.empty-hint').hidden = managing || Boolean(byId('find').value);
  empty.hidden = visibleEntries.length > 0;
  list.replaceChildren(...visibleEntries.map(buildCard));
}

function filterEntries(entries) {
  const query = byId('find').value.trim().toLowerCase();
  const filter = byId('progress').value;
  if (managing) {
    const history = new Map(entries.map(row => [row.gid, row]));
    entries = [...(cache?.values() || [])].filter(group => group.cached.length || group.pinned)
      .map(group => ({ gid: group.gid, title: group.title, ...history.get(group.gid), group }));
    const key = row => byId('cache-sort').value === 'size' ? row.group.bytes : row.historyLastVisitedAt || row.group.lastAccess || 0;
    entries.sort((a, b) => key(b) - key(a));
  }
  return entries.filter(entry => {
    if (query && ![entry.title, entry.titleJpn, entry.gid, entry.uploader].some(field =>
      String(field ?? '').toLowerCase().includes(query))) return false;
    if (managing) return true;
    if (!(pageFilter === 'all' || entry.sourcePageType === pageFilter)) return false;
    if (filter === 'complete') {
      const cached = cache?.get(entry.gid)?.cached || [];
      return entry.pages && cached.length >= entry.pages && cached[entry.pages - 1] === entry.pages;
    }
    return filter === 'all' || readingState(entry) === filter;
  });
}

function missingPages(entry) {
  if (!entry.pages) return text('总页数未知', 'Total pages unknown');
  const parts = [];
  let start = 1;
  for (const no of [...entry.group.cached, entry.pages + 1]) {
    if (start > entry.pages) break;
    const end = Math.min(entry.pages, no - 1);
    if (end >= start) parts.push(start === end ? String(start) : start + '–' + end);
    start = no + 1;
  }
  return parts.length ? text('缺页 ', 'Missing ') + parts.join(', ') : text('已完整缓存', 'Fully cached');
}

function cacheInfo(entry) {
  const group = entry.group;
  const box = document.createElement('div');
  box.className = 'cache-info';
  const summary = document.createElement('strong');
  summary.textContent = text('缓存 ', 'Cached ') + group.cached.length + ' / ' + (entry.pages || '?') + ' · ' +
    size(group.bytes) + (group.pinned ? text(' · 已固定', ' · Pinned') : '') +
    (group.shared ? text(' · 共享 ', ' · Shared ') + group.shared : '');
  const details = document.createElement('details');
  const label = document.createElement('summary');
  label.textContent = text('查看缺页', 'Missing pages');
  details.append(label, missingPages(entry));
  box.append(summary, details);
  return box;
}

async function changeEntry(action, entry, extras) {
  const response = await library(action, entry.gid, extras);
  if (!response.ok) throw new Error(text('操作未完成，请刷新后重试', 'Refresh and retry'));
  await refresh();
}

function buildCard(entry) {
  const item = document.createElement('li');
  const card = document.createElement('article');
  card.className = 'history-card';

  card.append(buildThumb(entry), buildBody(entry));
  item.appendChild(card);
  return item;
}

function buildThumb(entry) {
  const thumb = document.createElement('div');
  thumb.className = 'card-thumb';

  if (entry.thumbUrl) {
    thumb.appendChild(buildThumbImage(entry.thumbUrl, thumb));
  } else {
    thumb.appendChild(thumbFallback());
    queueFirstPageCover(entry.gid, thumb);
  }

  return thumb;
}

function buildThumbImage(url, thumb) {
  const img = document.createElement('img');
  img.src = url;
  img.alt = '';
  img.loading = 'lazy';
  img.referrerPolicy = 'no-referrer';
  img.addEventListener('error', () => {
    img.remove();
    thumb.appendChild(thumbFallback());
  }, { once: true });
  return img;
}

function queueFirstPageCover(gid, thumb) {
  if (!/^\d+$/.test(String(gid ?? ''))) return;
  const cached = firstPageCoverCache.get(gid);
  if (cached !== undefined) {
    if (cached) applyFirstPageCover(thumb, cached);
    return;
  }
  firstPageCoverQueue.push({ gid, thumb });
  drainFirstPageCoverQueue();
}

function drainFirstPageCoverQueue() {
  while (firstPageCoverActive < FIRST_PAGE_COVER_CONCURRENCY && firstPageCoverQueue.length > 0) {
    const { gid, thumb } = firstPageCoverQueue.shift();
    firstPageCoverActive += 1;
    queryFirstPageCover(gid)
      .then((url) => {
        firstPageCoverCache.set(gid, url);
        if (url) applyFirstPageCover(thumb, url);
      })
      .catch(() => {})
      .finally(() => {
        firstPageCoverActive -= 1;
        drainFirstPageCoverQueue();
      });
  }
}

async function queryFirstPageCover(gid) {
  const response = await chrome.runtime.sendMessage({
    type: 'EHPLUS_INTERNAL_CACHE_QUERY',
    pageKey: `${gid}:1`,
    responseMode: 'url'
  }).catch(() => null);
  const url = response?.hit === true ? response?.delivery?.url : '';
  return typeof url === 'string' && /^(data:|blob:|chrome-extension:)/.test(url) ? url : '';
}

function applyFirstPageCover(thumb, url) {
  thumb.querySelector('.thumb-fallback')?.remove();
  thumb.appendChild(buildThumbImage(url, thumb));
}

function thumbFallback() {
  const fallback = document.createElement('span');
  fallback.className = 'thumb-fallback';
  fallback.textContent = 'EH';
  return fallback;
}

function buildBody(entry) {
  const body = document.createElement('div');
  body.className = 'card-body';

  // 点击标题始终打开画廊页；无画廊链接时禁用（规划 §584-§588）。
  const title = entry.galleryUrl ? document.createElement('a') : document.createElement('p');
  title.className = 'card-title';
  title.textContent = entry.title || entry.titleJpn || entry.gid;
  if (entry.galleryUrl) {
    title.href = entry.galleryUrl;
    title.target = '_blank';
    title.rel = 'noopener noreferrer';
  } else {
    title.classList.add('disabled');
    title.title = t('noGalleryUrl');
  }
  body.appendChild(title);

  if (entry.titleJpn && entry.titleJpn !== entry.title) {
    const subtitle = document.createElement('div');
    subtitle.className = 'card-subtitle';
    subtitle.textContent = entry.titleJpn;
    body.appendChild(subtitle);
  }

  if (entry.uploader) {
    const uploader = document.createElement('div');
    uploader.className = 'card-uploader';
    uploader.textContent = entry.uploader;
    body.appendChild(uploader);
  }

  const ratingRow = buildRatingRow(entry);
  if (ratingRow) body.appendChild(ratingRow);
  body.appendChild(buildMetaRow(entry));
  if (entry.group) body.append(cacheInfo(entry));
  else {
    const row = document.createElement('div');
    row.className = 'read-progress';
    row.textContent = (entry.favorite ? '★ ' : '') + (entry.finished ? text('已读完', 'Finished')
      : entry.lastPageNo ? text('阅读中', 'Reading') : text('未读', 'Unread'));
    if (entry.lastPageNo && entry.pages) {
      const meter = document.createElement('progress');
      meter.max = entry.pages;
      meter.value = entry.lastPageNo;
      row.append(meter, entry.lastPageNo + ' / ' + entry.pages + ' · ' + Math.floor(100 * meter.position) + '%');
    }
    body.append(row);
  }
  body.appendChild(buildActions(entry));
  return body;
}

function buildRatingRow(entry) {
  if (!Number.isFinite(entry.rating)) return null;

  const row = document.createElement('div');
  row.className = 'card-rating-row';

  const stars = document.createElement('span');
  stars.className = 'stars';
  stars.textContent = '★★★★★';
  const fill = document.createElement('span');
  fill.className = 'stars-fill';
  fill.textContent = '★★★★★';
  fill.style.width = `${Math.max(0, Math.min(1, entry.rating / 5)) * 100}%`;
  stars.appendChild(fill);

  const number = document.createElement('span');
  number.className = 'rating-number';
  number.textContent = entry.rating.toFixed(2);

  row.append(stars, number);
  return row;
}

function buildMetaRow(entry) {
  const row = document.createElement('div');
  row.className = 'card-meta-row';

  if (entry.category) {
    const chip = document.createElement('span');
    chip.className = 'category-chip';
    chip.textContent = entry.category;
    chip.style.background = CATEGORY_COLORS[entry.category.toLowerCase()] ?? '#5f5f5f';
    row.appendChild(chip);
  }

  if (Number.isFinite(entry.pages) && entry.pages > 0) {
    const pages = document.createElement('span');
    pages.className = 'meta-text';
    pages.textContent = t('pagesUnit', { pages: String(entry.pages) });
    row.appendChild(pages);
  }

  const visits = document.createElement('span');
  visits.className = 'visit-badge';
  visits.innerHTML = t('visitTimes', { count: escapeHtml(String(entry.historyVisitCount)) });
  row.appendChild(visits);

  const time = document.createElement('span');
  time.className = 'meta-text';
  time.textContent = formatDateTime(entry.historyLastVisitedAt);
  row.appendChild(time);

  return row;
}

function buildActions(entry) {
  const actions = document.createElement('div');
  actions.className = 'card-actions';

  // “最后阅读页”独立入口；没有 lastPageUrl 时隐藏（规划 §587-§588）。
  if (entry.lastPageUrl) {
    const lastPage = document.createElement('a');
    lastPage.className = 'last-page-btn';
    lastPage.href = entry.lastPageUrl;
    lastPage.target = '_blank';
    lastPage.rel = 'noopener noreferrer';
    lastPage.textContent = Number.isFinite(entry.lastPageNo) && entry.lastPageNo > 0
      ? t('lastPage', { pageNo: String(entry.lastPageNo) })
      : t('lastPageUnknown');
    actions.appendChild(lastPage);
  }

  if (entry.group) {
    const pinned = entry.group.pinned;
    actions.append(button(pinned ? text('取消固定', 'Unpin') : text('固定保留', 'Pin cache'),
      () => changeEntry('pin', entry, { enabled: !pinned })));
    if (!pinned && entry.group.cached.length) actions.append(button(text('清理本画廊', 'Clear images'), async () => {
      const plan = await library('preview', entry.gid);
      if (!plan.ok || !plan.count) return notice(text('没有可单独清理的图片', 'No unshared images to clear'));
      const prompt = text('仅清理本画廊图片？', 'Clear this gallery’s images?') + '\n' +
        (entry.title || entry.gid) + '\n' + plan.count + text(' 张 · ', ' images · ') + size(plan.bytes) +
        text('\n保留阅读进度、历史和其他画廊共用的图片。', '\nKeep progress, history and shared images.');
      if (confirm(prompt)) await changeEntry('clear', entry, { preview: plan.preview });
    }));
    return actions;
  }
  actions.append(button(entry.favorite ? text('取消置顶', 'Unstar') : text('置顶', 'Star'),
    () => changeEntry('favorite', entry, { enabled: !entry.favorite })));
  if (entry.lastPageNo) actions.append(button(text('重置进度', 'Reset progress'), () => {
    if (confirm(text('将此画廊标为未读？', 'Mark this gallery as unread?'))) return changeEntry('reset', entry);
  }));
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'delete-btn';
  remove.textContent = t('deleteEntry');
  remove.addEventListener('click', async () => {
    remove.disabled = true;
    await chrome.runtime.sendMessage({ type: 'EHPLUS_HISTORY_DELETE', gid: entry.gid }).catch(() => null);
    refresh();
  });
  actions.appendChild(remove);

  return actions;
}

function formatDateTime(value) {
  const time = Number(value);
  if (!Number.isFinite(time) || time <= 0) return '';
  const date = new Date(time);
  const pad = (input) => String(input).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[char]));
}

function t(key, params = {}) {
  let text = I18N[language]?.[key] ?? I18N['zh-CN'][key] ?? key;
  for (const [name, value] of Object.entries(params)) {
    text = text.replaceAll(`{${name}}`, value);
  }
  return text;
}
