/* Twitter/X page logic: finds posts and their media under the pointer, drives the hover pill, the page
   button, the context menu and jobs. Post data comes from resolve.js (fed by hook.js). */
(function () {
  'use strict';
  if (window.top !== window) return;
  // A copy started by a page that was loading while the extension was reloaded has nothing to talk
  // to (no chrome.storage, no messaging): stop quietly. Refreshing the page loads the new version.
  try { if (!chrome.runtime?.id || !chrome.storage) return; } catch { return; }

  // After the extension is reloaded or updated, the copy already running in a tab can no longer
  // reach it. The new copy announces itself with this event and the old one removes itself.
  // If no new copy arrives, the old one stops at its next try and offers to refresh the page.
  const TAKEOVER = 'tmd-takeover';
  let dead = false;
  function retire(tellUser) {
    if (dead) return;
    dead = true;
    document.removeEventListener(TAKEOVER, onTakeover);
    document.removeEventListener('pointermove', onPointer, true);
    document.removeEventListener('pointerover', onPointer, true);
    try { pageUi?.destroy(); } catch { /* already gone */ }
    if (tellUser) {
      try {
        ui.pill.hide();
        ui.toast({
          kind: 'info', title: 'Twitter Media Downloader was updated',
          msg: 'Refresh this page to keep downloading from it.',
          actions: [{ label: 'Refresh', primary: true, onClick: () => location.reload() }], timeout: 30000,
        });
        setTimeout(() => ui.destroy(), 30500);
      } catch { ui.destroy(); }
    } else {
      ui.destroy();
    }
  }
  function onTakeover() { retire(false); }
  document.dispatchEvent(new CustomEvent(TAKEOVER));
  document.addEventListener(TAKEOVER, onTakeover);

  let pageUi = null; // page button, grid, marks and always-on buttons (set up below)
  const { ui } = RMD;
  let settings = { ...RMD.DEFAULTS };
  RMD.getSettings().then((s) => { settings = s; });

  const resolved = new Map(); // postId -> {meta, items} (sync view of resolver results)
  const saved = new Map(); // media key -> true
  const keyState = new Map(); // media key -> {state: 'busy'|'done'|'error', pct, stage, reason}
  const jobs = new Map(); // jobId -> job
  const noMedia = new Set(); // post ids with nothing downloadable
  const mediaCache = new WeakMap(); // post element -> {el, t}

  // Messages to the extension. Once it has been reloaded, sendMessage throws right away (not as a
  // rejected promise), so both are caught, and this copy retires instead of throwing.
  const send = (msg) => {
    if (dead) return Promise.resolve(undefined);
    try {
      return chrome.runtime.sendMessage(msg).catch((e) => {
        if (/context invalidated/i.test(e?.message)) retire(true);
        return undefined;
      });
    } catch {
      retire(true);
      return Promise.resolve(undefined);
    }
  };
  const gone = (reason) => !!RMD.errors?.isPermanent?.(reason); // removed from the site: no point retrying
  const KIND_WORD = { video: 'video', gif: 'GIF', image: 'image' };
  const KIND_LABEL = { video: 'Video', gif: 'GIF', image: 'Image' };
  // A short name for a post in messages: its text, or who posted it.
  const postName = (m) => { const t = String(m?.title || '').replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim(); return t ? (t.length > 70 ? t.slice(0, 68) + '…' : t) : m?.author ? '@' + m.author : 'Post'; };

  // ================================================================ DOM

  // A post is a tweet (<article data-testid="tweet">), a quoted tweet inside one (its own post, with
  // its own media), or a thumbnail on a profile's Media tab (a link to /status/<id>/photo|video/<n>).
  const MEDIA_SEL = '[data-testid="tweetPhoto"], [data-testid="videoPlayer"], [data-testid="videoComponent"]';
  const isArticle = (el) => el.localName === 'article' && el.getAttribute('data-testid') === 'tweet';
  const isQuote = (el) => el.getAttribute('role') === 'link' && el.localName === 'div' && !!el.closest('article[data-testid="tweet"]') &&
    !!el.querySelector('[data-testid="User-Name"]');
  const isGridLink = (el) => el.localName === 'a' && /\/status\/\d+\/(?:photo|video)\/\d/.test(el.getAttribute('href') || '') && !el.closest('article');
  function isPostEl(el) {
    if (!(el instanceof Element)) return false;
    return isArticle(el) || isQuote(el) || isGridLink(el);
  }

  function postFromPath(path) {
    for (const el of path) if (isPostEl(el)) return el;
    return null;
  }

  const statusId = (href) => /\/status\/(\d+)/.exec(href || '')?.[1] || null;
  // A tweet's own id: the link around its time stamp (a quoted tweet's time isn't a link).
  function ownId(article) {
    for (const t of article.querySelectorAll('a[href*="/status/"] time')) {
      const a = t.closest('a');
      const q = a.closest('div[role="link"]');
      if (q && article.contains(q) && isQuote(q)) continue;
      const id = statusId(a.getAttribute('href'));
      if (id) return id;
    }
    // No time link: the open post on its own page.
    return postIdFromUrl();
  }
  function postIdOf(el) {
    if (isGridLink(el)) return statusId(el.getAttribute('href'));
    if (isQuote(el)) { const art = el.closest('article[data-testid="tweet"]'); const id = art && ownId(art); return (id && RMD.quotedOf(id)) || null; }
    return ownId(el);
  }

  const postIdFromUrl = () => /\/status\/(\d+)/.exec(location.pathname)?.[1] || null;

  function closestComposed(el, pred) {
    for (let n = el; n; n = n.parentNode || n.host) {
      if (n instanceof Element && pred(n)) return n;
    }
    return null;
  }

  function deepQueryAll(root, sel, out = [], depth = 0) {
    for (const e of root.querySelectorAll(sel)) out.push(e);
    if (depth < 4) for (const e of root.querySelectorAll('*')) if (e.shadowRoot) deepQueryAll(e.shadowRoot, sel, out, depth + 1);
    return out;
  }

  const area = (r) => Math.max(0, r.width) * Math.max(0, r.height);
  const inside = (x, y, r, slop = 0) => x >= r.left - slop && x <= r.right + slop && y >= r.top - slop && y <= r.bottom + slop;

  // The post's media boxes (photos, videos, GIFs); a tweet's own, not those of a tweet it quotes,
  // unless it has none of its own.
  function mediaBoxes(post) {
    if (isGridLink(post)) return [post];
    const all = [...post.querySelectorAll(MEDIA_SEL)];
    if (isQuote(post)) return all;
    const own = all.filter((b) => { const q = b.closest('div[role="link"]'); return !q || !post.contains(q) || !isQuote(q); });
    return own.length ? own : all;
  }
  // The area all of a post's media sit in (the photo grid), as one element.
  function findMediaEl(post) {
    const c = mediaCache.get(post);
    if (c && c.el.isConnected && Date.now() - c.t < 1500 && area(c.el.getBoundingClientRect()) > 0) return c.el;
    const boxes = mediaBoxes(post).filter((b) => area(b.getBoundingClientRect()) > 40 * 40);
    if (!boxes.length) return null;
    let el = boxes[0];
    if (boxes.length > 1) {
      while (el && el !== post && !boxes.every((b) => el.contains(b))) el = el.parentElement;
      if (!el) return null;
    }
    mediaCache.set(post, { el, t: Date.now() });
    return el;
  }

  function matchItem(el, items) {
    if (!el) return null;
    const s = [el.currentSrc, el.src, el.getAttribute?.('srcset'), el.poster, el.getAttribute?.('src')].filter(Boolean).join(' ');
    if (!s) return null;
    for (const it of items) if (it.mediaId && s.includes(it.mediaId)) return it;
    return null;
  }

  // The photo or video under the pointer (in a grid of several), else the first one.
  function visibleItem(mediaEl, items) {
    if (items.length < 2) return items[0];
    const box = pointer.path.find((n) => n instanceof Element && n.matches(MEDIA_SEL) && mediaEl.contains(n));
    if (!box) return cur?.item || items[0];
    for (const el of box.querySelectorAll('img, video')) { const it = matchItem(el, items); if (it) return it; }
    const order = [...mediaEl.querySelectorAll(MEDIA_SEL)].indexOf(box);
    return items[order] || items[0];
  }

  // Height of the bar stuck to the top of the timeline (tabs, page title), so the button stays below it.
  let headerCache = { t: 0, v: 0 };
  function topInset() {
    if (Date.now() - headerCache.t < 1000) return headerCache.v;
    let v = 0;
    const col = document.querySelector('[data-testid="primaryColumn"]');
    const x = col ? col.getBoundingClientRect().left + 40 : window.innerWidth / 2;
    for (let el = document.elementFromPoint(x, 3); el && el !== document.body; el = el.parentElement) {
      const cs = getComputedStyle(el);
      if (cs.position === 'sticky' || cs.position === 'fixed') {
        const r = el.getBoundingClientRect();
        if (r.top <= 3 && r.bottom < 200) v = r.bottom;
        break;
      }
    }
    headerCache = { t: Date.now(), v };
    return v;
  }

  // ================================================================ state

  async function resolve(id) {
    const data = await RMD.resolvePost(id, settings);
    resolved.set(id, data);
    if (!data.items.length) noMedia.add(id);
    return data;
  }

  async function refreshSaved(keys) {
    if (!keys.length) return;
    const res = await send({ type: 'check', keys });
    for (const k of keys) {
      if (res?.saved?.[k]) saved.set(k, true);
      else saved.delete(k);
    }
  }

  // Data for posts arrived from the page (or newer data): forget what was decided without it.
  RMD.onPosts((ids) => {
    if (dead) return;
    for (const id of ids) { noMedia.delete(id); resolved.delete(id); }
    pageUi?.refresh(ids);
    if (cur && ids.includes(cur.id)) { resolve(cur.id).then(() => renderPill()).catch(() => {}); }
  });

  // Keep "saved" badges in sync with history changes from any tab or the options page.
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (dead) return;
    if (areaName === 'sync') { RMD.getSettings().then((s) => { settings = s; renderPill(); pageUi?.render(true); }); return; }
    if (areaName !== 'local') return;
    let touched = false;
    for (const [k, ch] of Object.entries(changes)) {
      // A failure retried or cleared from the popup: drop the red state here too.
      if (k.startsWith('f:') && !ch.newValue) {
        const key = k.slice(2);
        if (keyState.get(key)?.state === 'error') { keyState.delete(key); touched = true; }
        continue;
      }
      if (!k.startsWith('h:')) continue;
      const key = k.slice(2);
      if (ch.newValue) saved.set(key, true);
      else { saved.delete(key); if (keyState.get(key)?.state === 'done') keyState.delete(key); }
      touched = true;
    }
    if (touched) { renderPill(); pageUi?.render(); }
  });

  function stateOf(key) {
    const s = keyState.get(key);
    if (s?.state === 'busy') return { state: 'busy', pct: s.pct, stage: s.stage };
    if (s?.state === 'error') return { state: 'error', reason: s.reason };
    if (s?.state === 'done') return { state: 'done' };
    if (saved.get(key)) return { state: 'saved' };
    return { state: 'idle' };
  }

  // ================================================================ hover pill

  let cur = null; // {post, id, mediaEl, item}
  const pointer = { x: -1, y: -1, path: [] };
  let moveRaf = 0, followRaf = 0, hideTimer = 0, lastIdxCheck = 0;

  function onPointer(e) {
    pointer.x = e.clientX;
    pointer.y = e.clientY;
    pointer.path = e.composedPath();
    if (!moveRaf) moveRaf = requestAnimationFrame(evaluateHover);
  }
  document.addEventListener('pointermove', onPointer, { capture: true, passive: true });
  document.addEventListener('pointerover', onPointer, { capture: true, passive: true });

  function evaluateHover() {
    moveRaf = 0;
    if (!settings.hoverButton) return hidePill(true);
    if (pointer.path.some((n) => ui.pill.isHost(n))) return cancelHide();
    const post = postFromPath(pointer.path);
    const id = post && postIdOf(post);
    if (post && id && !noMedia.has(id)) {
      const mediaEl = findMediaEl(post);
      if (mediaEl && inside(pointer.x, pointer.y, mediaEl.getBoundingClientRect(), 4)) return activate(post, id, mediaEl);
    }
    if (cur) scheduleHide();
  }

  function activate(post, id, mediaEl) {
    cancelHide();
    if (cur && cur.post === post) { cur.mediaEl = mediaEl; return; }
    cur = { post, id, mediaEl, item: null, content: null, contentT: 0, frame: null };
    renderPill(); // shows a spinner until the post data is in
    placePill();  // position before revealing, so it never flashes elsewhere
    ui.pill.show();
    follow();
    const c = cur;
    resolve(id)
      .then(async (data) => {
        if (!data.items.length) { if (cur === c) hidePill(true); return; }
        c.item = visibleItem(c.mediaEl, data.items);
        data.items.forEach(lookupSize);
        await refreshSaved(data.items.map((i) => i.key));
        if (cur === c) renderPill();
      })
      .catch((err) => { c.error = err; if (cur === c) renderPill(); });
  }

  const rectOf = (l, t, r, b) => ({ left: l, top: t, right: r, bottom: b, width: r - l, height: b - t });
  function intersect(a, b) {
    const l = Math.max(a.left, b.left), t = Math.max(a.top, b.top), r = Math.min(a.right, b.right), bt = Math.min(a.bottom, b.bottom);
    return r - l > 0 && bt - t > 0 ? rectOf(l, t, r, bt) : null;
  }

  // The area where media can actually be seen: the media box, clipped to the post card
  // (gallery tracks can be much wider than the card, with off-screen slides).
  function clipRect() {
    const b = cur.mediaEl.getBoundingClientRect();
    return intersect(b, cur.post.getBoundingClientRect()) || b;
  }

  // The media box can also hold a blurred backdrop and
  // letterbox bars. Find the element actually showing the picture.
  function pickContentEl(box, clip) {
    if (box.localName === 'iframe' || box.localName === 'video') return box;
    const els = deepQueryAll(box, 'img, video, iframe');
    if (box.matches('img')) els.push(box);
    let best = null, bestA = 0;
    for (const el of els) {
      const v = intersect(el.getBoundingClientRect(), clip);
      const vis = v ? v.width * v.height : 0;
      if (vis < 40 * 40) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || +cs.opacity === 0) continue;
      if (/blur\(/.test(cs.filter) || /blur/i.test(el.className?.baseVal ?? el.className ?? '') ||
          /blur\(/.test(getComputedStyle(el.parentElement || el).filter)) continue;
      if (vis > bestA) { best = el; bestA = vis; }
    }
    return best;
  }

  // The frame the picture sits in: from the picture, go up to the outermost container that is
  // no wider than the visible area. In a gallery that's the slide, which has the same size for
  // every picture (unlike the pictures themselves); the wide strip holding all slides is skipped.
  function slotRect(clip) {
    const now = performance.now();
    if (!cur.content || !cur.content.isConnected || now - cur.contentT > 120) {
      cur.content = pickContentEl(cur.mediaEl, clip);
      cur.contentT = now;
    }
    let el = cur.content, best = null;
    while (el && el !== cur.mediaEl) {
      const r = el.getBoundingClientRect();
      if (r.width > clip.width + 2) break;
      if (r.width > 0 && r.height > 0) best = r;
      el = el.parentElement || el.getRootNode?.().host || null;
    }
    return best ? intersect(best, clip) : null;
  }

  // Nothing of the post sits over its media on Twitter.
  function headerRects() { return []; }
  // Anchor the button to the top-left (or top-right) corner of the frame the media is shown in,
  // not of the picture itself: in a gallery, pictures of different sizes and shapes then don't
  // make the button jump around when you go to the next one. While a slide is still moving
  // (only partly in view), the button keeps its place.
  function placePill() {
    if (!cur) return null;
    const clip = clipRect();
    const slot = slotRect(clip);
    if (slot && slot.width >= clip.width * 0.9 && slot.height >= 30) {
      cur.frame = { dl: slot.left - clip.left, dt: slot.top - clip.top, dr: clip.right - slot.right, db: clip.bottom - slot.bottom };
    }
    const f = cur.frame;
    let r = f ? rectOf(clip.left + f.dl, clip.top + f.dt, clip.right - f.dr, clip.bottom - f.db) : clip;
    // Step below any header element overlapping the top part of the frame (one may sit under
    // another, e.g. flair below the title, so repeat until nothing overlaps).
    const heads = headerRects();
    const floor = r.bottom - 30;
    for (let moved = true; moved && r.top < floor;) {
      moved = false;
      for (const t of heads) {
        const overlaps = t.bottom > r.top && t.top < r.bottom && t.right > r.left && t.left < r.right;
        // only the top part: something lower down is part of the post body, not its header
        if (overlaps && t.top < r.top + Math.max(60, (r.bottom - r.top) * 0.35)) {
          r = rectOf(r.left, Math.min(t.bottom + 2, floor), r.right, r.bottom);
          moved = true;
        }
      }
    }
    ui.pill.place(r, settings.hoverCorner, topInset(), false);
    return r;
  }

  function follow() {
    cancelAnimationFrame(followRaf);
    const step = () => {
      if (!cur) return;
      const el = cur.mediaEl;
      const r = el.getBoundingClientRect();
      if (!el.isConnected || area(r) === 0) return hidePill(true);
      placePill();
      if (!inside(pointer.x, pointer.y, clipRect(), 4) && !pointer.path.some((n) => ui.pill.isHost(n))) scheduleHide();
      const data = resolved.get(cur.id);
      if (data && data.items.length > 1 && performance.now() - lastIdxCheck > 200) {
        lastIdxCheck = performance.now();
        const it = visibleItem(el, data.items);
        if (it !== cur.item) { cur.item = it; renderPill(); }
      }
      followRaf = requestAnimationFrame(step);
    };
    followRaf = requestAnimationFrame(step);
  }

  function scheduleHide() {
    if (hideTimer) return;
    hideTimer = setTimeout(() => hidePill(true), 280);
  }
  function cancelHide() { clearTimeout(hideTimer); hideTimer = 0; }
  function hidePill(reset) {
    cancelHide();
    ui.pill.hide();
    if (reset) { cur = null; cancelAnimationFrame(followRaf); }
  }

  function pctLabel(s) {
    return s.pct != null && isFinite(s.pct) && s.pct > 0 ? `${Math.round(Math.min(1, s.pct) * 100)}%` : s.stage === 'Merging audio & video' ? 'Merging' : '…';
  }

  function renderPill() {
    if (!cur) return;
    const data = resolved.get(cur.id);
    const btns = [];
    if (cur.error) {
      btns.push({ id: 'retry', icon: 'download', label: 'Retry', state: 'error', title: `Couldn't load this post: ${cur.error.message || cur.error}` });
    } else if (!data) {
      btns.push({ id: 'one', icon: 'download', label: '', state: 'loading', title: 'Loading post…' });
    } else {
      const items = data.items;
      const it = cur.item || items[0];
      const s = stateOf(it.key);
      const kindLabel = KIND_LABEL[it.kind] || 'Media';
      const label = items.length > 1 ? `${it.index}/${items.length}` : kindLabel;
      // Fixed label width so the pill doesn't change size as you swipe or as progress ticks.
      const minCh = items.length > 1 ? String(items.length).length * 2 + 1 : 4;
      const one = { id: 'one', icon: it.kind, state: s.state, label, minCh };
      if (s.state === 'busy') { one.label = pctLabel(s); one.title = s.stage || 'Downloading…'; }
      else if (s.state === 'saved') { one.label = items.length > 1 ? label : 'Saved'; one.title = 'Already downloaded. Click to open it.'; }
      else if (s.state === 'done') { one.label = items.length > 1 ? label : 'Saved'; one.title = 'Downloaded. Click to open it.'; }
      else if (s.state === 'error' && gone(s.reason)) { one.label = items.length > 1 ? label : 'Removed'; one.title = `Not available anymore: ${s.reason}`; }
      else if (s.state === 'error') { one.title = `Failed: ${s.reason || 'unknown error'}. Click to retry.`; }
      else {
        const size = sizes.get(it.key);
        if (items.length === 1 && size) one.label = `${kindLabel} · ${fmtSize(size)}`;
        one.title = (items.length > 1 ? `Download this ${KIND_WORD[it.kind] || 'item'} (${it.index} of ${items.length})` : `Download ${KIND_WORD[it.kind] || 'media'}`) + (size ? `, ${mbLong(size)} MB` : '');
      }
      btns.push(one);

      if (items.length > 1) {
        const states = items.map((i) => stateOf(i.key));
        const busy = states.filter((x) => x.state === 'busy');
        const have = states.filter((x) => x.state === 'saved' || x.state === 'done').length;
        const failed = states.filter((x) => x.state === 'error').length;
        const all = { id: 'all', icon: 'stack', state: 'idle', label: `All ${items.length}`, minCh: 6 };
        if (busy.length) {
          const pct = states.reduce((a, x) => a + (x.state === 'busy' ? (x.pct || 0) : x.state === 'idle' ? 0 : 1), 0) / items.length;
          Object.assign(all, { state: 'busy', pct, label: `${Math.round(pct * 100)}%`, title: `Downloading ${busy.length} of ${items.length}…` });
        } else if (have === items.length) {
          Object.assign(all, { state: 'saved', label: 'All', title: 'Every item in this post is already downloaded' });
        } else {
          // The gallery's size (of the items not saved yet): "≥" while some are still being looked up.
          const z = sumSizes(items.filter((i) => { const st = stateOf(i.key).state; return st !== 'saved' && st !== 'done'; }));
          if (z.known) all.label = `All ${items.length} · ${z.pending || z.unknown ? '≥ ' : ''}${fmtSize(z.bytes)}`;
          all.title = `Download the ${items.length - have} item${items.length - have > 1 ? 's' : ''} not saved yet` +
            (have ? ` (${have} already saved)` : '') + (failed ? `, retrying ${failed} that failed` : '') + sizeSentence(z);
        }
        btns.push(all);
        btns.push({ id: 'more', icon: 'more', state: 'idle', label: '', title: 'Show every item in this post' });
      }
    }
    ui.pill.render(btns);
    renderGrid(data);
  }

  function renderGrid(data) {
    if (!cur || !data || data.items.length < 2) return ui.grid.render(null);
    const items = data.items;
    const cnt = { saved: 0, error: 0, busy: 0 };
    const cells = items.map((it) => {
      const s = stateOf(it.key);
      const state = s.state === 'loading' ? 'idle' : s.state;
      if (state === 'saved' || state === 'done') cnt.saved++;
      else if (state === 'error') cnt.error++;
      else if (state === 'busy') cnt.busy++;
      const word = KIND_LABEL[it.kind] || 'Item';
      const title = `${it.index}. ${word}: ` + (
        state === 'saved' || state === 'done' ? 'downloaded (click to open it)'
          : state === 'error' ? `failed: ${s.reason || 'unknown error'} (click to retry)`
          : state === 'busy' ? (s.stage || 'downloading…')
          : 'click to download');
      return { key: it.key, index: it.index, thumb: it.thumb, kind: it.kind, state, pct: s.pct, current: it === cur.item, title };
    });
    const parts = [];
    if (cnt.saved) parts.push(`<span class="ok">${cnt.saved} saved</span>`);
    if (cnt.error) parts.push(`<span class="bad">${cnt.error} failed</span>`);
    if (cnt.busy) parts.push(`${cnt.busy} downloading`);
    const left = items.length - cnt.saved - cnt.busy;
    if (left && !cnt.busy) parts.push(`${left} to go`);
    const z = sumSizes(items);
    if (z.known) parts.push(`${z.pending || z.unknown ? '≥ ' : ''}${fmtSize(z.bytes)}`);
    ui.grid.render({ title: `${items.length} items`, summaryHtml: parts.join(' · '), items: cells });
  }

  ui.grid.onClick = async (key) => {
    const c = cur;
    const data = c && resolved.get(c.id);
    const it = data?.items.find((i) => i.key === key);
    if (!it) return;
    const s = stateOf(key).state;
    if (s === 'busy' || (s === 'error' && gone(stateOf(key).reason))) return;
    if (s === 'saved' || s === 'done') return reveal(key, data, [it]);
    startJob(data, [it], { origin: 'grid' });
  };

  ui.pill.onClick = async (id) => {
    const c = cur;
    if (!c) return;
    if (id === 'retry') { c.error = null; renderPill(); try { await resolve(c.id); } catch (e) { c.error = e; } return renderPill(); }
    let data;
    try { data = resolved.get(c.id) || (await resolve(c.id)); } catch (e) { return ui.toast({ kind: 'error', title: "Couldn't load this post", msg: String(e.message || e) }); }
    if (!data.items.length) return ui.toast({ kind: 'warn', title: 'Nothing to download', msg: 'No video, GIF or image was found in this post.' });
    if (id === 'one') {
      const it = c.item || data.items[0];
      const s = stateOf(it.key);
      if (s.state === 'busy' || (s.state === 'error' && gone(s.reason))) return;
      if (s.state === 'saved' || s.state === 'done') return reveal(it.key, data, [it]);
      startJob(data, [it], { origin: 'pill' });
    } else if (id === 'all') {
      const states = data.items.map((i) => stateOf(i.key).state);
      if (states.some((s) => s === 'busy')) return;
      if (states.every((s) => s === 'saved' || s === 'done')) return reveal(data.items[0].key, data, data.items);
      startJob(data, data.items, { origin: 'pill' });
    }
  };

  // Click on a saved file: open it (in its app, or else in a browser tab).
  async function reveal(key, data, items, open = true) {
    const r = await send({ type: 'reveal', key, open });
    if (r?.ok) return;
    ui.toast({
      kind: 'warn',
      title: 'Already downloaded',
      msg: r?.file ? `Saved before as ${r.file}, but the file isn't in the browser's download list anymore.` : 'This was saved before.',
      actions: [{ label: 'Download again', onClick: () => redownload(data, items) }],
    });
  }

  async function redownload(data, items) {
    await send({ type: 'forget', keys: items.map((i) => i.key) });
    items.forEach((i) => { saved.delete(i.key); keyState.delete(i.key); });
    startJob(data, items, { origin: 'menu' });
  }

  // ================================================================ jobs

  function startJob(data, items, { origin }) {
    const jobId = crypto.randomUUID();
    const job = {
      id: jobId, data, items, origin,
      progress: new Map(), results: new Map(), warnings: [], errors: [],
      toast: null,
    };
    // Toast only when the pill alone wouldn't tell the story.
    // Page downloads show their progress on the page button and one summary at the end.
    const needsToast = origin !== 'page' && (origin === 'menu' || items.length > 1);
    if (needsToast) {
      job.toast = ui.toast({
        kind: 'busy',
        title: postName(data.meta),
        msg: items.length > 1 ? `Preparing ${items.length} files…` : 'Preparing…',
        pct: null,
      });
    }
    jobs.set(jobId, job);
    for (const it of items) keyState.set(it.key, { state: 'busy', pct: null, stage: 'Queued' });
    renderPill();
    send({ type: 'download', jobId, post: data.meta, items }).then((r) => {
      if (!r?.ok) {
        for (const it of items) keyState.delete(it.key);
        jobs.delete(jobId);
        const t = job.toast || ui.toast({});
        t.update({ kind: 'error', title: 'Extension not responding', msg: 'Reload the page and try again.', pct: undefined });
        renderPill();
      }
    });
  }

  let renderQueued = false;
  const queueRender = () => {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => { renderQueued = false; renderPill(); pageUi?.render(); });
  };

  function onJobEvent(m) {
    const job = jobs.get(m.jobId);
    const k = m.key;
    if (k) {
      switch (m.state) {
        case 'progress':
        case 'saving':
          keyState.set(k, { state: 'busy', pct: m.pct, stage: m.stage });
          job?.progress.set(k, { pct: m.pct || 0, stage: m.stage });
          break;
        case 'done':
          keyState.set(k, { state: 'done' });
          saved.set(k, true);
          job?.results.set(k, 'done');
          setTimeout(() => { if (keyState.get(k)?.state === 'done') { keyState.delete(k); queueRender(); } }, 2500);
          break;
        case 'skipped':
          keyState.delete(k);
          if (m.reason === 'duplicate') saved.set(k, true);
          job?.results.set(k, m.reason === 'busy' ? 'busy' : 'skipped');
          break;
        case 'error':
          keyState.set(k, { state: 'error', reason: m.reason });
          saved.delete(k);
          job?.results.set(k, 'error');
          job?.errors.push(m.reason); // stays failed (red) until retried
          break;
        case 'warn':
          job?.warnings.push(m.message);
          break;
      }
      if (job?.toast && m.state !== 'end') updateJobToast(job);
    }
    if (m.state === 'end' && job) finishJob(job, m.summary);
    queueRender();
  }

  function updateJobToast(job) {
    const n = job.items.length;
    let sum = 0;
    let stage = '';
    for (const it of job.items) {
      const r = job.results.get(it.key);
      if (r) { sum += 1; continue; }
      const p = job.progress.get(it.key);
      if (p) { sum += Math.min(1, p.pct || 0); stage = p.stage || stage; }
    }
    const doneCount = job.results.size;
    const msg = n > 1
      ? `${stage || 'Downloading'} · ${Math.min(doneCount + 1, n)} of ${n}`
      : stage === 'Merging audio & video' ? 'Merging audio & video…' : `${stage || 'Downloading'}…`;
    const anyPct = [...job.progress.values()].some((p) => p.pct > 0) || doneCount > 0;
    job.toast.update({ kind: 'busy', msg, pct: anyPct ? sum / n : null });
  }

  function finishJob(job, summary) {
    jobs.delete(job.id);
    if (job.origin === 'page') return pageUi?.jobDone(job, summary);
    const { done, skipped, failed } = summary;
    const n = job.items.length;
    const firstDone = job.items.find((i) => job.results.get(i.key) === 'done');
    const firstSkipped = job.items.find((i) => job.results.get(i.key) === 'skipped');
    const word = n === 1 ? (KIND_WORD[job.items[0].kind] || 'file') : 'files';
    let t;

    if (failed && !done) {
      t = { kind: 'error', title: n > 1 ? `${failed} download${failed > 1 ? 's' : ''} failed` : 'Download failed', msg: job.errors[0] || 'Unknown error',
        actions: job.errors.every(gone) ? [] : [{ label: 'Retry', primary: true, onClick: () => startJob(job.data, job.items.filter((i) => job.results.get(i.key) === 'error'), { origin: 'menu' }) }] };
    } else if (!done && skipped) {
      const busy = job.items.every((i) => job.results.get(i.key) === 'busy');
      t = busy
        ? { kind: 'info', title: 'Already downloading', msg: 'That download is still in progress.' }
        : { kind: 'warn', title: 'Already downloaded', msg: n > 1 ? `All ${n} items were saved before, so nothing was downloaded.` : `You saved this ${word} before, so it wasn't downloaded again.`,
          actions: [
            { label: 'Show in folder', onClick: () => firstSkipped && send({ type: 'reveal', key: firstSkipped.key }).then((r) => { if (!r?.ok) reveal(firstSkipped.key, job.data, job.items); }) },
            { label: 'Download again', onClick: () => redownload(job.data, job.items.filter((i) => job.results.get(i.key) === 'skipped')) },
          ] };
    } else if (done) {
      const parts = [];
      if (skipped) parts.push(`${skipped} skipped (already downloaded)`);
      if (failed) parts.push(`${failed} failed`);
      if (job.warnings.length) parts.push(job.warnings[0]);
      t = { kind: failed || job.warnings.length ? 'warn' : 'success', title: n > 1 ? `Saved ${done} of ${n} files` : `Saved ${word}`, msg: parts.join(' · ') || postName(job.data.meta),
        actions: firstDone ? [{ label: 'Show in folder', onClick: () => send({ type: 'reveal', key: firstDone.key }) }] : [] };
      if (n > 1 && done === n) t.title = `Saved all ${n} files`;
    } else {
      t = { kind: 'info', title: 'Nothing downloaded' };
    }

    const quietSuccess = !job.toast && t.kind === 'success';
    if (quietSuccess) return;
    (job.toast || ui.toast({})).update({ ...t, pct: undefined, actions: t.actions || [] });
  }

  // ================================================================ sizes

  // File sizes before downloading, from the servers' headers (nothing is downloaded). Looked up
  // by the worker, 4 at a time, behind any downloads.
  const sizes = new Map(); // media key -> bytes
  const sizeAsked = new Set();
  const sizeFailed = new Set(); // media keys whose size couldn't be found
  const MB = 1048576;
  const mbLong = (b) => (b / MB).toFixed(1);
  function fmtSize(b) {
    if (!(b > 0)) return '';
    if (b >= 1024 * MB) return (b / 1024 / MB).toFixed(1) + ' GB';
    if (b >= MB) return (b < 10 * MB ? (b / MB).toFixed(1) : Math.round(b / MB)) + ' MB';
    return Math.max(1, Math.round(b / 1024)) + ' KB';
  }
  function lookupSize(it) {
    if (sizes.has(it.key) || sizeAsked.has(it.key) || sizeFailed.has(it.key)) return;
    sizeAsked.add(it.key);
    send({ type: 'size', item: it }).then((r) => {
      if (dead) return;
      if (r?.size > 0) sizes.set(it.key, r.size); else sizeFailed.add(it.key);
      sizeAsked.delete(it.key);
      queueRender();
    });
  }
  // {bytes, known, pending, unknown} for a set of items
  function sumSizes(items, acc = { bytes: 0, known: 0, pending: 0, unknown: 0 }) {
    for (const it of items) {
      if (sizes.get(it.key)) { acc.bytes += sizes.get(it.key); acc.known++; } else if (sizeFailed.has(it.key)) acc.unknown++; else acc.pending++;
    }
    return acc;
  }
  const sizeSentence = (z) => (!z.known ? '' : z.pending ? `. At least ${mbLong(z.bytes)} MB so far: ${z.known} of ${z.known + z.pending + z.unknown} sizes known`
    : z.unknown ? `. More than ${mbLong(z.bytes)} MB: ${z.unknown} size${z.unknown > 1 ? 's' : ''} couldn't be found` : `, ${mbLong(z.bytes)} MB`);

  // ================================================================ the page: button, grid, marks

  pageUi = (() => {
    const posts = new Map(); // post id -> post element (posts with media on this page, in page order)
    const looked = new Set(); // post ids asked for
    let host = null, sh = null, fab = null, moreBtn = null, panel = null, panelOpen = false, panelSig = '';
    let layer = null; // marks and always-on buttons, drawn over the feed
    const marks = new Map(); // post id -> {frame, btn}
    let run = null; // the current page download: {jobs, done, failed, errors}

    const isListing = () => true; // a post's page counts too: its replies can have media
    const postData = (id) => resolved.get(id);
    const mediaPosts = () => [...posts.keys()].filter((id) => postData(id)?.items.length);
    const notSaved = (items) => items.filter((i) => { const st = stateOf(i.key).state; return st !== 'saved' && st !== 'done'; });
    function postState(id) {
      const items = postData(id)?.items || [];
      const st = items.map((i) => stateOf(i.key));
      if (!items.length) return { state: 'idle', items };
      if (st.some((x) => x.state === 'busy')) return { state: 'busy', items, pct: st.reduce((a, x) => a + (x.state === 'busy' ? (x.pct || 0) : x.state === 'idle' ? 0 : 1), 0) / items.length };
      if (st.every((x) => x.state === 'saved' || x.state === 'done')) return { state: 'saved', items };
      const err = st.find((x) => x.state === 'error');
      if (err) return { state: 'error', items, reason: err.reason, gone: st.every((x) => x.state !== 'error' || gone(x.reason)) && st.every((x) => x.state === 'error' || x.state === 'saved' || x.state === 'done') };
      return { state: 'idle', items };
    }

    // ---------------------------------------------------------------- scanning
    function scan() {
      if (dead) return;
      for (const el of document.querySelectorAll('article[data-testid="tweet"], [data-testid="primaryColumn"] a[href*="/status/"]')) {
        if (!isPostEl(el) || !mediaBoxes(el).length) continue;
        if (el.querySelector('[data-testid="placementTracking"]')) continue; // ads
        const id = postIdOf(el);
        if (id && !noMedia.has(id) && !posts.has(id)) posts.set(id, el);
      }
      for (const [id, el] of posts) if (!el.isConnected || noMedia.has(id)) posts.delete(id);
      const fresh = [...posts.keys()].filter((id) => !looked.has(id));
      if (fresh.length) {
        fresh.forEach((id) => looked.add(id));
        RMD.resolveMany(fresh, settings).then((results) => {
          if (dead) return;
          const keys = [];
          results.forEach((r, i) => {
            const id = fresh[i];
            if (r.status !== 'fulfilled') return;
            resolved.set(id, r.value);
            if (!r.value.items.length) { noMedia.add(id); posts.delete(id); return; }
            for (const it of r.value.items) { keys.push(it.key); lookupSize(it); }
          });
          refreshSaved(keys).then(() => render(true));
        });
      }
      render(true);
    }
    const mo = new MutationObserver(() => { clearTimeout(mo.t); mo.t = setTimeout(scan, 600); try { schedulePlace(); } catch { /* not set up yet */ } });
    function refresh(ids) {
      for (const id of ids) looked.delete(id);
      clearTimeout(mo.t); mo.t = setTimeout(scan, 150);
    }

    // ---------------------------------------------------------------- downloading
    function downloadPost(id, origin) {
      const data = postData(id);
      if (!data?.items.length) return;
      const ps = postState(id);
      if (ps.state === 'busy') return;
      if (ps.state === 'saved') return reveal(data.items[0].key, data, data.items);
      const items = notSaved(data.items).filter((i) => !(stateOf(i.key).state === 'error' && gone(stateOf(i.key).reason)));
      if (items.length) startJob(data, items, { origin });
    }
    function downloadPage() {
      const ids = mediaPosts().filter((id) => { const st = postState(id); return st.state === 'idle' || (st.state === 'error' && !st.gone); });
      if (!ids.length) return ui.toast({ kind: 'info', title: 'Nothing new on this page', msg: 'Every post here is already downloaded.' });
      run = { left: 0, done: 0, failed: 0, skipped: 0, errors: [] };
      for (const id of ids) {
        const data = postData(id);
        const items = notSaved(data.items).filter((i) => !(stateOf(i.key).state === 'error' && gone(stateOf(i.key).reason)));
        if (!items.length) continue;
        run.left++;
        startJob(data, items, { origin: 'page' });
      }
      render();
    }
    function jobDone(job, sum) {
      if (!run) return;
      run.left--;
      run.done += sum.done; run.failed += sum.failed; run.skipped += sum.skipped;
      run.errors.push(...job.errors);
      if (run.left > 0) return;
      const r = run;
      run = null;
      if (r.failed) {
        ui.toast({
          kind: r.done ? 'warn' : 'error', title: `${r.failed} download${r.failed > 1 ? 's' : ''} from this page failed`,
          msg: (r.done ? `${r.done} saved. ` : '') + (r.errors[0] || 'Unknown error'),
          actions: r.errors.every(gone) ? [] : [{ label: 'Retry', primary: true, onClick: downloadPage }],
        });
      }
    }

    // ---------------------------------------------------------------- page button and "…" grid
    const ICON = {
      down: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11M7 10.5 12 15.5 17 10.5M5 20h14"/></svg>',
      check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>',
      spin: '<svg class="spin" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M12 3a9 9 0 1 0 9 9" /></svg>',
      cross: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"><path d="M7 7l10 10M17 7 7 17"/></svg>',
      open: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/></svg>',
      retry: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/></svg>',
      video: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="5" width="14" height="14" rx="2.5"/><path d="m16.5 10 5-3v10l-5-3"/></svg>',
      image: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="4" width="17" height="16" rx="2.5"/><circle cx="9" cy="9.5" r="1.6"/><path d="m20.5 15.5-5-5L5 20"/></svg>',
      gif: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M12.5 10v4"/></svg>',
      stack: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><rect x="7.5" y="7.5" width="13" height="13" rx="2.5"/><path d="M16.5 4.5h-10a3 3 0 0 0-3 3v10"/></svg>',
    };
    const ACCENT = '#1d9bf0';
    const CSS = `
      :host { all: initial; }
      .wrap { position: fixed; left: 50%; bottom: 20px; translate: -50% 0; z-index: 2147483646; }
      .wrap[hidden] { display: none; }
      .bar { display: flex; gap: 6px; align-items: stretch; }
      .main, .more { display: flex; align-items: center; gap: 9px; border: 0; cursor: pointer; padding: 10px 16px 10px 13px; border-radius: 999px;
        font: 650 13.5px/1.2 system-ui, -apple-system, "Segoe UI", sans-serif; color: #fff; background: rgba(16,16,20,.78); white-space: nowrap;
        -webkit-backdrop-filter: blur(8px); backdrop-filter: blur(8px); box-shadow: 0 6px 22px rgba(0,0,0,.35), inset 0 0 0 1px rgba(255,255,255,.12); transition: transform .12s, background .15s; }
      .more { padding: 0 13px; font-size: 18px; letter-spacing: 1px; }
      .main:hover, .more:hover, .more[aria-expanded="true"] { background: ${ACCENT}; }
      .main:active, .more:active { transform: scale(.97); }
      .main[data-state="busy"] { background: rgba(37,99,235,.9); cursor: default; }
      .main[data-state="saved"] { background: rgba(22,163,74,.9); }
      .main svg { width: 18px; height: 18px; flex: none; }
      small { font-weight: 600; opacity: .8; }
      .spin { animation: s 1s linear infinite; } @keyframes s { to { transform: rotate(360deg); } }
      .cnt { display: inline-block; width: 8px; height: 8px; margin-left: 6px; vertical-align: -1px; border-radius: 50%;
        border: 2px solid rgba(255,255,255,.35); border-top-color: #fff; animation: s .8s linear infinite; }
      .panel { position: absolute; bottom: calc(100% + 10px); left: 50%; translate: -50% 0; max-width: calc(100vw - 32px);
        display: flex; flex-direction: column; overflow: hidden; padding: 10px 4px 10px 10px; border-radius: 16px; color: #fff;
        background: rgba(16,16,20,.74); -webkit-backdrop-filter: blur(16px) saturate(1.5); backdrop-filter: blur(16px) saturate(1.5);
        border: 1px solid rgba(255,255,255,.14); box-shadow: 0 14px 36px rgba(0,0,0,.4), 0 2px 6px rgba(0,0,0,.3);
        font: 13px/1.3 system-ui, -apple-system, "Segoe UI", sans-serif; animation: gin .2s cubic-bezier(.2,.9,.3,1.15); }
      .panel[hidden] { display: none; }
      .ph { flex: none; display: flex; align-items: baseline; justify-content: space-between; gap: 12px; margin: 0 8px 8px 2px;
        font: 650 12px/1.2 system-ui, -apple-system, "Segoe UI", sans-serif; color: rgba(255,255,255,.92); }
      .ph small { font-weight: 500; color: rgba(255,255,255,.62); white-space: nowrap; font-variant-numeric: tabular-nums; }
      .list { overflow-y: scroll; overscroll-behavior: contain; max-height: min(60vh, 520px); padding: 2px 4px 2px 2px; }
      .list::-webkit-scrollbar { width: 10px; }
      .list::-webkit-scrollbar-track { background: rgba(255,255,255,.08); border-radius: 99px; }
      .list::-webkit-scrollbar-thumb { min-height: 32px; border-radius: 99px; border: 2px solid transparent; background: rgba(255,255,255,.38) padding-box; }
      .cells { display: grid; grid-template-columns: repeat(var(--cols), 88px); gap: 6px; }
      .cell { all: unset; box-sizing: border-box; position: relative; width: 88px; height: 88px; border-radius: 10px; overflow: hidden; cursor: pointer;
        background: rgba(255,255,255,.08); box-shadow: inset 0 0 0 1px rgba(255,255,255,.1); transition: transform .1s ease, box-shadow .15s ease;
        animation: cin .22s ease backwards; animation-delay: calc(min(var(--i), 24) * 18ms); }
      .cell:hover { transform: translateY(-1px); }
      .cell:active { transform: scale(.95); }
      .cell:focus-visible { outline: 2px solid ${ACCENT}; outline-offset: 2px; }
      .cell img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; transition: filter .15s ease; }
      .cell .phd { position: absolute; inset: 0; display: grid; place-items: center; color: rgba(255,255,255,.5); }
      .cell .phd svg { width: 22px; height: 22px; }
      .cell img + .phd { display: none; }
      .cell::after { content: ""; position: absolute; inset: 0; pointer-events: none;
        background: linear-gradient(to top, rgba(0,0,0,.7), transparent 45%), linear-gradient(to bottom, rgba(0,0,0,.45), transparent 32%); }
      .badge { position: absolute; top: 5px; left: 5px; z-index: 1; padding: 2px 5px; border-radius: 5px; color: #fff;
        font: 800 9px/1.25 system-ui, -apple-system, "Segoe UI", sans-serif; letter-spacing: .05em; background: rgba(0,0,0,.6); }
      .badge[data-k="video"] { background: rgba(192,38,211,.9); }
      .badge[data-k="image"] { background: rgba(37,99,235,.9); }
      .badge[data-k="gif"] { background: rgba(13,148,136,.9); }
      .badge[data-k="stack"] { background: rgba(234,88,12,.92); }
      .num { position: absolute; left: 6px; bottom: 5px; z-index: 1; font: 750 13px/1 system-ui, -apple-system, "Segoe UI", sans-serif;
        color: #fff; text-shadow: 0 1px 3px rgba(0,0,0,.8); font-variant-numeric: tabular-nums; }
      .sz { position: absolute; right: 6px; bottom: 6px; z-index: 1; max-width: 58px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
        font: 650 10.5px/1 system-ui, -apple-system, "Segoe UI", sans-serif; color: rgba(255,255,255,.92); text-shadow: 0 1px 3px rgba(0,0,0,.8); }
      .mark { position: absolute; top: 5px; right: 5px; z-index: 1; width: 18px; height: 18px; border-radius: 50%; display: none; place-items: center; color: #fff; }
      .mark svg { width: 11px; height: 11px; }
      .hov { position: absolute; inset: 0; z-index: 1; display: grid; place-items: center; opacity: 0; transition: opacity .12s ease; background: rgba(0,0,0,.35); }
      .hov:empty { display: none; }
      .hov svg { width: 22px; height: 22px; }
      .cell:hover .hov { opacity: 1; }
      .cring { position: absolute; inset: 0; z-index: 1; display: none; place-items: center; }
      .cring i { width: 34px; height: 34px; border-radius: 50%; background: conic-gradient(#fff calc(var(--p, 0) * 1turn), rgba(255,255,255,.25) 0);
        -webkit-mask: radial-gradient(circle, transparent 12px, #000 13px); mask: radial-gradient(circle, transparent 12px, #000 13px); }
      .cell[data-state="saved"] { box-shadow: inset 0 0 0 2px #22c55e; }
      .cell[data-state="saved"] .num { color: #4ade80; }
      .cell[data-state="saved"] .mark { display: grid; background: #16a34a; }
      .cell[data-state="error"] { box-shadow: inset 0 0 0 2px #ef4444; }
      .cell[data-state="error"] .num { color: #f87171; }
      .cell[data-state="error"] .mark { display: grid; background: #dc2626; }
      .cell[data-state="error"] img { filter: grayscale(.6) brightness(.8); }
      .cell[data-state="busy"] { cursor: progress; }
      .cell[data-state="busy"] img { filter: brightness(.45); }
      .cell[data-state="busy"] .cring { display: grid; }
      .cell[data-state="busy"] .hov { display: none; }
      @keyframes gin { from { opacity: 0; transform: translateY(4px) scale(.97); } to { opacity: 1; transform: none; } }
      @keyframes cin { from { opacity: 0; transform: scale(.85); } to { opacity: 1; transform: none; } }
      /* marks and always-on buttons over the feed */
      .layer { position: fixed; inset: 0; pointer-events: none; z-index: 2147483640; }
      .frame { position: fixed; border-radius: 8px; pointer-events: none; display: none; }
      .frame[data-state="saved"] { display: block; box-shadow: inset 0 0 0 3px #22c55e; background: rgba(0,0,0,.28); }
      .frame[data-state="error"] { display: block; box-shadow: inset 0 0 0 3px #ef4444; }
      .frame[data-state="busy"] { display: block; box-shadow: inset 0 0 0 3px #3b82f6; }
      .frame .fm { position: absolute; top: 8px; right: 8px; width: 22px; height: 22px; border-radius: 50%; display: grid; place-items: center; color: #fff; }
      .frame[data-state="saved"] .fm { background: #16a34a; } .frame[data-state="error"] .fm { background: #dc2626; } .frame[data-state="busy"] .fm { display: none; }
      .frame .fm svg { width: 13px; height: 13px; }
      .pb { position: fixed; pointer-events: auto; display: inline-flex; align-items: center; gap: 5px; padding: 4px 9px 4px 7px; border: 0; border-radius: 999px;
        cursor: pointer; color: #fff; background: rgba(15,15,20,.8); font: 650 11.5px/1.2 system-ui, -apple-system, "Segoe UI", sans-serif;
        font-variant-numeric: tabular-nums; white-space: nowrap; box-shadow: 0 1px 4px rgba(0,0,0,.4), inset 0 0 0 1px rgba(255,255,255,.14); transition: background .15s, transform .1s; }
      .pb[hidden] { display: none; }
      .pb:hover { background: ${ACCENT}; }
      .pb:active { transform: scale(.95); }
      .pb svg { width: 13px; height: 13px; flex: none; }
      .pb[data-state="saved"] { background: rgba(22,163,74,.9); }
      .pb[data-state="error"] { background: rgba(220,38,38,.9); }
      .pb[data-state="busy"] { background: rgba(37,99,235,.9); cursor: progress; }
    `;

    function mount() {
      if (host) return;
      host = document.createElement('tmd-page');
      sh = host.attachShadow({ mode: 'closed' });
      sh.innerHTML = `<style>${CSS}</style><div class="layer"></div><div class="wrap" hidden>` +
        `<div class="panel" role="dialog" aria-label="Posts on this page" hidden><div class="ph"><span>Posts on this page</span><small class="ps"></small></div>` +
        `<div class="list"><div class="cells" role="list"></div></div></div>` +
        `<div class="bar"><button type="button" class="main"></button><button type="button" class="more" aria-haspopup="dialog" aria-expanded="false" title="Show every post on this page" aria-label="Show every post on this page">…</button></div></div>`;
      layer = sh.querySelector('.layer');
      fab = sh.querySelector('.main');
      moreBtn = sh.querySelector('.more');
      panel = sh.querySelector('.panel');
      fab.addEventListener('click', () => { if (fab.dataset.state !== 'busy') downloadPage(); });
      // Hovering "…" opens the grid; it closes shortly after the mouse leaves both. A click on "…"
      // or inside the grid keeps it open (until "…", Escape or a click elsewhere).
      let hoverOpen = false, hoverTimer = 0;
      moreBtn.addEventListener('click', () => {
        if (panelOpen && hoverOpen) { hoverOpen = false; return; }
        hoverOpen = false;
        setPanel(!panelOpen);
      });
      const enter = (e) => {
        if (e.pointerType !== 'mouse') return;
        clearTimeout(hoverTimer);
        if (!panelOpen && e.currentTarget === moreBtn) hoverTimer = setTimeout(() => { hoverOpen = true; setPanel(true); }, 150);
      };
      const leave = (e) => {
        if (e.pointerType !== 'mouse') return;
        clearTimeout(hoverTimer);
        if (panelOpen && hoverOpen) hoverTimer = setTimeout(() => { if (hoverOpen) { hoverOpen = false; setPanel(false); } }, 400);
      };
      for (const el of [moreBtn, panel]) { el.addEventListener('pointerenter', enter); el.addEventListener('pointerleave', leave); }
      panel.addEventListener('click', () => { hoverOpen = false; });
      const cellId = (e) => e.target.closest('.cell')?.dataset.id;
      panel.querySelector('.cells').addEventListener('click', (e) => { const id = cellId(e); if (id) downloadPost(id, 'grid'); });
      panel.querySelector('.cells').addEventListener('contextmenu', (e) => { const id = cellId(e); if (id) { e.preventDefault(); locate(id); } });
      layer.addEventListener('click', (e) => { const b = e.target.closest('.pb'); if (b) { e.preventDefault(); e.stopPropagation(); downloadPost(b.dataset.id, 'pill'); } });
      document.addEventListener('pointerdown', (e) => { if (panelOpen && !e.composedPath().includes(host)) setPanel(false); }, true);
      document.addEventListener('keydown', (e) => { if (panelOpen && e.key === 'Escape') setPanel(false); }, true);
      document.documentElement.appendChild(host);
    }
    function setPanel(open) {
      panelOpen = open;
      panel.hidden = !open;
      moreBtn.setAttribute('aria-expanded', String(open));
      if (open) { panelSig = ''; renderPanel(); }
    }
    function locate(id) {
      const el = posts.get(id);
      if (!el?.isConnected) return;
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.style.outline = `3px solid ${ACCENT}`;
      el.style.outlineOffset = '2px';
      clearTimeout(el.__tmdFlash);
      el.__tmdFlash = setTimeout(() => { el.style.outline = ''; el.style.outlineOffset = ''; }, 1400);
    }

    function renderFab() {
      const wrap = sh.querySelector('.wrap');
      const ids = isListing() ? mediaPosts() : [];
      const pendingPosts = isListing() ? [...posts.keys()].filter((id) => !postData(id)).length : 0;
      wrap.hidden = ids.length + pendingPosts < 2;
      if (wrap.hidden) { if (panelOpen) setPanel(false); return; }
      const c = { total: 0, saved: 0, busy: 0, failed: 0 };
      const z = { bytes: 0, known: 0, pending: pendingPosts, unknown: 0 };
      let pctSum = 0;
      for (const id of ids) {
        const st = postState(id);
        c.total++;
        if (st.state === 'saved') c.saved++;
        else if (st.state === 'busy') { c.busy++; pctSum += st.pct || 0; }
        else { if (st.state === 'error') c.failed++; sumSizes(notSaved(st.items), z); }
      }
      const left = c.total - c.saved - c.busy;
      let html, state, title;
      if (c.busy) {
        state = 'busy';
        html = `${ICON.spin}Downloading… <small>${c.busy} post${c.busy > 1 ? 's' : ''} left · ${Math.round(pctSum / c.busy * 100)}%</small>`;
        title = `${c.busy} post${c.busy > 1 ? 's' : ''} from this page downloading`;
      } else if (!left && !pendingPosts) {
        state = 'saved';
        html = `${ICON.check}Page saved <small>${c.total} posts</small>`;
        title = 'Every post with media on this page is already downloaded';
      } else {
        state = 'idle';
        // "≥ 84 MB" and a small spinner while sizes are still coming in.
        const note = (z.known ? ` · ${z.pending || z.unknown ? '≥ ' : ''}${fmtSize(z.bytes)}` : z.pending ? ' · adding up size' : '') + (z.pending ? '<i class="cnt"></i>' : '');
        html = `${ICON.down}Download page <small>${left}${c.saved ? ` of ${c.total}` : ''} post${left === 1 && !c.saved ? '' : 's'}${note}</small>`;
        title = `Download every post with media on this page not saved yet (${left})` + (c.saved ? `; ${c.saved} already saved` : '') + (c.failed ? `, retrying ${c.failed} that failed` : '') +
          (z.pending ? `. Adding up sizes: ${z.known} known so far, so the total will still grow.` : z.unknown ? `. ${z.unknown} size${z.unknown > 1 ? 's' : ''} couldn't be found, so the real total is higher.` : z.known ? `. ${mbLong(z.bytes)} MB in total.` : '.') +
          ' New posts are added as you scroll.';
      }
      fab.dataset.state = state;
      fab.title = title;
      const [, icon, txt] = /^(<svg[\s\S]*?<\/svg>)([\s\S]*)$/.exec(html);
      if (fab.dataset.icon !== state) { fab.innerHTML = icon + '<span class="lab"></span>'; fab.dataset.icon = state; }
      const lab = fab.querySelector('.lab');
      if (lab.innerHTML !== txt) {
        lab.innerHTML = txt;
        for (const el of lab.querySelectorAll('.cnt')) el.style.animationDelay = `-${Date.now() % 800}ms`;
      }
    }

    const BADGE = { video: 'VIDEO', image: 'IMAGE', gif: 'GIF' };
    function renderPanel() {
      if (!panelOpen) return;
      const ids = mediaPosts();
      const z = { bytes: 0, known: 0, pending: 0, unknown: 0 };
      let nSaved = 0;
      for (const id of ids) { sumSizes(postData(id).items, z); if (postState(id).state === 'saved') nSaved++; }
      sh.querySelector('.ps').textContent = `${ids.length} post${ids.length === 1 ? '' : 's'}` + (nSaved ? ` · ${nSaved} saved` : '') +
        (z.known ? ` · ${z.pending || z.unknown ? '≥ ' : ''}${fmtSize(z.bytes)}` : '');
      const box = sh.querySelector('.cells');
      const fit = Math.max(1, Math.floor((window.innerWidth - 60) / 94));
      box.style.setProperty('--cols', Math.min(ids.length <= 4 ? ids.length : 4, fit) || 1);
      const sig = ids.join('|');
      if (sig !== panelSig) {
        panelSig = sig;
        box.textContent = '';
        ids.forEach((id, i) => {
          const data = postData(id);
          const c = document.createElement('button');
          c.type = 'button'; c.className = 'cell'; c.dataset.id = id;
          c.setAttribute('role', 'listitem');
          c.style.setProperty('--i', i);
          const kind = data.items.length > 1 ? 'stack' : data.items[0].kind;
          c.innerHTML = '<span class="phd"></span><span class="hov"></span><span class="cring"><i></i></span><span class="badge"></span><span class="mark"></span><span class="num"></span><span class="sz"></span>';
          c.querySelector('.phd').innerHTML = ICON[kind] || ICON.image;
          const src = data.meta.thumb || data.items[0].thumb;
          if (src) {
            const img = document.createElement('img');
            img.loading = 'lazy'; img.decoding = 'async'; img.alt = ''; img.src = src;
            img.addEventListener('error', () => img.remove(), { once: true });
            c.prepend(img);
          }
          const b = c.querySelector('.badge');
          b.dataset.k = kind;
          b.textContent = kind === 'stack' ? `${data.items.length} ITEMS` : BADGE[kind] || 'FILE';
          c.querySelector('.num').textContent = String(i + 1);
          box.appendChild(c);
        });
      }
      for (const c of box.children) {
        const id = c.dataset.id;
        const data = postData(id);
        const st = postState(id);
        const sig = st.state + (st.gone ? ':gone' : '');
        if (c.dataset.sig !== sig) {
          c.dataset.sig = sig;
          c.dataset.state = st.state;
          c.querySelector('.mark').innerHTML = st.state === 'error' ? ICON.cross : ICON.check;
          c.querySelector('.hov').innerHTML = st.gone ? '' : st.state === 'error' ? ICON.retry : st.state === 'saved' ? ICON.open : ICON.down;
        }
        const pz = sumSizes(data.items);
        let size = pz.known ? (pz.pending || pz.unknown ? '≥ ' : '') + fmtSize(pz.bytes) : '';
        if (st.state === 'busy') { c.querySelector('.cring i').style.setProperty('--p', (st.pct || 0).toFixed(3)); size = `${Math.round((st.pct || 0) * 100)}%`; }
        const szEl = c.querySelector('.sz');
        if (szEl.textContent !== size) szEl.textContent = size;
        const what = st.state === 'busy' ? 'Downloading…' : st.state === 'saved' ? 'Already downloaded. Click to open it.'
          : st.gone ? `Not available anymore: ${st.reason}` : st.state === 'error' ? `Failed: ${st.reason || 'unknown error'}. Click to retry.`
          : `Download ${data.items.length > 1 ? `all ${data.items.length} items` : `this ${KIND_WORD[data.items[0].kind] || 'post'}`}` + sizeSentence(pz);
        const title = `${postName(data.meta)}${data.meta.author ? ` · @${data.meta.author}` : ''}\n${what}\nRight-click: show it on the page`;
        if (c.title !== title) { c.title = title; c.setAttribute('aria-label', title); }
      }
    }

    // ---------------------------------------------------------------- marks and always-on buttons
    // Drawn in one layer over the page and moved with the posts while scrolling.
    let placeRaf = 0;
    const schedulePlace = () => { if (!placeRaf) placeRaf = requestAnimationFrame(place); };
    function wantLayer() { return !!(settings.markSaved || settings.alwaysShowButton); }
    function renderMarks() {
      if (!wantLayer()) { for (const m of marks.values()) { m.frame.remove(); m.btn.remove(); } marks.clear(); return; }
      for (const [id, m] of marks) if (!posts.has(id)) { m.frame.remove(); m.btn.remove(); marks.delete(id); }
      for (const id of posts.keys()) {
        const data = postData(id);
        if (!data?.items.length) continue;
        let m = marks.get(id);
        if (!m) {
          m = { frame: document.createElement('div'), btn: document.createElement('button') };
          m.frame.className = 'frame'; m.frame.innerHTML = '<span class="fm"></span>';
          m.btn.type = 'button'; m.btn.className = 'pb'; m.btn.dataset.id = id;
          m.btn.innerHTML = '<i class="ic" style="display:contents"></i><span class="lb"></span>';
          layer.append(m.frame, m.btn);
          marks.set(id, m);
        }
        const st = postState(id);
        const fs = settings.markSaved ? st.state : 'idle';
        if (m.frame.dataset.state !== fs) { m.frame.dataset.state = fs; m.frame.querySelector('.fm').innerHTML = fs === 'error' ? ICON.cross : ICON.check; }
        // the button: like the hover button
        const many = data.items.length > 1;
        const pz = sumSizes(notSaved(data.items));
        const size = pz.known ? ` · ${pz.pending || pz.unknown ? '≥ ' : ''}${fmtSize(pz.bytes)}` : '';
        let label, title, icon = st.state;
        if (st.state === 'busy') { label = `${Math.round((st.pct || 0) * 100)}%`; title = 'Downloading…'; icon = 'busy'; }
        else if (st.state === 'saved') { label = 'Saved'; title = 'Already downloaded. Click to open it.'; }
        else if (st.state === 'error' && st.gone) { label = 'Removed'; title = `Not available anymore: ${st.reason}`; }
        else if (st.state === 'error') { label = 'Retry'; title = `Failed: ${st.reason || 'unknown error'}. Click to retry.`; }
        else { icon = many ? 'stack' : data.items[0].kind; label = (many ? `All ${data.items.length}` : KIND_LABEL[data.items[0].kind] || 'Media') + size; title = `Download ${many ? `all ${data.items.length} items` : `this ${KIND_WORD[data.items[0].kind] || 'post'}`}` + sizeSentence(pz); }
        m.btn.dataset.state = st.state;
        const ih = icon === 'busy' ? ICON.spin : icon === 'saved' ? ICON.check : icon === 'error' ? ICON.retry : ICON[icon] || ICON.image;
        if (m.btn.dataset.icon !== icon) { m.btn.querySelector('.ic').innerHTML = ih; m.btn.dataset.icon = icon; }
        const lb = m.btn.querySelector('.lb');
        if (lb.textContent !== label) lb.textContent = label;
        if (m.btn.title !== title) { m.btn.title = title; m.btn.setAttribute('aria-label', title); }
      }
      schedulePlace();
    }
    // X opens photos, videos and pop-ups in a layer marked aria-modal, drawn over the page.
    const openModal = () => [...document.querySelectorAll('[aria-modal="true"]')].find((el) => el.getClientRects().length) || null;

    function place() {
      placeRaf = 0;
      if (dead || !marks.size) return;
      const vh = window.innerHeight, vw = window.innerWidth;
      const right = settings.hoverCorner === 'top-right';
      // An opened photo or video (and other pop-ups) covers the page: posts behind it get no marks.
      const modal = openModal();
      for (const [id, m] of marks) {
        const post = posts.get(id);
        const media = post && findMediaEl(post);
        const r = media?.getBoundingClientRect();
        const on = r && r.bottom > 0 && r.top < vh && r.width > 40 && r.height > 40 && !(modal && !modal.contains(post));
        const showFrame = on && m.frame.dataset.state !== 'idle';
        m.frame.style.display = showFrame ? '' : 'none';
        if (showFrame) Object.assign(m.frame.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
        // The always-on button sits in the bottom corner; the hover button takes over on the hovered post.
        const showBtn = on && settings.alwaysShowButton && !(cur && cur.post === post && ui.pill.visible);
        m.btn.hidden = !showBtn;
        if (showBtn) {
          const y = Math.min(r.bottom, vh) - 32;
          m.btn.style.top = Math.max(r.top + 6, y) + 'px';
          if (right) { m.btn.style.left = ''; m.btn.style.right = Math.max(6, vw - r.right + 8) + 'px'; }
          else { m.btn.style.right = ''; m.btn.style.left = r.left + 8 + 'px'; }
        }
      }
    }
    window.addEventListener('scroll', schedulePlace, { capture: true, passive: true });
    window.addEventListener('resize', schedulePlace, { passive: true });
    const placeTimer = setInterval(() => { if (marks.size) schedulePlace(); }, 700); // layout changes without scrolling

    // ---------------------------------------------------------------- render
    function render() {
      if (dead || !host) return;
      renderFab();
      renderPanel();
      renderMarks();
    }

    function start() {
      if (dead) return;
      mount();
      scan();
      mo.observe(document.body || document.documentElement, { childList: true, subtree: true });
    }

    return {
      start, render, jobDone, refresh,
      destroy() { mo.disconnect(); clearInterval(placeTimer); host?.remove(); host = null; },
    };
  })();

  // ================================================================ context menu

  let lastCtx = null;
  const MEDIA_TAGS = new Set(['IMG', 'VIDEO']);

  function prepareContext(e) {
    const path = e.composedPath();
    const post = postFromPath(path);
    const mediaTarget = path.find((n) => n instanceof Element && (MEDIA_TAGS.has(n.tagName) || n.matches(MEDIA_SEL)));
    let id = post && postIdOf(post);
    let onMedia = !!mediaTarget;
    if (post && !onMedia) {
      const m = findMediaEl(post);
      onMedia = !!m && inside(e.clientX, e.clientY, m.getBoundingClientRect(), 2);
    }
    if (!id && mediaTarget) id = postIdFromUrl(); // e.g. the full-screen photo viewer (/status/<id>/photo/1)
    if (!id || !onMedia || noMedia.has(id)) {
      lastCtx = null;
      send({ type: 'menuState', single: null, all: null });
      return;
    }
    lastCtx = { id, post, mediaTarget, x: e.clientX, y: e.clientY, t: Date.now() };
    updateMenu(lastCtx);
    if (!resolved.has(id)) {
      resolve(id).then(async (data) => {
        await refreshSaved(data.items.map((i) => i.key));
        if (lastCtx?.id === id) updateMenu(lastCtx);
      }).catch(() => {});
    }
  }

  function pickItem(ctx, items) {
    const box = ctx.mediaTarget?.closest?.(MEDIA_SEL) || ctx.mediaTarget;
    const m = matchItem(ctx.mediaTarget, items) || [...(box?.querySelectorAll?.('img, video') || [])].map((el) => matchItem(el, items)).find(Boolean);
    if (m) return m;
    if (ctx.post) { const el = findMediaEl(ctx.post); if (el) return visibleItem(el, items); }
    return items[0];
  }

  function updateMenu(ctx) {
    const data = resolved.get(ctx.id);
    if (!data) {
      const gallery = ctx.post && mediaBoxes(ctx.post).length > 1;
      send({ type: 'menuState', single: 'Download media', all: gallery ? 'Download all media in this post' : null });
      return;
    }
    if (!data.items.length) return send({ type: 'menuState', single: null, all: null });
    const it = pickItem(ctx, data.items);
    const n = data.items.length;
    const w = KIND_WORD[it.kind] || 'media';
    const tag = (key) => (saved.get(key) ? '  (already saved)' : '');
    const single = n > 1 ? `Download this ${w} (${it.index} of ${n})${tag(it.key)}` : `Download ${w}${tag(it.key)}`;
    const allSaved = data.items.every((i) => saved.get(i.key));
    const all = n > 1 ? `Download all ${n} items from this post${allSaved ? '  (already saved)' : ''}` : null;
    send({ type: 'menuState', single, all });
  }

  window.addEventListener('mousedown', (e) => { if (e.button === 2 && !dead) prepareContext(e); }, true);
  window.addEventListener('contextmenu', (e) => {
    if (dead) return;
    if (!lastCtx || Date.now() - lastCtx.t > 800) prepareContext(e); // keyboard menu key / Shift+F10
    // Over media, keep page scripts from swallowing the native menu (and with it our entries).
    if (lastCtx && !e.shiftKey) e.stopImmediatePropagation();
  }, true);

  async function onMenuClick(msg) {
    let ctx = lastCtx;
    if (!ctx) {
      ui.toast({ kind: 'info', title: 'Right-click on the media', msg: 'Open the menu on a post\'s video, GIF or image.' });
      return true;
    }
    const t = ui.toast({ kind: 'busy', title: 'Looking up post…', pct: null });
    let data;
    try { data = resolved.get(ctx.id) || (await resolve(ctx.id)); }
    catch (e) { t.update({ kind: 'error', title: "Couldn't load this post", msg: String(e.message || e) }); return true; }
    t.close();
    if (!data.items.length) {
      ui.toast({ kind: 'warn', title: 'Nothing to download', msg: 'No video, GIF or image was found in this post.' });
      return true;
    }
    let items;
    if (msg.which === 'all') items = data.items;
    else items = [pickItem(ctx, data.items)];
    startJob(data, items, { origin: 'menu' });
    return true;
  }

  RMD.getSettings().then((s) => { settings = s; pageUi.start(); });

  // ================================================================ messages

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (dead) return;
    if (msg?.type === 'job') onJobEvent(msg);
    else if (msg?.type === 'menuClick') {
      onMenuClick(msg).then((handled) => sendResponse({ handled }), () => sendResponse({ handled: false }));
      return true;
    }
  });
})();
