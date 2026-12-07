/* Popup download manager: in progress (a:* in session storage), failed (f:*) and done (h:*) in local storage. */
'use strict';
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const send = (msg) => chrome.runtime.sendMessage(msg).catch(() => undefined);

const P = 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';
const I = {
  retry: `<svg viewBox="0 0 24 24" ${P}><path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4.5V11h-6.5"/></svg>`,
  x: `<svg viewBox="0 0 24 24" ${P}><path d="M6 6l12 12M18 6 6 18"/></svg>`,
  trash: `<svg viewBox="0 0 24 24" ${P}><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>`,
  folder: `<svg viewBox="0 0 24 24" ${P}><path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>`,
  ext: `<svg viewBox="0 0 24 24" ${P}><path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>`,
  check: `<svg viewBox="0 0 24 24" ${P} stroke-width="3.2"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>`,
  cross: `<svg viewBox="0 0 24 24" ${P} stroke-width="3.2"><path d="M7 7l10 10M17 7 7 17"/></svg>`,
  down: `<svg viewBox="0 0 24 24" ${P} stroke-width="3"><path d="M12 5v12M7 12l5 5 5-5"/></svg>`,
  inbox: `<svg viewBox="0 0 24 24" ${P}><path d="M3 13h5l1.5 2.5h5L16 13h5"/><path d="M5.5 5h13L21 13v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-5z"/></svg>`,
  party: `<svg viewBox="0 0 24 24" ${P}><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>`,
};
const KIND = { video: 'Video', gif: 'GIF', image: 'Image' };

let state = { active: [], failed: [], done: [] };
let tab = null; // chosen by the user, or picked automatically on open
let query = '';
let confirming = null; // {tab, bulk} while "Clear list" waits for an answer
let confirmT = 0;
const DONE_LIMIT = 40;

function ago(t) {
  if (!t) return '';
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  const m = Math.round(s / 60); if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60); if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24); if (d < 30) return `${d} d ago`;
  return new Date(t).toLocaleDateString();
}

function openOptions(page) {
  chrome.tabs.create({ url: chrome.runtime.getURL(`src/options/options.html#${page}`) });
  window.close();
}

async function load() {
  let sess = {}, local = {};
  try {
    [sess, local] = await Promise.all([chrome.storage.session.get(null), chrome.storage.local.get(null)]);
  } catch (e) {
    showProblem({ msg: RMD.errors.friendly(e) });
  }
  // Problems affecting every download (e.g. a full disk), reported by the background, for 30 minutes.
  showProblem(sess.problem && Date.now() - sess.problem.t < 30 * 60000 ? sess.problem : null);
  const active = [], failed = [], done = [];
  for (const [k, v] of Object.entries(sess)) if (k.startsWith('a:')) active.push(v);
  const activeKeys = new Set(active.map((a) => a.key));
  for (const [k, v] of Object.entries(local)) {
    if (k.startsWith('f:')) failed.push(v);
    // `hidden` = removed from this list only; it's still remembered as downloaded (no duplicates).
    else if (k.startsWith('h:') && !v?.hidden && !activeKeys.has(k.slice(2))) done.push({ key: k.slice(2), ...v });
  }
  active.sort((a, b) => a.t - b.t);
  failed.sort((a, b) => b.t - a.t);
  done.sort((a, b) => (b.tDone || b.t || 0) - (a.tDone || a.t || 0));
  state = { active, failed, done };
  if (!tab) tab = active.length ? 'active' : failed.length ? 'failed' : 'done';
  render();
}

let loadT = 0;
const scheduleLoad = () => { clearTimeout(loadT); loadT = setTimeout(load, 120); };
chrome.storage.onChanged.addListener((ch, area) => {
  if (area === 'sync') return syncToggles();
  if (Object.keys(ch).some((k) => /^[afh]:/.test(k))) scheduleLoad();
});

// ---------------------------------------------------------------- rendering

function thumb(r, status) {
  const kind = r.kind || 'image';
  const st = status === 'done' ? I.check : status === 'failed' ? I.cross : I.down;
  return `<span class="th">` + (r.thumb ? `<img src="${esc(r.thumb)}" alt="" loading="lazy">` : '') +
    `<span class="ktag">${KIND[kind] || 'File'}</span><span class="st">${st}</span></span>`;
}

