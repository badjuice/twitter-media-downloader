/* Playback bar on GIFs (setting "Progress bar on GIFs"). Shared, unchanged, by the Reddit, Twitter, RealBooru
   and Erome Media Downloaders.

   - Looping videos without controls (what most sites show for a "GIF"): a bar along the bottom shows
     how far the loop is; click or drag it to jump. Players that already have their own seek bar
     are left alone.
   - Real .gif images: a browser can't say where an animated image is in its loop, so the GIF is
     decoded here (the browser's own ImageDecoder) and played on a canvas laid exactly over the
     image, with the frame timings read from the file. That makes the bar exact and lets it seek.
     Only done while nothing covers the image (a blur or spoiler overlay stays untouched). */
(function () {
  'use strict';
  if (window.top !== window) return;
  try { if (!chrome.runtime?.id || !chrome.storage) return; } catch { return; }

  const TAKEOVER = 'mdgb-takeover'; // a newer copy (extension reloaded) replaces this one
  document.dispatchEvent(new CustomEvent(TAKEOVER));
  let dead = false;
  document.addEventListener(TAKEOVER, () => { dead = true; stopAll(); }, { once: true });

  const MIN_W = 120, MIN_H = 80; // smaller media (thumbnails, avatars) get no bar
  const MAX_BYTES = 30 * 1048576; // bigger GIFs aren't decoded here
  const MAX_VIDEO_S = 180; // longer looping videos aren't "GIFs"
  const players = new Map(); // media element -> player
  const skip = new WeakSet(); // media checked and not eligible (static GIF, failed, has own controls)
  const failedUrls = new Set();
  let enabled = true;

  // ------------------------------------------------------------------ finding media (also inside open shadow roots)

  const isGifUrl = (u) => {
    try {
      const x = new URL(u, location.href);
      return /\.gif$/i.test(x.pathname) && !/[?&]format=(png8?|jpe?g|pjpg|webp|mp4)\b/i.test(x.search);
    } catch { return false; }
  };
  function* roots() {
    const stack = [document];
    while (stack.length) {
      const root = stack.pop();
      yield root;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.shadowRoot) stack.push(n.shadowRoot);
    }
  }
  function scan() {
    if (dead || !enabled) return;
    for (const root of roots()) {
      for (const m of root.querySelectorAll('img, video')) {
        if (players.has(m) || skip.has(m)) continue;
        if (m.tagName === 'IMG' ? isGifUrl(m.currentSrc || m.src) : m.loop && !m.controls) watch(m);
      }
    }
    for (const [m, p] of players) if (!m.isConnected || p.src !== srcOf(m)) destroy(p);
  }
  const srcOf = (m) => m.currentSrc || m.src || '';

  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const p = players.get(e.target);
      if (!p) continue;
      p.visible = e.isIntersecting;
      if (p.visible) activate(p); else sleep(p);
    }
    kick();
  });
  function watch(m) {
    const p = { el: m, kind: m.tagName === 'IMG' ? 'gif' : 'video', src: srcOf(m), visible: false, state: 'idle' };
    players.set(m, p);
    io.observe(m);
  }

  // ------------------------------------------------------------------ the bar

  const css = (el, s) => { el.style.cssText = s; return el; };
  function makeBar(p) {
    const bar = css(document.createElement('div'), 'position:absolute;left:0;top:0;width:0;height:18px;z-index:5;cursor:pointer;touch-action:none;display:none;');
    bar.dataset.mdgb = '';
    bar.title = 'Click or drag to jump';
    const track = css(document.createElement('div'), 'position:absolute;left:0;right:0;bottom:0;height:3px;background:rgba(255,255,255,.32);box-shadow:0 0 3px rgba(0,0,0,.45);transition:height .12s;');
    const fill = css(document.createElement('div'), 'position:absolute;left:0;top:0;bottom:0;width:0;background:#fff;');
    const knob = css(document.createElement('div'), 'position:absolute;top:50%;left:0;width:12px;height:12px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.5);transform:translate(-50%,-50%);opacity:0;transition:opacity .12s;');
    const label = css(document.createElement('div'), 'position:absolute;left:6px;bottom:12px;padding:2px 7px;border-radius:999px;background:rgba(0,0,0,.7);color:#fff;font:600 11px/1.35 system-ui,-apple-system,"Segoe UI",sans-serif;font-variant-numeric:tabular-nums;white-space:nowrap;pointer-events:none;opacity:0;transition:opacity .12s;');
    track.append(fill, knob);
    bar.append(track, label);
    const hover = (on) => { track.style.height = on ? '6px' : '3px'; knob.style.opacity = label.style.opacity = on ? '1' : '0'; };
    bar.addEventListener('pointerenter', () => hover(true));
    bar.addEventListener('pointerleave', () => { if (!p.scrubbing) hover(false); });
    // The bar belongs to the extension: keep clicks from opening links or the site's viewer.
    for (const t of ['click', 'mousedown', 'mouseup', 'dblclick', 'auxclick']) bar.addEventListener(t, (e) => { e.preventDefault(); e.stopPropagation(); });
    const fracAt = (e) => { const r = track.getBoundingClientRect(); return Math.min(1, Math.max(0, (e.clientX - r.left) / (r.width || 1))); };
    bar.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault(); e.stopPropagation();
      try { bar.setPointerCapture(e.pointerId); } catch { /* not a capturable pointer */ }
      p.scrubbing = true;
      scrubStart(p);
      seek(p, fracAt(e));
    });
    bar.addEventListener('pointermove', (e) => { if (p.scrubbing) seek(p, fracAt(e)); });
    const end = (e) => {
      if (!p.scrubbing) return;
      p.scrubbing = false;
      scrubEnd(p);
      if (!bar.matches(':hover')) hover(false);
      e.stopPropagation();
    };
    bar.addEventListener('pointerup', end);
    bar.addEventListener('pointercancel', end);
    p.bar = bar; p.fill = fill; p.knob = knob; p.label = label;
    p.el.after(bar);
  }

  // Place an absolutely positioned helper (bar or canvas) over a box of the media, whatever the
  // helper's containing block is: measure where it is, then shift it by the difference.
  function placeAt(node, x, y, w, h) {
    node.style.width = w + 'px';
    if (h != null) node.style.height = h + 'px';
    const curL = parseFloat(node.style.left) || 0, curT = parseFloat(node.style.top) || 0;
    const r = node.getBoundingClientRect();
    const nl = Math.round((x - (r.left - curL)) * 10) / 10, nt = Math.round((y - (r.top - curT)) * 10) / 10;
    if (nl !== curL) node.style.left = nl + 'px';
    if (nt !== curT) node.style.top = nt + 'px';
  }

  // The part of the element the picture actually covers (object-fit: contain leaves bars).
  function contentRect(m, r) {
    const nw = m.naturalWidth || m.videoWidth, nh = m.naturalHeight || m.videoHeight;
    const fit = getComputedStyle(m).objectFit;
    if (!nw || !nh || (fit !== 'contain' && fit !== 'scale-down')) return r;
    const s = Math.min(r.width / nw, r.height / nh, fit === 'scale-down' ? 1 : Infinity);
    const w = nw * s, h = nh * s;
    return { left: r.left + (r.width - w) / 2, top: r.top + (r.height - h) / 2, width: w, height: h };
  }

  const fmtT = (s) => (s < 60 ? s.toFixed(1) + ' s' : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`);
  function draw(p, cur, total) {
    const r = p.el.getBoundingClientRect();
    if (!r.width || !r.height) { p.bar.style.display = 'none'; return; }
    const c = contentRect(p.el, r);
    p.bar.style.display = '';
    placeAt(p.bar, c.left, c.top + c.height - 18, c.width);
    if (p.canvas) placeAt(p.canvas, r.left, r.top, r.width, r.height);
    const f = total > 0 ? Math.min(1, cur / total) : 0;
    const pct = (f * 100).toFixed(2) + '%';
    if (p.fill.style.width !== pct) { p.fill.style.width = pct; p.knob.style.left = pct; }
    const txt = `${fmtT(cur)} / ${fmtT(total)}`;
    if (p.label.textContent !== txt) p.label.textContent = txt;
  }

  // ------------------------------------------------------------------ videos

  // A player with its own seek bar near the video (Reddit's video player, video.js…) needs no second one.
  const SEEK_SEL = '[role="slider"], input[type="range"], [class*="progress" i], [class*="seek" i], [class*="scrub" i], [class*="timeline" i], media-time-range';
  function hasOwnSeekBar(v) {
    const vr = v.getBoundingClientRect();
    let node = v;
    for (let i = 0; i < 4; i++) {
      const parent = node.parentElement || node.getRootNode()?.host;
      if (!parent) return false;
      const pr = parent.getBoundingClientRect();
      if (pr.height > vr.height + 140 || pr.width > vr.width + 140) return false; // reached the page around the player
      for (const scope of [parent, parent.shadowRoot]) {
        for (const hit of scope?.querySelectorAll(SEEK_SEL) || []) if (!hit.closest('[data-mdgb]') && hit !== v) return true;
      }
      node = parent;
    }
    return false;
  }

  function activateVideo(p) {
    const v = p.el;
    const go = () => {
      if (!players.has(v) || p.state !== 'idle') return;
      const r = v.getBoundingClientRect();
      if (!(v.duration > 0) || !isFinite(v.duration) || v.duration > MAX_VIDEO_S || r.width < MIN_W || r.height < MIN_H || hasOwnSeekBar(v)) {
        skip.add(v); destroy(p); return;
      }
      p.state = 'ready';
      makeBar(p);
      kick();
    };
    if (v.readyState >= 1) go(); else v.addEventListener('loadedmetadata', go, { once: true });
  }

  // ------------------------------------------------------------------ GIF images

  // Frame delays straight from the file (in ms), with the browser's rule that 0–10 ms means 100 ms.
  function gifDelays(u8) {
    if (u8.length < 13 || u8[0] !== 0x47 || u8[1] !== 0x49 || u8[2] !== 0x46) return null;
    let i = 13;
    if (u8[10] & 0x80) i += 3 * (1 << ((u8[10] & 7) + 1));
    const out = [];
    let delay = 0;
    const skipBlocks = () => { while (i < u8.length) { const n = u8[i++]; if (!n) break; i += n; } };
    while (i < u8.length) {
      const b = u8[i++];
      if (b === 0x21) {
        const label = u8[i++];
        if (label === 0xf9 && u8[i] >= 4) delay = u8[i + 2] | (u8[i + 3] << 8);
        skipBlocks();
      } else if (b === 0x2c) {
        const flags = u8[i + 8];
        i += 9;
        if (flags & 0x80) i += 3 * (1 << ((flags & 7) + 1));
        i++; // LZW code size
        skipBlocks();
        out.push(delay <= 1 ? 100 : delay * 10);
        delay = 0;
      } else break; // trailer
    }
    return out;
  }

  async function gifBytes(url) {
    if (new URL(url, location.href).origin === location.origin) {
      const r = await fetch(url, { credentials: 'include' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const buf = await r.arrayBuffer();
      if (buf.byteLength > MAX_BYTES) throw new Error('too big');
      return new Uint8Array(buf);
    }
    // Other hosts: the extension's worker fetches it (it may read files the page itself can't).
    const r = await chrome.runtime.sendMessage({ type: 'gifBytes', url });
    if (!r?.b64) throw new Error(r?.error || 'no data');
    const s = atob(r.b64);
    const u8 = new Uint8Array(s.length);
    for (let k = 0; k < s.length; k++) u8[k] = s.charCodeAt(k);
    return u8;
  }

  // Is the image the top thing at its centre? (Not under a blur, spoiler or play-button overlay.)
  function onTop(p) {
    const r = p.el.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) return true; // can't tell off screen: keep as is
    let hit = document.elementFromPoint(x, y);
    while (hit?.shadowRoot) { const inner = hit.shadowRoot.elementFromPoint(x, y); if (!inner || inner === hit) break; hit = inner; }
    return hit === p.el || hit === p.canvas || !!hit?.closest?.('[data-mdgb]') || (hit && p.el.contains?.(hit));
  }
  const blurred = (m) => { const cs = getComputedStyle(m); return cs.filter !== 'none' || cs.visibility === 'hidden' || Number(cs.opacity) < 0.05; };

  async function activateGif(p) {
    const m = p.el;
    const r = m.getBoundingClientRect();
    if (!m.complete || !m.naturalWidth) { m.addEventListener('load', () => { if (p.state === 'idle' && p.visible) activateGif(p); }, { once: true }); return; }
    if (r.width < MIN_W || r.height < MIN_H) return; // may grow later: checked again on the next scan
    if (typeof ImageDecoder !== 'function' || failedUrls.has(p.src)) { skip.add(m); destroy(p); return; }
    p.state = 'loading';
    try {
      p.bytes ||= await gifBytes(p.src);
      const delays = gifDelays(p.bytes);
      if (!delays || delays.length < 2) throw new Error('static');
      p.delays = delays;
      p.ends = [];
      let t = 0;
      for (const d of delays) p.ends.push((t += d));
      p.total = t;
      if (!players.has(m) || !p.visible) { p.state = 'idle'; return; }
      await openDecoder(p);
      p.state = 'ready';
      p.t0 = performance.now();
      makeBar(p);
      kick();
    } catch (e) {
      failedUrls.add(p.src);
      skip.add(m);
      destroy(p);
    }
  }

  async function openDecoder(p) {
    p.dec = new ImageDecoder({ data: p.bytes, type: 'image/gif' });
    await p.dec.tracks.ready;
    const n = p.dec.tracks.selectedTrack?.frameCount || 0;
    if (n < 2) throw new Error('static');
    if (n < p.delays.length) { p.delays.length = n; p.ends.length = n; p.total = p.ends[n - 1]; }
    p.shown = -1;
  }

  const frameAt = (p, t) => {
    let lo = 0, hi = p.ends.length - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (p.ends[mid] > t) hi = mid; else lo = mid + 1; }
    return lo;
  };
  function showFrame(p, idx) {
    if (p.decoding || idx === p.shown || !p.dec) return;
    p.decoding = true;
    p.dec.decode({ frameIndex: idx }).then(({ image }) => {
      p.decoding = false;
      if (!p.dec) { image.close(); return; }
      if (!p.canvas) {
        const c = css(document.createElement('canvas'), 'position:absolute;left:0;top:0;pointer-events:none;margin:0;');
        c.dataset.mdgb = '';
        c.width = image.displayWidth; c.height = image.displayHeight;
        p.ctx = c.getContext('2d');
        p.canvas = c;
        p.el.after(c);
      }
      const cs = getComputedStyle(p.el);
      p.canvas.style.objectFit = cs.objectFit;
      p.canvas.style.objectPosition = cs.objectPosition;
      p.canvas.style.borderRadius = cs.borderRadius;
      p.ctx.clearRect(0, 0, p.canvas.width, p.canvas.height);
      p.ctx.drawImage(image, 0, 0, p.canvas.width, p.canvas.height);
      image.close();
      p.shown = idx;
      if (p.hiddenImg == null) { p.hiddenImg = p.el.style.opacity; p.el.style.opacity = '0'; } // the canvas shows it now
    }, () => { p.decoding = false; });
  }
  function showImg(p) { // give the page its own image back
    if (p.hiddenImg != null) { p.el.style.opacity = p.hiddenImg; p.hiddenImg = null; }
    if (p.canvas) { p.canvas.remove(); p.canvas = null; p.ctx = null; }
  }

  // ------------------------------------------------------------------ seeking

  function scrubStart(p) {
    if (p.kind === 'video') { p.wasPlaying = !p.el.paused; p.el.pause(); }
  }
  function seek(p, frac) {
    if (p.kind === 'video') { p.el.currentTime = frac * p.el.duration; return; }
    p.scrubT = Math.min(p.total - 1, frac * p.total);
    showFrame(p, frameAt(p, p.scrubT));
  }
  function scrubEnd(p) {
    if (p.kind === 'video') { if (p.wasPlaying) p.el.play().catch(() => {}); return; }
    p.t0 = performance.now() - (p.scrubT || 0);
    p.scrubT = null;
  }

  // ------------------------------------------------------------------ life cycle

  function activate(p) {
    if (!enabled || dead || p.state !== 'idle') { if (p.state === 'sleeping') wake(p); return; }
    if (p.kind === 'video') activateVideo(p); else activateGif(p);
  }
  // Off screen: stop drawing and free the decoder (the file stays, so coming back is instant).
  function sleep(p) {
    if (p.state !== 'ready') return;
    p.state = 'sleeping';
    if (p.kind === 'gif') { try { p.dec?.close(); } catch {} p.dec = null; showImg(p); }
  }
  async function wake(p) {
    p.state = 'waking';
    try {
      if (p.kind === 'gif') await openDecoder(p);
      p.state = 'ready';
      p.t0 = performance.now();
      kick();
    } catch { destroy(p); }
  }
  function destroy(p) {
    io.unobserve(p.el);
    players.delete(p.el);
    try { p.dec?.close(); } catch {}
    p.dec = null;
    if (p.kind === 'gif') showImg(p);
    p.bar?.remove();
    p.state = 'gone';
  }
  function stopAll() { for (const p of [...players.values()]) destroy(p); }

  let raf = 0, lastCheck = 0;
  function loop(now) {
    raf = 0;
    if (dead) return;
    let any = false;
    const check = now - lastCheck > 1000; // overlays and blur can come and go
    if (check) lastCheck = now;
    for (const p of players.values()) {
      if (p.state !== 'ready' || !p.visible) continue;
      any = true;
      if (p.kind === 'video') { draw(p, p.el.currentTime || 0, p.el.duration || 0); continue; }
      if (check && (blurred(p.el) && p.hiddenImg == null || !onTop(p))) {
        // Something covers the GIF (or it's blurred): hand it back to the page, bar hidden.
        showImg(p); p.bar.style.display = 'none'; p.covered = true; continue;
      }
      if (p.covered && !check) continue;
      p.covered = false;
      const t = p.scrubT != null ? p.scrubT : (now - p.t0) % p.total;
      if (p.scrubT == null) showFrame(p, frameAt(p, t));
      draw(p, t / 1000, p.total / 1000);
    }
    if (any) raf = requestAnimationFrame(loop);
  }
  const kick = () => { if (!raf && !dead) raf = requestAnimationFrame(loop); };

  // ------------------------------------------------------------------ start

  let scanT = 0;
  const queueScan = () => { clearTimeout(scanT); scanT = setTimeout(scan, 400); };
  chrome.storage.sync.get('gifBar').then((r) => {
    enabled = r.gifBar !== false;
    if (!enabled || dead) return;
    const start = () => {
      scan();
      new MutationObserver(() => { if (!dead) queueScan(); }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'loop'] });
      setInterval(() => { if (!dead && enabled) scan(); }, 2500); // changes inside shadow roots aren't observed above
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true }); else start();
  }, () => {});
  chrome.storage.onChanged.addListener((ch, area) => {
    if (dead || area !== 'sync' || !('gifBar' in ch)) return;
    enabled = ch.gifBar.newValue !== false;
    if (enabled) scan(); else stopAll();
  });
})();
