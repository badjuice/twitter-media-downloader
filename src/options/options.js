'use strict';
const $ = (id) => document.getElementById(id);
const TOKENS = {
  user: 'The account\'s @name, e.g. someone',
  name: 'The account\'s display name, e.g. Some One',
  type: 'Media type folder name: Videos, GIFs or Images',
  text: 'The post\'s text, without links (shortened to 60 characters)',
  date: 'Date the post was made, as YYYY-MM-DD, so files sort by date',
  time: 'Time the post was made, as HHMMSS',
  id: 'The post\'s number, e.g. 1864212345678901234. Makes every name unique',
  index: 'Position among the post\'s photos or videos: 01, 02… (added automatically when missing)',
  mediaid: 'Twitter\'s ID for the individual photo or video',
};
const SAMPLE = { user: 'someone', name: 'Some One', text: 'Sunset at the beach', id: '1864212345678901234', date: '2026-12-04', time: '143005', index: '01', mediaid: 'GdX3kLwXoAA2b1c', type: 'Images' };
let settings;
let flagTimer;

function flashSaved() {
  $('savedFlag').textContent = 'Saved';
  $('savedFlag').classList.add('on');
  clearTimeout(flagTimer);
  flagTimer = setTimeout(() => $('savedFlag').classList.remove('on'), 1200);
}

async function save(patch) {
  Object.assign(settings, patch);
  await chrome.storage.sync.set(patch);
  flashSaved();
  syncUi();
}

const isCustom = () => settings.organize === 'custom';
const tplKey = () => (isCustom() ? 'template' : 'fileName');

function renderPreview() {
  const clean = (s) => s.replace(/[<>:"\\|?*]/g, ' ').trim();
  const fill = (s) => (s || '').replace(/\{(\w+)\}/g, (m, k) => (k in SAMPLE ? SAMPLE[k] : m));
  const dir = isCustom() ? '' : (RMD.ORGANIZE[settings.organize] ?? RMD.ORGANIZE.user);
  const name = isCustom() ? settings.template : settings.fileName;
  const parts = [settings.folder, fill(dir), fill(name)].map((s) => clean(s || '')).filter(Boolean);
  $('preview').textContent = 'Downloads/' + parts.join('/').replace(/\/+/g, '/') + '.jpg';
}

function syncUi() {
  for (const id of ['preventDuplicates', 'allowIfDeleted', 'gifBar', 'hoverButton', 'alwaysShowButton', 'markSaved', 'saveAs']) $(id).checked = !!settings[id];
  $('allowIfDeleted').disabled = !settings.preventDuplicates;
  for (const seg of document.querySelectorAll('.seg')) {
    for (const b of seg.querySelectorAll('button')) b.setAttribute('aria-checked', String(settings[seg.dataset.key] === b.dataset.v));
  }
  for (const b of $('org').querySelectorAll('button')) b.setAttribute('aria-checked', String(settings.organize === b.dataset.v));
  $('tplLabel').textContent = isCustom() ? 'Folder & file name pattern' : 'File name';
  $('tplHint').innerHTML = isCustom()
    ? 'Use <code>/</code> to make subfolders. Posts with several items get <code>_01</code>, <code>_02</code>… unless you place <code>{index}</code> yourself.'
    : 'Only the file name; the folder comes from the choice above. Posts with several items get <code>_01</code>, <code>_02</code>… unless you place <code>{index}</code> yourself.';
  if (document.activeElement !== $('template')) $('template').value = settings[tplKey()];
  renderPreview();
}

async function init() {
  settings = await RMD.getSettings();
  $('folder').value = settings.folder;
  syncUi();

  let t;
  $('folder').addEventListener('input', () => {
    settings.folder = $('folder').value;
    renderPreview();
    clearTimeout(t);
    t = setTimeout(() => save({ folder: $('folder').value.trim() }), 400);
  });
  $('template').addEventListener('input', () => {
    const key = tplKey();
    settings[key] = $('template').value;
    renderPreview();
    clearTimeout(t);
    t = setTimeout(() => save({ [key]: $('template').value.trim() || RMD.DEFAULTS[key] }), 400);
  });
  $('org').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const patch = { organize: b.dataset.v };
    // Switching to Custom: start from the current structure so nothing changes until edited.
    if (b.dataset.v === 'custom' && settings.organize !== 'custom') {
      const dir = RMD.ORGANIZE[settings.organize] ?? '';
      patch.template = [dir, settings.fileName].filter(Boolean).join('/');
    }
    $('template').blur();
    save(patch);
  });
  for (const id of ['preventDuplicates', 'allowIfDeleted', 'gifBar', 'hoverButton', 'alwaysShowButton', 'markSaved', 'saveAs']) {
    $(id).addEventListener('change', () => save({ [id]: $(id).checked }));
  }
  for (const seg of document.querySelectorAll('.seg')) {
    seg.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (b) save({ [seg.dataset.key]: b.dataset.v });
    });
  }
  for (const [tok, tip] of Object.entries(TOKENS)) {
    const c = document.createElement('button');
    c.type = 'button';
    c.className = 'chip';
    c.textContent = `{${tok}}`;
    c.dataset.tip = tip;
    c.addEventListener('click', () => {
      const el = $('template');
      const s = el.selectionStart ?? el.value.length, e = el.selectionEnd ?? s;
      el.setRangeText(`{${tok}}`, s, e, 'end');
      el.focus();
      el.dispatchEvent(new Event('input'));
    });
    $('chips').appendChild(c);
  }
  initHistory();
}