function metaLine(r) {
  const bits = [];
  if (r.sub) bits.push(`<span class="sub-tag">@${esc(r.sub)}</span>`);
  bits.push(`<span class="k">${KIND[r.kind] || 'File'}${r.count > 1 ? ` ${r.index}/${r.count}` : ''}</span>`);
  return bits.join('·');
}

function titleEl(r) {
  const t = esc(r.title || r.key);
  return r.permalink
    ? `<a class="tt" href="https://x.com${esc(r.permalink)}" target="_blank" rel="noopener" title="${t}">${t}</a>`
    : `<span class="tt" title="${t}">${t}</span>`;
}

function rowHtml(r, status) {
  const kind = r.kind || 'image';
  let body = '', acts = '';
  if (status === 'active') {
    const pct = r.pct > 0 ? Math.min(1, r.pct) : null;
    body = `<div class="ms">${metaLine(r)}</div>
      <div class="prog"><div class="track"><div class="fill${pct == null ? ' indet' : ''}" style="width:${pct == null ? 0 : Math.round(pct * 100)}%"></div></div>
      <span class="pc">${pct == null ? esc(r.stage || 'Starting') : esc(r.stage === 'Merging audio & video' ? 'Merging' : Math.round(pct * 100) + '%')}</span></div>`;
    acts = `<button class="btn icon danger" data-act="cancel" title="Cancel">${I.x}</button>`;
  } else if (status === 'failed') {
    body = `<div class="ms">${metaLine(r)}<span>·</span><span>${ago(r.t)}</span></div><span class="reason" title="${esc(r.reason)}">${esc(r.reason)}</span>`;
    // Media removed from the site can't come back, so it gets no Retry button.
    acts = (RMD.errors.isPermanent(r.reason) ? '' : `<button class="btn icon primary" data-act="retry" title="Retry">${I.retry}</button>`) +
      `<button class="btn icon ghost" data-act="dismiss" title="Remove from the failed list">${I.x}</button>`;
  } else {
    body = `<div class="ms">${metaLine(r)}<span>·</span><span>${ago(r.tDone || r.t)}</span></div>`;
    acts = `<button class="btn icon info" data-act="reveal" title="Show in folder">${I.folder}</button>` +
      `<button class="btn icon ghost" data-act="hide" title="Remove from this list (still counts as downloaded)">${I.x}</button>` +
      `<button class="btn icon danger" data-act="forget" title="Forget: it will no longer count as downloaded and can be downloaded again">${I.trash}</button>`;
  }
  return `<li class="it ${status} kind ${esc(kind)}" data-item="${esc(r.key)}">${thumb(r, status)}<div class="mt">${titleEl(r)}${body}</div><div class="acts">${acts}</div></li>`;
}

function renderBar() {
  const bar = $('bar');
  const { active, failed, done } = state;
  // "Clear list" asks first: the bar turns into the question until answered (or for 8 seconds).
  if (confirming && confirming.tab === tab) {
    const n = confirming.bulk === 'clearFailed' ? failed.length : done.length;
    if (!n) confirming = null;
    else {
      const q = confirming.bulk === 'clearFailed'
        ? `Remove ${n} failed download${n === 1 ? '' : 's'} from this list?`
        : `Clear ${n} finished download${n === 1 ? '' : 's'} from this list?`;
      if (bar.dataset.confirm !== q) {
        bar.dataset.confirm = q;
        bar.innerHTML = `<span class="note"></span><span class="sp"></span><button class="btn ghost" data-bulk="confirmNo">Cancel</button><button class="btn danger" data-bulk="confirmYes">${I.x}Clear</button>`;
        bar.querySelector('.note').textContent = q;
        bar.querySelector('.note').title = confirming.bulk === 'clearFailed'
          ? 'They can still be downloaded again from the site.'
          : "They stay in Settings → History and still count as downloaded, so they won't be downloaded twice.";
      }
      return;
    }
  }
  if (bar.dataset.confirm) { delete bar.dataset.confirm; bar.innerHTML = ''; }
  if (tab === 'active') {
    bar.innerHTML = active.length
      ? `<span class="note">${active.length} downloading</span><span class="sp"></span><button class="btn danger" data-bulk="cancelAll">${I.x}Cancel all</button>`
      : '';
  } else if (tab === 'failed') {
    bar.innerHTML = failed.length
      ? (failed.some((r) => !RMD.errors.isPermanent(r.reason)) ? `<button class="btn primary" data-bulk="retryAll">${I.retry}Retry all (${failed.filter((r) => !RMD.errors.isPermanent(r.reason)).length})</button>` : `<span class="note">Removed from the site: can't be retried</span>`) + `<span class="sp"></span><button class="btn ghost" data-bulk="clearFailed" title="Remove every failed item from this list">${I.x}Clear list</button>`
      : '';
  } else {
    if (!done.length) { bar.innerHTML = ''; return; }
    if (!bar.querySelector('input')) {
      bar.innerHTML = `<input type="search" placeholder="Search downloads…" spellcheck="false">` +
        `<button class="btn ghost" data-bulk="hideDone" title="Tidy up: remove everything from this list. Items still count as downloaded, so they won't be downloaded twice.">${I.x}Clear list</button>`;
      const inp = bar.querySelector('input');
      inp.value = query;
      inp.addEventListener('input', () => { query = inp.value.trim().toLowerCase(); renderList(); });
    }
  }
}


