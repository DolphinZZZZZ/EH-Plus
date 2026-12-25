// Loaded in the reader's isolated world. reading-tools owns visibility, history and navigation.
function installReaderProgress({ gid, initial, total, label, go, selector, pageOf }) {
  if (!Number.isSafeInteger(total) || total < initial || document.getElementById('ehplus-progress')) return;
  const host = document.createElement('div');
  host.id = 'ehplus-progress';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `
    <style>
      :host {
        all: initial; position: fixed; z-index: 2147483646; left: 50%; transform: translateX(-50%);
        bottom: calc(12px + env(safe-area-inset-bottom)); width: min(660px, calc(100vw - 24px));
        color: #f6f6ff; font: 13px/1.4 system-ui, "Segoe UI", sans-serif;
        font-variant-numeric: tabular-nums; direction: ltr; color-scheme: dark;
        transition: opacity 160ms ease; -webkit-font-smoothing: antialiased;
      }
      :host([data-top]) { bottom: auto; top: calc(12px + env(safe-area-inset-top)); }
      :host([data-idle]) { opacity: 0; pointer-events: none; }
      .bar {
        display: flex; align-items: center; gap: 10px; padding: 4px 6px 4px 16px; border-radius: 14px;
        background: rgb(27 28 36 / 94%); box-shadow: 0 2px 6px #0003, 0 8px 28px #0004;
        user-select: none;
      }
      .count { white-space: nowrap; color: #c6c7d6; }
      strong { color: white; font-weight: 650; }
      .percent { min-width: 4ch; color: #d6ccff; text-align: right; }
      .rail { position: relative; flex: 1; min-width: 40px; height: 40px; }
      .track { position: absolute; inset: 15px 7px auto; height: 5px; border-radius: 5px; background: #545563; }
      .fill { height: 100%; border-radius: inherit; background: #b6a2ff; }
      .marks { position: absolute; inset: 25px 7px auto; height: 3px; border-radius: 2px; background-color: #464754; }
      input { accent-color: #d6ccff; position: absolute; inset: 0; width: 100%; height: 40px; margin: 0;
        appearance: none; background: transparent; cursor: pointer; touch-action: pan-y; }
      input::-webkit-slider-thumb { appearance: none; width: 14px; height: 14px; border-radius: 50%;
        background: #fff; box-shadow: 0 0 0 2px #8e71da, 0 1px 5px #0008; transform: translateY(-2px); }
      input:disabled { cursor: default; }
      input:focus-visible, button:focus-visible { outline: 2px solid #cdbcff; outline-offset: -2px; border-radius: 10px; }
      .tools { display: flex; }
      button { display: grid; place-items: center; width: 40px; height: 40px; border: 0; border-radius: 10px;
        padding: 0; background: none; cursor: pointer; color: #c9c9d8; transition: background-color 120ms, scale 120ms; }
      button:hover { background: #393946; color: white; }
      button:active { scale: .96; }
      button[aria-pressed=true] { color: #d5c3ff; background: #463c64; }
      svg { width: 18px; height: 18px; stroke: currentColor; fill: none; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; }
      :host([data-top]) .dock svg { transform: rotate(180deg); }
      .tip { position: absolute; bottom: calc(100% + 8px); padding: 7px 10px; background: #1c1d26;
        border-radius: 10px; box-shadow: 0 4px 16px #0005; text-align: center; pointer-events: none;
        transform: translateX(-50%); width: max-content; max-width: min(230px, 75vw); text-wrap: pretty; }
      :host([data-top]) .tip { top: calc(100% + 8px); bottom: auto; }
      canvas { display: block; margin: 1px auto 6px; max-width: 100%; max-height: 24vh;
        border-radius: 4px; outline: 1px solid rgb(255 255 255 / 10%); }
      [hidden] { display: none; }
      @media(max-width: 440px) { .bar { padding-inline: 8px 3px; gap: 5px; } :host { font-size: 12px; } }
      @media(prefers-reduced-motion: reduce) { :host, button { transition: none; } }
    </style>
    <div class="bar">
      <span class="count"><strong></strong> / <span class="total"></span></span>
      <div class="rail">
        <div class="track"><div class="fill"></div></div><div class="marks"></div>
        <input type="range" min="1" step="1">
      </div>
      <span class="percent"></span>
      <div class="tools">
        <button type="button" class="pin"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 4h8m-7 0v6l-4 4v1h14v-1l-4-4V4M12 15v6"/></svg></button>
        <button type="button" class="dock"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h16M12 20V9m-5 5 5-5 5 5"/></svg></button>
      </div>
      <div class="tip" hidden><canvas hidden></canvas><span role="status"></span></div>
    </div>`;
  const find = css => root.querySelector(css);
  const slider = find('input');
  const tip = find('.tip');
  const canvas = find('canvas');
  const pin = find('.pin');
  const dock = find('.dock');
  const key = 'ehplus_progress_bar';
  let active = initial;
  let cached = new Set();
  const read = new Set();
  const failed = new Set();
  let fixed = false;
  let idleTimer, previewTimer, messageTimer, target;
  let dragging = false;

  slider.max = String(total);
  slider.disabled = total === 1;
  slider.setAttribute('aria-label', label('阅读进度，选择页码跳转', 'Reading progress, select a page'));
  slider.setAttribute('aria-description', label('绿色已缓存 · 紫色已读 · 红色加载失败 · 灰色未缓存',
    'Green cached · Purple read · Red failed · Grey uncached'));
  find('.total').textContent = String(total);

  function display(no) {
    const percentage = Math.floor(no * 100 / total) + '%';
    find('strong').textContent = 'P' + no;
    find('.percent').textContent = percentage;
    find('.fill').style.width = (no * 100 / total) + '%';
    if (slider.valueAsNumber !== no) slider.value = String(no);
    slider.setAttribute('aria-valuetext', no + ' / ' + total + ' · ' + percentage);
  }

  function marks() {
    // At most one marker per CSS pixel, even for very large galleries.
    const width = Math.max(1, Math.min(total, Math.round(find('.marks').clientWidth || 600)));
    const cells = new Array(width).fill('transparent');
    for (const [pages, color] of [[cached, '#56d6a1'], [read, '#bd9cff'], [failed, '#ff787c']]) {
      for (const n of pages) if (n >= 1 && n <= total) cells[Math.floor((n - 1) * width / total)] = color;
    }
    const stops = [];
    let start = 0;
    for (let i = 1; i <= width; i++) {
      if (cells[i] === cells[start]) continue;
      stops.push(cells[start] + ' ' + (start * 100 / width) + '% ' + (i * 100 / width) + '%');
      start = i;
    }
    find('.marks').style.backgroundImage = 'linear-gradient(90deg,' + stops.join(',') + ')';
  }

  function syncRecords(state) {
    cached = new Set();
    for (const row of state?.storage?.readerRecords || []) {
      if (String(row.gid) !== gid) continue;
      if (row.hasImage) cached.add(row.pageNo);
      if (row.viewed) read.add(row.pageNo);
    }
    marks();
  }
  function imageStatus(img) {
    if (!img.matches?.(selector)) return;
    const page = pageOf(img);
    if (page?.gid !== gid || !img.complete || /cache-first-placeholder/.test(img.currentSrc || img.src)) return;
    if (img.naturalWidth) failed.delete(page.pageNo);
    else failed.add(page.pageNo);
  }
  function onImage(event) {
    if (event.target.matches?.(selector)) { imageStatus(event.target); marks(); }
  }
  function wake() {
    host.removeAttribute('data-idle');
    clearTimeout(idleTimer);
    if (!fixed) idleTimer = setTimeout(() => {
      if (!dragging && !host.matches(':hover') && !root.querySelector(':focus-visible')) host.setAttribute('data-idle', '');
    }, 3200);
  }
  function preferences(value = {}) {
    fixed = value.fixed === true;
    host.toggleAttribute('data-top', value.top === true);
    pin.setAttribute('aria-pressed', String(fixed));
    pin.title = fixed ? label('恢复自动隐藏', 'Auto-hide') : label('始终显示进度条', 'Keep visible');
    dock.title = value.top ? label('移到底部', 'Move to bottom') : label('移到顶部', 'Move to top');
    for (const button of [pin, dock]) button.setAttribute('aria-label', button.title);
    wake();
  }
  function save(top, fixed) {
    preferences({ top, fixed });
    chrome.storage.local.set({ [key]: { top, fixed } }).catch(() => {});
  }
  pin.onclick = () => save(host.hasAttribute('data-top'), !fixed);
  dock.onclick = () => save(!host.hasAttribute('data-top'), fixed);

  function clearTip() {
    clearTimeout(previewTimer);
    clearTimeout(messageTimer);
    target = null;
    tip.hidden = canvas.hidden = true;
  }
  function showTip(no, message) {
    clearTip();
    target = no;
    find('[role=status]').textContent = message;
    tip.hidden = false;
    const left = slider.getBoundingClientRect().left - host.getBoundingClientRect().left;
    const x = left + 7 + (slider.clientWidth - 14) * (no - 1) / Math.max(1, total - 1);
    const half = Math.max(60, tip.offsetWidth / 2);
    tip.style.left = Math.max(half, Math.min(host.clientWidth - half, x)) + 'px';
  }
  async function thumbnail(no) {
    let img = [...document.querySelectorAll(selector)].find(item =>
      item.complete && item.naturalWidth && !/cache-first-placeholder/.test(item.currentSrc || item.src) &&
      pageOf(item)?.pageKey === gid + ':' + no);
    if (!img && cached.has(no)) {
      const hit = await queryInternalPageCache(gid + ':' + no, '', { countStats: false });
      if (target !== no || !isUsableCacheHit(hit)) return;
      img = new Image();
      img.src = hit.delivery.url;
      await img.decode();
    }
    if (target !== no || !img || !img.naturalHeight) return;
    const scale = Math.min(1, 96 / img.naturalWidth, 128 / img.naturalHeight);
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    canvas.hidden = false;
  }
  function preview(no) {
    if (no === target) return;
    const status = [read.has(no) && label('已读', 'Read'),
      failed.has(no) ? label('加载失败', 'Failed') :
        cached.has(no) ? label('已缓存', 'Cached') : label('未缓存', 'Uncached')];
    showTip(no, ['P' + no, ...status].filter(Boolean).join(' · '));
    previewTimer = setTimeout(() => thumbnail(no).catch(() => {}), 180);
  }
  slider.onpointermove = event => {
    if (dragging || event.pointerType === 'touch') return;
    const rect = slider.getBoundingClientRect();
    const f = (event.clientX - rect.left - 7) / Math.max(1, rect.width - 14);
    preview(1 + Math.round(Math.min(1, Math.max(0, f)) * (total - 1)));
  };
  slider.onpointerdown = () => { dragging = true; wake(); };
  slider.onpointerleave = () => { if (!dragging) clearTip(); };
  slider.oninput = () => {
    dragging = true;
    display(slider.valueAsNumber);
    preview(slider.valueAsNumber);
  };
  function cancel() {
    dragging = false;
    clearTip();
    display(active);
    wake();
  }
  window.addEventListener('pointerup', () => {
    // A native range commits after pointerup. Do not reset the value before change.
    if (dragging) setTimeout(() => { if (dragging) cancel(); }, 0);
  });
  window.addEventListener('pointercancel', () => { if (dragging) cancel(); });
  window.addEventListener('blur', cancel);
  slider.onchange = async () => {
    const no = slider.valueAsNumber;
    cancel();
    const ok = await go(no).catch(() => false);
    if (ok === false && !dragging) {
      showTip(no, label('尚无该页链接，请从画廊打开', 'Page link unavailable. Open it from the gallery.'));
      messageTimer = setTimeout(clearTip, 3000);
    }
  };
  slider.onkeydown = event => event.stopPropagation();
  host.addEventListener('pointerleave', wake);
  root.addEventListener('focusin', wake);
  root.addEventListener('focusout', wake);
  for (const name of ['pointermove', 'pointerdown', 'scroll', 'keydown', 'pageshow']) {
    window.addEventListener(name, wake, { passive: true });
  }
  window.addEventListener('resize', marks);
  document.addEventListener('load', onImage, true);
  document.addEventListener('error', onImage, true);
  document.body.append(host);
  document.querySelectorAll(selector).forEach(imageStatus);
  display(active);
  preferences();
  syncRecords(document.querySelector('#ehplus-panel')?.__ehplusState);
  chrome.storage.local.get([key, STATE_KEY]).then(values => {
    preferences(values[key]);
    if (values[STATE_KEY]) syncRecords(values[STATE_KEY]);
  }).catch(() => {});
  chrome.storage.onChanged?.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes[key]) preferences(changes[key].newValue);
    if (changes[STATE_KEY]) syncRecords(changes[STATE_KEY].newValue);
  });
  return {
    visible(no) {
      active = no;
      if (!dragging) display(active);
    },
    viewed(no) { read.add(no); marks(); }
  };
}