// ---------------------------------------------------------------- pages (sidebar)

function showPage(name) {
  const pages = ['settings', 'history', 'changelog'];
  if (!pages.includes(name)) name = 'settings';
  for (const p of document.querySelectorAll('.page')) p.hidden = p.dataset.page !== name;
  for (const a of document.querySelectorAll('.nav a')) {
    if (a.dataset.page === name) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', () => showPage(location.hash.slice(1)));

// ---------------------------------------------------------------- history

const KIND = { video: 'Video', gif: 'GIF', image: 'Image' };
const ICON = {
  folder: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
  trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>',
};
let all = [];
let shown = 100;
let kindFilter = '';

const kindOf = (h) => h.kind || (h.key.startsWith('img:') ? 'image' : 'video');

function ago(t) {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  const m = Math.round(s / 60); if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60); if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24); if (d < 30) return `${d} d ago`;
  return new Date(t).toLocaleDateString();
}

async function loadHistory() {
  const data = await chrome.storage.local.get(null);
  all = Object.entries(data)
    .filter(([k]) => k.startsWith('h:'))
    .map(([k, v]) => ({ key: k.slice(2), ...v }))
    .sort((a, b) => (b.t || 0) - (a.t || 0));
  // Entries saved before sizes were recorded: take the size from the browser's download list.
  if (all.some((h) => !h.bytes && h.downloadId != null)) {
    const list = await chrome.downloads.search({ limit: 0 }).catch(() => []);
    dlBytes = new Map(list.map((d) => [d.id, d.fileSize > 0 ? d.fileSize : d.totalBytes > 0 ? d.totalBytes : 0]));
  }
  renderStats();
  renderHistory();
}