const EMPTY = {
  active: ['tone-blue', I.inbox, 'Nothing downloading', 'Hover a post\'s photo or video on Twitter and press the download button, or right-click it.'],
  failed: ['tone-green', I.party, 'No failed downloads', 'Anything that fails shows up here so you can retry it.'],
  done: ['tone-teal', I.inbox, 'Nothing here', "Finished downloads are listed here. Cleared items are still remembered, so they won't be downloaded twice; see them all under Settings → History."],
};

function renderList() {
  const list = $('list');
  let rows = state[tab];
  let extra = '';
  if (tab === 'done') {
    if (query) rows = rows.filter((r) => `${r.title} ${r.sub} ${r.file}`.toLowerCase().includes(query));
    if (rows.length > DONE_LIMIT) {
      extra = `<li class="more-note" data-key="__more">Showing the latest ${DONE_LIMIT} of ${rows.length}</li>`;
      rows = rows.slice(0, DONE_LIMIT);
    }
  }
  const items = rows.map((r) => ({ key: tab + ':' + r.key, html: rowHtml(r, tab) }));
  if (extra) items.push({ key: '__more', html: extra });
  patchList(list, items);
  const empty = $('empty');
  const isEmpty = !rows.length && !(tab === 'done' && query);
  empty.hidden = !isEmpty;
  if (isEmpty) {
    const [tone, icon, title, text] = EMPTY[tab];
    empty.innerHTML = `<span class="tile ${tone}">${icon}</span><b>${title}</b><span>${text}</span>`;
  }
  list.hidden = isEmpty;
}

// ---------------------------------------------------------------- keyed list updates
// Rows are updated in place instead of re-rendering the whole list, so progress bars move
// smoothly and the "waiting" animation never restarts when another row changes.

const INDET_MS = 1200; // matches the .fill.indet animation duration
function syncIndet(fill) {
  // all indeterminate bars run in the same phase, however late they were created
  if (fill.classList.contains('indet')) fill.style.animationDelay = `-${Date.now() % INDET_MS}ms`;
  else fill.style.animationDelay = '';
}

function fromHtml(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  const li = t.content.firstElementChild;
  for (const img of li.querySelectorAll('img')) img.onerror = () => img.remove();
  for (const f of li.querySelectorAll('.fill')) syncIndet(f);
  return li;
}

function withoutProgress(node) {
  const c = node.cloneNode(true);
  c.querySelector('.prog')?.remove();
  return c.outerHTML;
}

// Same row, only the progress changed: update the bar and label without replacing the row.
function patchProgress(li, next) {
  const f = li.querySelector('.fill'), nf = next.querySelector('.fill');
  if (!f || !nf || withoutProgress(li) !== withoutProgress(next)) return false;
  const wasIndet = f.classList.contains('indet');
  const isIndet = nf.classList.contains('indet');
  if (wasIndet !== isIndet) { f.classList.toggle('indet', isIndet); syncIndet(f); }
  if (f.style.width !== nf.style.width) f.style.width = nf.style.width;
  const pc = li.querySelector('.pc'), npc = next.querySelector('.pc');
  if (pc.textContent !== npc.textContent) pc.textContent = npc.textContent;
  return true;
}

