// Runs in the same isolated world as content-script.js.
(() => {
  const current = parseReaderPage(location.href);
  const gid = current?.gid ?? galleryGidFromUrl(location.href);
  if (!gid) return;
  const library = (action, data = {}) => chrome.runtime.sendMessage({ type: 'EHPLUS_LIBRARY', action, gid, ...data });
  const panel = () => document.querySelector('#ehplus-panel');
  const main = () => document.querySelector('#img');
  const appended = '[data-ehplus-reader-page-url][data-ehplus-autopager-page-index]';
  const selector = '#img, ' + appended + ' img[id^="sp-exhentai-img-"]';
  const pageOf = img => parseReaderPage(img.closest(appended)?.dataset.ehplusReaderPageUrl || location.href);
  let en = false;
  const label = (zh, english) => en ? english : zh;
  const node = (tag, text = '') => {
    const element = document.createElement(tag);
    element.textContent = text;
    return element;
  };
  async function init() {
    const prefs = await library('read');
    en = prefs.language === 'en-US';
    const bar = node('div');
    bar.id = 'ehplus-reader-bar';
    if (!current) {
      const host = document.querySelector('#gdt') || document.querySelector('#gd2');
      if (!host) return;
      host.before(bar);
      const refresh = async () => {
        const { entry } = await library('read');
        const total = entry?.pages || currentPageTotalImages();
        const status = entry?.finished ? label('已读完', 'Finished')
          : entry?.lastPageNo ? label('阅读中', 'Reading') : label('未读', 'Unread');
        bar.replaceChildren(node('span', status));
        if (entry?.lastPageUrl && parseReaderPage(entry.lastPageUrl)?.gid === gid) {
          const link = node('a', label('继续阅读 P', 'Continue P') + entry.lastPageNo +
            (total ? ' / ' + total + ' · ' + Math.min(100, Math.floor(entry.lastPageNo * 100 / total)) + '%' : ''));
          link.href = entry.lastPageUrl;
          bar.append(link);
        }
        const history = node('button', label('历史与缓存', 'History & cache'));
        history.onclick = () => chrome.runtime.sendMessage({ type: 'EHPLUS_OPEN_HISTORY' });
        bar.append(history);
      };
      window.addEventListener('focus', () => refresh().catch(() => {}));
      await refresh();
      return;
    }
    const host = document.querySelector('#i3') || main()?.parentElement;
    if (!host) return;
    host.before(bar);
    const pageInput = node('input');
    pageInput.type = 'number';
    pageInput.min = '1';
    pageInput.value = String(current.pageNo);
    pageInput.setAttribute('aria-label', label('页码', 'Page'));
    const total = currentPageTotalImages() || prefs.entry?.pages;
    if (total) pageInput.max = String(total);
    const jump = node('button', label('跳转', 'Go'));
    const fit = node('select');
    fit.setAttribute('aria-label', label('图片尺寸', 'Image size'));
    for (const [value, title] of [['site', label('站点默认', 'Site default')], ['width', label('适应宽度', 'Fit width')], ['original', label('原始尺寸', 'Original size')]]) {
      const option = node('option', title);
      option.value = value;
      fit.append(option);
    }
    fit.value = prefs.fit || 'site';
    const status = node('span');
    status.setAttribute('role', 'status');
    const toggle = (title, checked) => {
      const wrap = node('label');
      const box = node('input');
      box.type = 'checkbox';
      box.checked = checked;
      wrap.append(box, title);
      bar.append(wrap);
      return box;
    };
    bar.append(pageInput, node('span', total ? '/ ' + total : ''), jump, fit);
    const hide = toggle(label('浮窗自动隐藏', 'Auto-hide panel'), prefs.autoHide);
    const keys = toggle(label('快捷键', 'Shortcuts'), prefs.keys);
    const shortcuts = node('details');
    shortcuts.append(node('summary', label('操作说明', 'Help')),
      node('span', label('Shift + PgUp / PgDn 翻页，Shift + ↑ / ↓ 滚动，Alt + J 跳页，Alt + P 切换预加载。双击图片放大或还原。',
        'Shift + PgUp / PgDn turns pages, Shift + ↑ / ↓ scrolls, Alt + J jumps, Alt + P toggles preload. Double-click to zoom.')));
    bar.append(shortcuts, status);
    let timer;
    const wake = () => {
      document.documentElement.classList.remove('ehplus-hide-panel');
      clearTimeout(timer);
      if (hide.checked) timer = setTimeout(() => document.documentElement.classList.add('ehplus-hide-panel'), 2000);
    };
    const apply = () => {
      document.documentElement.dataset.ehplusFit = fit.value;
      wake();
    };
    bar.addEventListener('change', event => {
      if (![keys, fit, hide].includes(event.target)) return;
      apply();
      chrome.runtime.sendMessage({ type: 'EHPLUS_UPDATE_SETTINGS', settings: {
        readerFit: fit.value, readerAutoHide: hide.checked, readerKeys: keys.checked
      }}).catch(() => {});
    });
    document.addEventListener('pointermove', wake, { passive: true });
    apply();
    let active = current.pageNo;
    const progress = globalThis.installReaderProgress?.({
      gid, initial: active, total: total || prefs.entry?.pages, label, go, selector, pageOf
    });
    let pending = 0;
    let saved = '';
    let candidate = '';
    function observe() {
      const images = [...document.querySelectorAll(selector)];
      let best = null;
      let height = 0;
      if (!document.hidden && document.hasFocus()) {
        for (const img of images) {
          const rect = img.getBoundingClientRect();
          const visible = Math.min(innerHeight, rect.bottom) - Math.max(0, rect.top);
          if (visible > height && rect.right > 0 && rect.left < innerWidth) {
            best = img;
            height = visible;
          }
        }
      }
      const page = best && pageOf(best);
      const valid = page?.gid === gid && best.complete && best.naturalWidth > 0 &&
        !/cache-first-placeholder/.test(best.currentSrc || best.src) &&
        height >= Math.min(best.getBoundingClientRect().height, innerHeight) * 0.35;
      const next = valid ? page.url : '';
      if (next === candidate) return;
      candidate = next;
      clearTimeout(pending);
      if (!valid) return;
      active = page.pageNo;
      progress?.visible(active);
      if (document.activeElement !== pageInput) pageInput.value = String(active);
      if (saved === next) return;
      pending = setTimeout(async () => {
        if (document.hidden || !document.hasFocus() || candidate !== next || !best.isConnected) return;
        const url = new URL(next);
        url.searchParams.delete('nl');
        const result = await library('progress', { url: url.href, pages: currentPageTotalImages(), at: Date.now() }).catch(() => null);
        if (result?.ok) {
          saved = next;
          progress?.viewed(page.pageNo);
        } else candidate = '';
      }, 1000);
    }
    let frame = 0;
    function schedule() {
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; observe(); });
    }
    for (const name of ['scroll', 'resize', 'focus', 'blur', 'pageshow']) window.addEventListener(name, schedule, { passive: true });
    document.addEventListener('visibilitychange', observe);
    document.addEventListener('load', schedule, true);
    new MutationObserver(schedule).observe(host.parentNode, { childList: true });
    schedule();
    async function go(no) {
      if (!Number.isSafeInteger(no) || no < 1 || total && no > total) return;
      status.textContent = '';
      const image = [...document.querySelectorAll(selector)].find(item => pageOf(item)?.pageKey === gid + ':' + no);
      if (image) return image.scrollIntoView({ block: 'start' });
      const known = [...document.querySelectorAll('a[href*="/s/"]')].find(link =>
        parseReaderPage(link.href)?.pageKey === gid + ':' + no);
      const url = known?.href || (await library('jump', { pageNo: no })).url;
      if (url && /^https:\/\/(?:e-hentai|exhentai)\.org\//i.test(url) && parseReaderPage(url)?.pageKey === gid + ':' + no) {
        return location.assign(url);
      }
      status.textContent = label('未找到该页链接，请从画廊打开', 'Open this page from the gallery first');
      return false;
    }
    jump.onclick = () => go(pageInput.valueAsNumber);
    pageInput.onkeydown = e => { if (e.key === 'Enter') jump.click(); };
    document.addEventListener('keydown', e => {
      if (!keys.checked || e.target.id === 'ehplus-progress' || e.defaultPrevented || e.ctrlKey || e.metaKey || e.target.closest('input,select,textarea,button,[contenteditable]')) return;
      if (e.altKey && e.code === 'KeyJ') { pageInput.focus(); pageInput.select(); }
      else if (e.altKey && e.code === 'KeyP' && !e.repeat) panel()?.querySelector('[data-setting="preloadEnabled"]')?.click();
      else if (e.shiftKey && ['PageUp', 'PageDown'].includes(e.code)) go(active + (e.code === 'PageUp' ? -1 : 1));
      else if (e.shiftKey && ['ArrowUp', 'ArrowDown'].includes(e.code)) window.scrollBy(0, innerHeight * (e.code === 'ArrowUp' ? -0.8 : 0.8));
      else return;
      e.preventDefault();
      e.stopPropagation();
      wake();
    }, true);
    // Allow a double-click before following the site's single-click page link.
    let clickTimer;
    document.addEventListener('click', e => {
      if (!e.isTrusted || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || !e.target.matches(selector)) return;
      const img = e.target;
      e.preventDefault();
      e.stopImmediatePropagation();
      clearTimeout(clickTimer);
      if (e.detail < 2) clickTimer = setTimeout(() => img.click(), 300);
    }, true);
    document.addEventListener('dblclick', e => {
      if (!e.target.matches(selector)) return;
      e.preventDefault();
      clearTimeout(clickTimer);
      e.target.classList.toggle('ehplus-zoom');
    }, true);
  }
  const start = () => init().catch(error => console.warn('EH-Plus reader', error.message));
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();