let dlBytes = new Map(); // browser download id -> file size
const fmtBytes = (n) => {
  if (n < 1e6) return Math.max(1, Math.round(n / 1024)) + ' KB';
  if (n < 1e9) return (n / 1048576).toFixed(n < 1e8 ? 1 : 0) + ' MB';
  if (n < 1e12) return (n / 1073741824).toFixed(n < 1e11 ? 2 : 1) + ' GB';
  return (n / 1099511627776).toFixed(2) + ' TB';
};
function renderStats() {
  const c = { video: 0, gif: 0, image: 0 };
  for (const h of all) c[kindOf(h)] = (c[kindOf(h)] || 0) + 1;
  // Total size of everything downloaded. Old entries whose size is no longer known make it a floor (≥).
  let bytes = 0, unknown = 0;
  for (const h of all) { const n = h.bytes || dlBytes.get(h.downloadId) || 0; if (n) bytes += n; else unknown++; }
  const total = !all.length ? '0 KB' : !bytes ? '—' : (unknown ? '≥ ' : '') + fmtBytes(bytes);
  const tip = !unknown ? 'Total size of every file in the history'
    : `Total size of the files in the history. ${unknown} older ${unknown === 1 ? 'entry has' : 'entries have'} no recorded size (no longer in the browser's download list), so the real total is higher.`;
  const stats = [['orange', all.length, 'Saved in total'], ['violet', total, 'Total downloaded', tip], ['blue', c.video, 'Videos'], ['pink', c.gif, 'GIFs'], ['teal', c.image, 'Images']];
  $('stats').innerHTML = stats.map(([tone, n, l, t]) => `<div class="stat tone-${tone}"${t ? ` title="${t.replace(/"/g, '&quot;')}"` : ''}><b>${n}</b><span>${l}</span></div>`).join('');
}