function patchList(list, items) {
  const old = new Map();
  for (const li of list.children) old.set(li.dataset.key, li);
  let prev = null;
  for (const { key, html } of items) {
    let li = old.get(key);
    if (li) {
      old.delete(key);
      if (li._html !== html) {
        const next = fromHtml(html);
        next.dataset.key = key;
        if (!patchProgress(li, next)) { li.replaceWith(next); li = next; }
      }
    } else {
      li = fromHtml(html);
      li.dataset.key = key;
    }
    li._html = html;
    const at = prev ? prev.nextSibling : list.firstChild;
    if (li !== at) list.insertBefore(li, at);
    prev = li;
  }
  for (const li of old.values()) li.remove();
}

function showProblem(p) {
  const box = $('problem');
  if (!p) { if (!box.dataset.local) box.hidden = true; return; }
  $('problemMsg').textContent = p.msg;
  box.hidden = false;
}
$('problemX').addEventListener('click', () => {
  $('problem').hidden = true;
  chrome.storage.session.remove('problem').catch(() => {});
});

function render() {
  $('cActive').textContent = state.active.length || '';
  $('cFailed').textContent = state.failed.length || '';
  $('cDone').textContent = state.done.length || '';
  for (const b of document.querySelectorAll('.tabs button')) {
    b.setAttribute('aria-selected', String(b.dataset.tab === tab));
    b.classList.toggle('live', b.dataset.tab === 'active' && state.active.length > 0);
  }
  renderBar();
  renderList();
}

// ---------------------------------------------------------------- actions

document.querySelector('.tabs').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  tab = b.dataset.tab;
  $('bar').innerHTML = '';
  render();
});

document.addEventListener('click', async (e) => {
  const open = e.target.closest('[data-open]');
  if (open) return openOptions(open.dataset.open);

  const bulk = e.target.closest('[data-bulk]')?.dataset.bulk;
  if (bulk === 'clearFailed' || bulk === 'hideDone') {
    confirming = { tab, bulk };
    clearTimeout(confirmT);
    confirmT = setTimeout(() => { confirming = null; renderBar(); }, 8000);
    renderBar();
    return;
  }
  if (bulk === 'confirmNo' || bulk === 'confirmYes') {
    const what = confirming?.bulk;
    confirming = null;
    clearTimeout(confirmT);
    if (bulk === 'confirmYes' && what === 'clearFailed') send({ type: 'clearFailed' });
    if (bulk === 'confirmYes' && what === 'hideDone') hideFromList(state.done.map((r) => r.key));
    renderBar();
    return;
  }
  if (bulk === 'retryAll') send({ type: 'retry' });
  else if (bulk === 'clearFailed') send({ type: 'clearFailed' });
  else if (bulk === 'cancelAll') send({ type: 'cancel' });
  else if (bulk === 'hideDone') { hideFromList(state.done.map((r) => r.key)); }
  if (bulk) return;

  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  const key = btn.closest('.it')?.dataset.item;
  if (!key) return;
  const act = btn.dataset.act;
  btn.disabled = true;
  if (act === 'retry') send({ type: 'retry', keys: [key] });
  else if (act === 'dismiss') send({ type: 'clearFailed', keys: [key] });
  else if (act === 'cancel') send({ type: 'cancel', keys: [key] });
  else if (act === 'forget') chrome.storage.local.remove('h:' + key);
  else if (act === 'hide') hideFromList([key]);
  else if (act === 'reveal') {
    const r = await send({ type: 'reveal', key });
    if (!r?.ok) { btn.title = "The file isn't in the browser's download list anymore"; return; }
    btn.disabled = false;
  }
});

// Visual only: mark history entries hidden so they leave the Done list but still block duplicates.
async function hideFromList(keys) {
  const cur = await chrome.storage.local.get(keys.map((k) => 'h:' + k));
  const patch = {};
  for (const [k, v] of Object.entries(cur)) patch[k] = { ...v, hidden: true };
  if (Object.keys(patch).length) await chrome.storage.local.set(patch);
}

// ---------------------------------------------------------------- quick settings

async function syncToggles() {
  const s = await RMD.getSettings();
  $('qHover').checked = !!s.hoverButton;
  $('qDupes').checked = !!s.preventDuplicates;
}
$('qHover').addEventListener('change', () => chrome.storage.sync.set({ hoverButton: $('qHover').checked }));
$('qDupes').addEventListener('change', () => chrome.storage.sync.set({ preventDuplicates: $('qDupes').checked }));

$('ver').textContent = 'v' + chrome.runtime.getManifest().version;
syncToggles();
load();
setInterval(() => { if (tab !== 'active') renderList(); }, 30000); // keep "x min ago" fresh