// History is shown as collapsible days; files saved from the same post form an expandable stack.
const TAG = { video: 'Video', gif: 'GIF', image: 'Image', mixed: 'Mixed' };
const PLURAL = { video: ['video', 'videos'], gif: ['GIF', 'GIFs'], image: ['image', 'images'] };
const CHEV = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>';
const pad2 = (n) => String(n).padStart(2, '0');
const dayKey = (t) => { const d = new Date(t || 0); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

function dayLabel(key) {
  if (key === dayKey(Date.now())) return 'Today';
  if (key === dayKey(Date.now() - 864e5)) return 'Yesterday';
  const d = new Date(key + 'T00:00:00');
  if (isNaN(d)) return key;
  return d.toLocaleDateString(undefined, {
    weekday: 'long', day: 'numeric', month: 'long',
    year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric',
  });
}

let collapsedDays = new Set();
try { collapsedDays = new Set(JSON.parse(localStorage.getItem('tmd.collapsedDays') || '[]')); } catch {}
const saveCollapsed = () => { try { localStorage.setItem('tmd.collapsedDays', JSON.stringify([...collapsedDays])); } catch {} };
const openStacks = new Set();

function groupHistory(list) {
  const days = [];
  const byDay = new Map();
  for (const h of list) {
    const dk = dayKey(h.t);
    let day = byDay.get(dk);
    if (!day) { day = { key: dk, groups: [], byPost: new Map(), n: 0 }; byDay.set(dk, day); days.push(day); }
    const gid = h.post ? 'p:' + h.post : 'k:' + h.key;
    let g = day.byPost.get(gid);
    if (!g) { g = { id: dk + '|' + gid, items: [] }; day.byPost.set(gid, g); day.groups.push(g); }
    g.items.push(h);
    day.n++;
  }
  for (const d of days) for (const g of d.groups) g.items.sort((a, b) => (a.index || 0) - (b.index || 0));
  return days;
}

function thumbEl(h, kind, count) {
  const th = el('span', 'th kind ' + kind + (count > 1 ? ' stack' : ''));
  if (h.thumb) {
    const img = el('img');
    img.src = h.thumb; img.alt = ''; img.loading = 'lazy';
    img.addEventListener('error', () => img.remove());
    th.appendChild(img);
  }
  th.appendChild(el('span', 'ktag', TAG[kind] || 'File'));
  if (count > 1) th.appendChild(el('span', 'cnt', '×' + count));
  return th;
}

function smallLine(parts) {
  const small = el('small');
  parts.filter(Boolean).forEach((b, i) => { if (i) small.append('·'); small.append(b); });
  return small;
}

function postLink(h, text) {
  const a = el('a', null, text);
  if (h.permalink) { a.href = 'https://x.com' + h.permalink; a.target = '_blank'; a.rel = 'noopener'; }
  return a;
}

function whenEl(h) {
  if (!h.t) return null;
  const w = el('span', null, ago(h.t));
  w.title = new Date(h.t).toLocaleString();
  return w;
}

function actionsEl(revealKey, forgetKeys, forgetTitle) {
  const act = el('div', 'row-act');
  const show = el('button', 'btn icon info');
  show.innerHTML = ICON.folder; show.title = 'Show in folder';
  show.addEventListener('click', async () => {
    const r = await chrome.runtime.sendMessage({ type: 'reveal', key: revealKey });
    if (!r?.ok) { show.disabled = true; show.title = "The file isn't in the browser's download list anymore"; }
  });
  const rm = el('button', 'btn icon danger');
  rm.innerHTML = ICON.trash; rm.title = forgetTitle;
  rm.addEventListener('click', () => chrome.storage.local.remove(forgetKeys.map((k) => 'h:' + k)));
  act.append(show, rm);
  return act;
}

function itemRow(h, child) {
  const kind = kindOf(h);
  const li = el('li', 'hrow kind ' + kind + (child ? ' child' : ''));
  const meta = el('div', 'meta');
  const fileName = h.file ? h.file.split('/').pop() : '';
  const title = child ? (fileName || `${TAG[kind]} ${h.index || ''}`) : (h.title || h.key);
  const k = el('span', 'k', TAG[kind] + (h.count > 1 ? ` ${h.index}/${h.count}` : ''));
  const sub = !child && h.sub ? el('span', 'sub-tag', '@' + h.sub) : null;
  let f = null;
  if (!child && fileName) { f = el('span', 'f', fileName); f.title = h.path || h.file; }
  if (child && h.path) li.title = h.path;
  meta.append(postLink(h, title), smallLine([sub, k, whenEl(h), f]));
  li.append(thumbEl(h, kind, 1), meta, actionsEl(h.key, [h.key], 'Forget (it can be downloaded again)'));
  return li;
}

function stackEl(g) {
  const first = g.items[0];
  const kinds = {};
  for (const h of g.items) kinds[kindOf(h)] = (kinds[kindOf(h)] || 0) + 1;
  const kindNames = Object.keys(kinds);
  const kind = kindNames.length === 1 ? kindNames[0] : 'mixed';
  const open = openStacks.has(g.id);

  const li = el('li', 'stack-g' + (open ? ' open' : ''));
  const head = el('div', 'hrow head kind ' + kind);
  head.setAttribute('role', 'button');
  head.tabIndex = 0;
  head.setAttribute('aria-expanded', String(open));
  head.title = open ? 'Collapse' : 'Show the files from this post';

  const meta = el('div', 'meta');
  const files = el('span', 'k', `${g.items.length} files`);
  const breakdown = kindNames.length > 1
    ? el('span', null, kindNames.map((k) => `${kinds[k]} ${PLURAL[k]?.[kinds[k] === 1 ? 0 : 1] || k}`).join(', '))
    : null;
  meta.append(postLink(first, first.title || first.key),
    smallLine([first.sub ? el('span', 'sub-tag', '@' + first.sub) : null, files, breakdown, whenEl(first)]));

  const act = actionsEl(first.key, g.items.map((h) => h.key), `Forget all ${g.items.length} files from this post`);
  const chev = el('button', 'btn icon ghost chev');
  chev.innerHTML = CHEV;
  chev.title = 'Expand / collapse';
  act.prepend(chev);

  head.append(thumbEl(first, kind, g.items.length), meta, act);
  const kids = el('ul', 'kids');
  for (const h of g.items) kids.appendChild(itemRow(h, true));
  kids.hidden = !open;

  const toggle = () => {
    const now = !openStacks.has(g.id);
    if (now) openStacks.add(g.id); else openStacks.delete(g.id);
    li.classList.toggle('open', now);
    kids.hidden = !now;
    head.setAttribute('aria-expanded', String(now));
    head.title = now ? 'Collapse' : 'Show the files from this post';
  };
  head.addEventListener('click', (e) => {
    if (e.target.closest('a') || (e.target.closest('button') && !e.target.closest('.chev'))) return;
    toggle();
  });
  head.addEventListener('keydown', (e) => {
    if (e.target === head && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); toggle(); }
  });
  li.append(head, kids);
  return li;
}

function renderHistory() {
  const q = $('search').value.trim().toLowerCase();
  let list = all;
  if (kindFilter) list = list.filter((h) => kindOf(h) === kindFilter);
  if (q) list = list.filter((h) => `${h.title} ${h.sub} ${h.file} ${h.key}`.toLowerCase().includes(q));
  $('empty').hidden = list.length > 0;
  $('empty').textContent = all.length ? 'No matches.' : 'Nothing downloaded yet.';

  const ul = $('history');
  ul.textContent = '';
  let budget = shown; // counts posts shown in expanded days
  let more = false;
  for (const day of groupHistory(list)) {
    const collapsed = collapsedDays.has(day.key);
    if (!collapsed && budget <= 0) { more = true; break; }
    const li = el('li', 'day' + (collapsed ? ' collapsed' : ''));
    const head = el('button', 'day-h');
    head.type = 'button';
    head.setAttribute('aria-expanded', String(!collapsed));
    head.innerHTML = CHEV;
    head.append(el('span', 'dl', dayLabel(day.key)), el('span', 'pill-count', String(day.n)));
    head.title = collapsed ? 'Expand this day' : 'Collapse this day';
    head.addEventListener('click', () => {
      if (collapsedDays.has(day.key)) collapsedDays.delete(day.key); else collapsedDays.add(day.key);
      saveCollapsed();
      renderHistory();
    });
    li.appendChild(head);
    if (!collapsed) {
      const items = el('ul', 'day-items');
      for (const g of day.groups) {
        if (budget <= 0) { more = true; break; }
        budget--;
        items.appendChild(g.items.length > 1 ? stackEl(g) : itemRow(g.items[0], false));
      }
      li.appendChild(items);
    }
    ul.appendChild(li);
  }
  $('more').hidden = !more;
}

// Shows why hiding the browser's download bubble failed, if it did.
async function showUiErr() {
  const { uiErr } = await chrome.storage.session.get('uiErr').catch(() => ({}));
  $('uiErr').hidden = !uiErr;
  if (uiErr) $('uiErr').textContent = `The browser refused to hide its download bubble: ${uiErr}. Turn off "Show downloads when they're done" in the browser's download settings instead.`;
}
showUiErr();
chrome.storage.onChanged.addListener((ch, area) => { if (area === 'session' && 'uiErr' in ch) showUiErr(); });

function initHistory() {
  loadHistory();
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area === 'local' && Object.keys(ch).some((k) => k.startsWith('h:'))) loadHistory();
  });
  $('search').addEventListener('input', () => { shown = 100; renderHistory(); });
  $('kindFilter').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    kindFilter = b.dataset.k;
    for (const x of $('kindFilter').children) x.setAttribute('aria-checked', String(x === b));
    shown = 100;
    renderHistory();
  });
  $('more').addEventListener('click', () => { shown += 100; renderHistory(); });
  $('clear').addEventListener('click', () => {
    if (!all.length) return;
    $('cCount').textContent = String(all.length);
    $('confirm').hidden = false;
  });
  $('cNo').addEventListener('click', () => ($('confirm').hidden = true));
  $('cYes').addEventListener('click', async () => {
    await chrome.storage.local.remove(all.map((h) => 'h:' + h.key));
    $('confirm').hidden = true;
  });
}

// ---------------------------------------------------------------- changelog

// Parses the Keep-a-Changelog style CHANGELOG.md shipped with the extension.
function parseChangelog(md) {
  const releases = [];
  let rel = null, grp = null;
  for (const line of md.split(/\r?\n/)) {
    let m;
    if ((m = /^##\s+\[?([^\]\s]+)\]?(?:\s*-\s*(\S+))?/.exec(line))) {
      rel = { version: m[1], date: m[2] || '', groups: [] };
      releases.push(rel);
      grp = null;
    } else if (rel && (m = /^###\s+(.+)/.exec(line))) {
      grp = { type: m[1].trim(), items: [] };
      rel.groups.push(grp);
    } else if (grp && (m = /^\s*[-*]\s+(.+)/.exec(line))) {
      grp.items.push(m[1]);
    } else if (grp && grp.items.length && /^\s{2,}\S/.test(line)) {
      grp.items[grp.items.length - 1] += ' ' + line.trim();
    }
  }
  return releases;
}

// Minimal inline markdown: `code` and **bold**, everything else as text.
function inlineMd(text, parent) {
  for (const part of text.split(/(`[^`]+`|\*\*[^*]+\*\*)/)) {
    if (!part) continue;
    if (part.startsWith('`')) { const c = document.createElement('code'); c.textContent = part.slice(1, -1); parent.appendChild(c); }
    else if (part.startsWith('**')) { const b = document.createElement('b'); b.textContent = part.slice(2, -2); parent.appendChild(b); }
    else parent.appendChild(document.createTextNode(part));
  }
}



const GROUP_ORDER = ['added', 'changed', 'removed', 'fixed'];

async function initChangelog() {
  const current = chrome.runtime.getManifest().version;
  $('ver').textContent = 'v' + current;
  const box = $('clog');
  let releases;
  try {
    releases = parseChangelog(await (await fetch(chrome.runtime.getURL('CHANGELOG.md'))).text());
  } catch {
    box.innerHTML = '<p class="muted">Changelog unavailable.</p>';
    return;
  }
  box.textContent = '';
  // Each version folds; the installed one (or the newest) starts open.
  const openVer = releases.some((r) => r.version === current) ? current : releases[0]?.version;
  for (const r of releases) {
    const sec = document.createElement('details');
    sec.className = 'rel' + (r.version === current ? ' current' : '');
    sec.open = r.version === openVer;
    const h = document.createElement('summary');
    h.className = 'rel-h';
    const b = document.createElement('b');
    b.textContent = 'v' + r.version;
    h.appendChild(b);
    if (r.version === current) { const t = document.createElement('span'); t.className = 'tag'; t.textContent = 'Installed'; h.appendChild(t); }
    if (r.date) {
      const t = document.createElement('time');
      t.dateTime = r.date;
      const d = new Date(r.date + 'T00:00:00');
      t.textContent = isNaN(d) ? r.date : d.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
      h.appendChild(t);
    }
    sec.appendChild(h);
    const groups = [...r.groups].sort((a, c) => {
      const ia = GROUP_ORDER.indexOf(a.type.toLowerCase()), ic = GROUP_ORDER.indexOf(c.type.toLowerCase());
      return (ia < 0 ? 99 : ia) - (ic < 0 ? 99 : ic);
    });
    for (const g of groups) {
      if (!g.items.length) continue;
      const row = document.createElement('div');
      row.className = 'grp ' + g.type.toLowerCase();
      const badge = document.createElement('span');
      badge.className = 'badge ' + g.type.toLowerCase();
      badge.textContent = g.type;
      const ul = document.createElement('ul');
      for (const it of g.items) { const li = document.createElement('li'); inlineMd(it, li); ul.appendChild(li); }
      row.append(badge, ul);
      sec.appendChild(row);
    }
    box.appendChild(sec);
  }
}

showPage(location.hash.slice(1));
init();
initChangelog();
