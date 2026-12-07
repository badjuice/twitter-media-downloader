/* On-page UI (hover pill + toasts) rendered inside a closed-off shadow root so Twitter's CSS can't touch it. */
(function () {
  'use strict';

  const CSS = `
:host { all: initial; }
.layer { position: fixed; inset: 0; pointer-events: none; z-index: 2147483647;
  font: 500 13px/1.25 system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  color: #fff; -webkit-font-smoothing: antialiased; }
svg { display: block; }

/* ---------- pill ---------- */
.pill { position: fixed; top: 0; left: 0; display: flex; align-items: center; gap: 2px; padding: 3px;
  border-radius: 999px; background: rgba(16, 16, 20, .6);
  -webkit-backdrop-filter: blur(12px) saturate(1.5); backdrop-filter: blur(12px) saturate(1.5);
  border: 1px solid rgba(255, 255, 255, .14);
  box-shadow: 0 8px 24px rgba(0, 0, 0, .32), 0 1px 2px rgba(0, 0, 0, .35);
  pointer-events: auto; opacity: 0; visibility: hidden;
  transition: opacity .15s ease, visibility 0s linear .15s; will-change: transform; }
.pill.on { opacity: 1; visibility: visible; transition: opacity .15s ease; }
.btn { all: unset; box-sizing: border-box; position: relative; display: inline-flex; align-items: center; gap: 6px;
  height: 28px; padding: 0 11px 0 8px; border-radius: 999px; cursor: pointer; color: #fff;
  font: 650 12.5px/1 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; letter-spacing: .01em;
  white-space: nowrap; font-variant-numeric: tabular-nums; transition: background .12s ease, color .12s ease, transform .08s ease; }
.btn:hover { background: rgba(255, 255, 255, .14); }
.btn:active { transform: scale(.95); }
.btn:focus-visible { outline: 2px solid #ff6a33; outline-offset: 1px; }
.btn[data-state="busy"], .btn[data-state="loading"] { cursor: progress; }
.btn[data-state="saved"], .btn[data-state="done"] { color: #4ade80; }
.btn[data-state="error"] { color: #fca5a5; }
.btn .ico { width: 16px; height: 16px; flex: none; }
.btn[data-state="done"] .ico { animation: pop .35s cubic-bezier(.2, .9, .3, 1.4); }
.btn[data-state="error"] .ico { animation: shake .4s ease; }
.btn .lab { display: inline-block; text-align: center; overflow: hidden; text-overflow: ellipsis; vertical-align: middle; }
/* Smaller steps when the button is wider than the picture it sits on (see fit()). */
.pill.c1 .btn { height: 25px; padding: 0 8px 0 6px; gap: 4px; font-size: 11.5px; }
.pill.c1 .btn.icon-only { width: 25px; padding: 0; }
.pill.c1 .btn .ico { width: 14px; height: 14px; }
.pill.c2 { padding: 2px; }
.pill.c2 .btn { height: 23px; padding: 0 6px 0 5px; gap: 3px; font-size: 10.5px; letter-spacing: 0; }
.pill.c2 .btn.icon-only { width: 23px; padding: 0; }
.pill.c2 .btn .ico { width: 13px; height: 13px; }
.btn[data-id="more"][aria-expanded="true"] { background: rgba(255, 255, 255, .18); }
.btn.icon-only { width: 28px; padding: 0; justify-content: center; }
.sep { width: 1px; height: 16px; background: rgba(255, 255, 255, .18); flex: none; }
.ring .track { stroke: rgba(255, 255, 255, .22); }
.ring .bar { stroke: #ff6a33; transition: stroke-dashoffset .25s ease; }
.spin { animation: spin .8s linear infinite; transform-origin: 50% 50%; }

/* ---------- media grid ---------- */
.grid { position: fixed; top: 0; left: 0; padding: 10px; border-radius: 16px; background: rgba(16, 16, 20, .62);
  -webkit-backdrop-filter: blur(16px) saturate(1.5); backdrop-filter: blur(16px) saturate(1.5);
  border: 1px solid rgba(255, 255, 255, .14); box-shadow: 0 14px 36px rgba(0, 0, 0, .4), 0 2px 6px rgba(0, 0, 0, .3);
  pointer-events: none; opacity: 0; visibility: hidden; transform-origin: var(--ox, left) top;
  transition: opacity .14s ease, visibility 0s linear .14s; }
.grid.on { pointer-events: auto; opacity: 1; visibility: visible; transition: opacity .14s ease; animation: gin .2s cubic-bezier(.2, .9, .3, 1.15); }
.g-head { display: flex; justify-content: space-between; gap: 12px; margin: 0 2px 8px; font: 650 12px/1.2 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: rgba(255, 255, 255, .92); }
.g-sum { font-weight: 500; color: rgba(255, 255, 255, .62); white-space: nowrap; }
.g-sum .ok { color: #4ade80; } .g-sum .bad { color: #f87171; }
.cells { display: grid; grid-template-columns: repeat(var(--cols), var(--cell)); gap: 6px; }
.cell { all: unset; box-sizing: border-box; position: relative; width: var(--cell); height: var(--cell); border-radius: 10px; overflow: hidden;
  cursor: pointer; background: rgba(255, 255, 255, .08); box-shadow: inset 0 0 0 1px rgba(255, 255, 255, .1);
  transition: transform .1s ease, box-shadow .15s ease; }
.grid.on .cell { animation: cin .22s ease backwards; animation-delay: calc(var(--i) * 18ms); }
.cell:hover { transform: translateY(-1px); }
.cell:active { transform: scale(.95); }
.cell:focus-visible { outline: 2px solid #ff6a33; outline-offset: 2px; }
.cell img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; transition: filter .15s ease; }
.cell .ph { position: absolute; inset: 0; display: grid; place-items: center; color: rgba(255, 255, 255, .5); }
.cell .ph .ico { width: 20px; height: 20px; }
.cell::after { content: ""; position: absolute; inset: 0; background: linear-gradient(to top, rgba(0, 0, 0, .55), transparent 55%); pointer-events: none; }
.num { position: absolute; left: 5px; bottom: 4px; z-index: 1; font: 750 12.5px/1 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  color: #fff; text-shadow: 0 1px 3px rgba(0, 0, 0, .8); font-variant-numeric: tabular-nums; }
.mark { position: absolute; top: 4px; right: 4px; z-index: 1; width: 18px; height: 18px; border-radius: 50%; display: none; place-items: center; color: #fff; }
.mark .ico { width: 12px; height: 12px; }
.hov { position: absolute; inset: 0; z-index: 1; display: grid; place-items: center; opacity: 0; transition: opacity .12s ease; background: rgba(0, 0, 0, .35); }
.hov:empty { display: none; }
.hov .ico { width: 20px; height: 20px; }
.cell:hover .hov { opacity: 1; }
.cell .cring { position: absolute; inset: 0; z-index: 1; display: none; place-items: center; }
.cell .cring .ico { width: 24px; height: 24px; }
.cell[data-current="true"] { box-shadow: inset 0 0 0 2px rgba(255, 255, 255, .9); }
.cell[data-state="saved"], .cell[data-state="done"] { box-shadow: inset 0 0 0 2px #22c55e; }
.cell[data-state="saved"] .num, .cell[data-state="done"] .num { color: #4ade80; }
.cell[data-state="saved"] .mark, .cell[data-state="done"] .mark { display: grid; background: #16a34a; }
.cell[data-state="error"] { box-shadow: inset 0 0 0 2px #ef4444; }
.cell[data-state="error"] .num { color: #f87171; }
.cell[data-state="error"] .mark { display: grid; background: #dc2626; }
.cell[data-state="error"] img { filter: grayscale(.6) brightness(.8); }
.cell[data-state="busy"] { cursor: progress; }
.cell[data-state="busy"] img { filter: brightness(.45); }
.cell[data-state="busy"] .cring { display: grid; }
.cell[data-state="busy"] .hov { display: none; }
.cell.flash .mark { animation: pop .4s cubic-bezier(.2, .9, .3, 1.6); }
.cell.flash::before { content: ""; position: absolute; inset: 0; z-index: 2; border-radius: 10px; box-shadow: inset 0 0 0 2px #4ade80; animation: pulse .6s ease-out forwards; pointer-events: none; }
.grid.on .cell.shake, .cell.shake { animation: shake .4s ease; animation-delay: 0s; }

/* ---------- toasts ---------- */
.toasts { position: fixed; left: 20px; bottom: 20px; display: flex; flex-direction: column-reverse; gap: 10px;
  width: min(360px, calc(100vw - 40px)); pointer-events: none; }
.toast { position: relative; overflow: hidden; pointer-events: auto; display: grid;
  grid-template-columns: 30px 1fr 22px; column-gap: 12px; align-items: start;
  padding: 12px 10px 12px 12px; border-radius: 14px; background: rgba(22, 22, 26, .94);
  -webkit-backdrop-filter: blur(14px); backdrop-filter: blur(14px);
  border: 1px solid rgba(255, 255, 255, .1); box-shadow: 0 14px 36px rgba(0, 0, 0, .42), 0 2px 6px rgba(0, 0, 0, .3);
  animation: tin .26s cubic-bezier(.2, .9, .3, 1.15); }
.toast.out { animation: tout .18s ease forwards; }
.t-ico { width: 30px; height: 30px; border-radius: 50%; display: grid; place-items: center; background: rgba(255, 255, 255, .08); color: #fff; }
.t-ico svg { width: 17px; height: 17px; }
.toast[data-kind="busy"] .t-ico { background: rgba(29, 155, 240, .18); color: #6cc4ff; }
.toast[data-kind="success"] .t-ico { background: rgba(34, 197, 94, .16); color: #4ade80; }
.toast[data-kind="warn"] .t-ico { background: rgba(245, 158, 11, .16); color: #fbbf24; }
.toast[data-kind="error"] .t-ico { background: rgba(239, 68, 68, .16); color: #f87171; }
.t-body { min-width: 0; padding-top: 1px; }
.t-title { font-weight: 650; font-size: 13px; color: #fff; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.t-msg { margin-top: 3px; font-size: 12px; color: rgba(255, 255, 255, .68); line-height: 1.4; overflow-wrap: anywhere; }
.t-msg:empty { display: none; }
.t-actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
.t-actions:empty { display: none; }
.t-act { all: unset; cursor: pointer; font: 650 12px/1 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; padding: 7px 11px;
  border-radius: 8px; background: rgba(255, 255, 255, .1); color: #fff; transition: background .12s; }
.t-act:hover { background: rgba(255, 255, 255, .18); }
.t-act.primary { background: #1d9bf0; }
.t-act.primary:hover { background: #ff5c1f; }
.t-act:focus-visible, .t-x:focus-visible { outline: 2px solid #ff6a33; outline-offset: 1px; }
.t-x { all: unset; cursor: pointer; width: 22px; height: 22px; display: grid; place-items: center; border-radius: 6px; color: rgba(255, 255, 255, .5); }
.t-x:hover { background: rgba(255, 255, 255, .1); color: #fff; }
.t-bar { position: absolute; left: 0; bottom: 0; height: 3px; width: 0; background: linear-gradient(90deg, #1d9bf0, #6cc4ff); transition: width .25s ease; }
.t-bar.indet { width: 35% !important; animation: indet 1.2s ease-in-out infinite; }
.t-bar[hidden] { display: none; }

@keyframes spin { to { transform: rotate(360deg); } }
@keyframes pop { 0% { transform: scale(.4); } 100% { transform: scale(1); } }
@keyframes tin { from { opacity: 0; transform: translateY(12px) scale(.97); } to { opacity: 1; transform: none; } }
@keyframes tout { to { opacity: 0; transform: translateY(6px) scale(.97); } }
@keyframes shake { 0%, 100% { transform: translateX(0); } 20% { transform: translateX(-3px); } 40% { transform: translateX(3px); } 60% { transform: translateX(-2px); } 80% { transform: translateX(2px); } }
@keyframes gin { from { opacity: 0; transform: translateY(-4px) scale(.96); } to { opacity: 1; transform: none; } }
@keyframes cin { from { opacity: 0; transform: scale(.85); } to { opacity: 1; transform: none; } }
@keyframes pulse { from { opacity: 1; transform: scale(1); } to { opacity: 0; transform: scale(1.25); } }
@keyframes indet { 0% { transform: translateX(-100%); } 100% { transform: translateX(290%); } }
@media (prefers-reduced-motion: reduce) { *, *::before, *::after { animation: none !important; transition: none !important; } }
`;

  const P = 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';
  const ICONS = {
    download: `<svg class="ico" viewBox="0 0 24 24" ${P}><path d="M12 4v11"/><path d="M7.5 10.5 12 15l4.5-4.5"/><path d="M5 19.5h14"/></svg>`,
    video: `<svg class="ico" viewBox="0 0 24 24" ${P}><rect x="3" y="5.5" width="13" height="13" rx="2.5"/><path d="m16 10.5 5-3v9l-5-3"/></svg>`,
    image: `<svg class="ico" viewBox="0 0 24 24" ${P}><rect x="3.5" y="4" width="17" height="16" rx="2.5"/><circle cx="9" cy="9.5" r="1.6"/><path d="m20.5 15.5-5-5L5 20"/></svg>`,
    gif: `<svg class="ico" viewBox="0 0 24 24" ${P}><rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M9.5 10H7.8a1.3 1.3 0 0 0-1.3 1.3v1.4A1.3 1.3 0 0 0 7.8 14h1.7v-2H8.5"/><path d="M12.5 10v4"/><path d="M15.5 14v-4h2.5M15.5 12h2"/></svg>`,
    stack: `<svg class="ico" viewBox="0 0 24 24" ${P}><rect x="7.5" y="7.5" width="13" height="13" rx="2.5"/><path d="M4 15.5V6.5A2.5 2.5 0 0 1 6.5 4h9"/><path d="M14 11v5.5M11.8 14.4 14 16.6l2.2-2.2"/></svg>`,
    check: `<svg class="ico" viewBox="0 0 24 24" ${P} stroke-width="2.4"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>`,
    alert: `<svg class="ico" viewBox="0 0 24 24" ${P}><circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5"/><path d="M12 16.5h.01"/></svg>`,
    warn: `<svg class="ico" viewBox="0 0 24 24" ${P}><path d="M12 8v5"/><path d="M12 16.5h.01"/><path d="M10.3 3.9 2.6 17.5A2 2 0 0 0 4.3 20.5h15.4a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/></svg>`,
    more: `<svg class="ico" viewBox="0 0 24 24" fill="currentColor"><circle cx="6" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="18" cy="12" r="1.8"/></svg>`,
    cross: `<svg class="ico" viewBox="0 0 24 24" ${P} stroke-width="3"><path d="M7 7l10 10M17 7 7 17"/></svg>`,
    retry: `<svg class="ico" viewBox="0 0 24 24" ${P}><path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4.5V11h-6.5"/></svg>`,
    x: `<svg viewBox="0 0 24 24" width="14" height="14" ${P}><path d="M6 6l12 12M18 6 6 18"/></svg>`,
  };
  const ring = (pct) => {
    if (pct == null || !isFinite(pct)) {
      return `<svg class="ico ring spin" viewBox="0 0 24 24" fill="none" stroke-width="2.6"><circle class="track" cx="12" cy="12" r="8.5"/><circle class="bar" cx="12" cy="12" r="8.5" stroke-dasharray="53.4" stroke-dashoffset="38" stroke-linecap="round"/></svg>`;
    }
    const c = 53.4;
    const off = c * (1 - Math.max(0.03, Math.min(1, pct)));
    return `<svg class="ico ring" viewBox="0 0 24 24" fill="none" stroke-width="2.6" style="transform:rotate(-90deg)"><circle class="track" cx="12" cy="12" r="8.5"/><circle class="bar" cx="12" cy="12" r="8.5" stroke-dasharray="${c}" stroke-dashoffset="${off}" stroke-linecap="round"/></svg>`;
  };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  let host, shadow, layer, pillEl, toastsEl, gridEl;
  let destroyed = false;
  function destroy() {
    destroyed = true;
    host?.remove();
  }
  function mount() {
    // Once retired (extension reloaded), late calls from old timers draw into a box that is never
    // put on the page, instead of failing.
    if (host && (host.isConnected || destroyed)) return;
    host = document.createElement('tmd-ui');
    shadow = host.attachShadow({ mode: 'closed' });
    shadow.innerHTML = `<style>${CSS}</style><div class="layer"><div class="pill" role="toolbar" aria-label="Download media"></div><div class="grid" role="group" aria-label="Media in this post"><div class="g-head"><span class="g-title"></span><span class="g-sum"></span></div><div class="cells"></div></div><div class="toasts" role="status" aria-live="polite"></div></div>`;
    layer = shadow.querySelector('.layer');
    pillEl = shadow.querySelector('.pill');
    toastsEl = shadow.querySelector('.toasts');
    gridEl = shadow.querySelector('.grid');
    gridEl.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const c = e.target.closest('.cell');
      if (c && grid.onClick) grid.onClick(c.dataset.key, e);
    });
    // Open on hovering the "more" button; stay open while the pointer is over the pill or the grid.
    pillEl.addEventListener('pointerover', (e) => {
      if (e.target.closest('.btn[data-id="more"]')) grid.setOpen(true);
      else grid.cancelClose();
    });
    gridEl.addEventListener('pointerenter', () => grid.cancelClose());
    const leave = (e) => {
      const to = e.relatedTarget;
      if (to && (pillEl.contains(to) || gridEl.contains(to))) return;
      grid.scheduleClose();
    };
    pillEl.addEventListener('pointerleave', leave);
    gridEl.addEventListener('pointerleave', leave);
    for (const t of ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'dblclick', 'contextmenu']) {
      gridEl.addEventListener(t, (e) => e.stopPropagation());
    }
    pillEl.addEventListener('click', (e) => {
      const b = e.target.closest('.btn');
      e.preventDefault();
      e.stopPropagation();
      if (b?.dataset.id === 'more') { grid.setOpen(!grid.open); return; }
      if (b && pill.onClick) pill.onClick(b.dataset.id, e);
    });
    for (const t of ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'dblclick', 'contextmenu']) {
      pillEl.addEventListener(t, (e) => e.stopPropagation());
    }
    if (!destroyed) (document.body || document.documentElement).appendChild(host);
  }

  // ------------------------------------------------------------- pill
  const pill = {
    onClick: null,
    visible: false,
    lastHtml: '',
    isHost(node) { return node === host; },
    render(buttons) {
      mount();
      const html = buttons.map((b, i) => {
        const icon = b.state === 'busy' || b.state === 'loading' ? ring(b.pct)
          : b.state === 'done' || b.state === 'saved' ? ICONS.check
          : b.state === 'error' ? ICONS.alert
          : ICONS[b.icon] || ICONS.download;
        return (i ? '<span class="sep"></span>' : '') +
          `<button class="btn${b.label ? '' : ' icon-only'}" data-id="${esc(b.id)}" data-state="${esc(b.state)}" title="${esc(b.title || '')}" aria-label="${esc(b.title || b.label)}"${b.id === 'more' ? ` aria-expanded="${grid.open}"` : ''}>${icon}${b.label ? `<span class="lab"${b.minCh ? ` style="min-width:${b.minCh}ch"` : ''}>${esc(b.label)}</span>` : ''}</button>`;
      }).join('');
      if (html !== this.lastHtml) { pillEl.innerHTML = html; this.lastHtml = html; if (this.fitRect) this.fit(this.fitRect); }
    },
    // Keep the button inside the picture: smaller text and padding first, then "…" in the label.
    fit(rect) {
      this.fitRect = rect;
      const avail = Math.max(60, rect.width - 20);
      pillEl.classList.remove('c1', 'c2');
      const labsAll = [...pillEl.querySelectorAll('.lab')];
      for (const l of labsAll) {
        l.style.maxWidth = '';
        if ('min' in l.dataset) { l.style.minWidth = l.dataset.min; delete l.dataset.min; }
        if ('full' in l.dataset) { l.textContent = l.dataset.full; delete l.dataset.full; }
      }
      if (pillEl.offsetWidth <= avail) return;
      pillEl.classList.add('c1');
      // The fixed label width (which stops the button jumping as numbers change) gives way first.
      for (const l of labsAll) if (l.style.minWidth && l.style.minWidth !== '0px') { l.dataset.min = l.style.minWidth; l.style.minWidth = '0'; }
      if (pillEl.offsetWidth <= avail) return;
      // Drop the leading word ("Album · ", "Video · "): the icon already says it, the size stays.
      for (const l of labsAll) {
        const i = l.textContent.indexOf(' · ');
        if (i > 0) { l.dataset.full = l.textContent; l.textContent = l.textContent.slice(i + 3); }
      }
      if (pillEl.offsetWidth <= avail) return;
      pillEl.classList.replace('c1', 'c2');
      if (pillEl.offsetWidth <= avail) return;
      const over = pillEl.offsetWidth - avail;
      if (over <= 0) return;
      const labs = [...pillEl.querySelectorAll('.lab')].sort((a, b) => b.offsetWidth - a.offsetWidth);
      if (labs[0]) labs[0].style.maxWidth = Math.max(24, labs[0].offsetWidth - over) + 'px';
    },
    place(rect, corner, topInset, animate) {
      if (!pillEl) return;
      if (animate) {
        pillEl.style.transition = 'opacity .15s ease, transform .22s cubic-bezier(.2, .8, .3, 1)';
        clearTimeout(this.glideT);
        this.glideT = setTimeout(() => { pillEl.style.transition = ''; }, 260);
      }
      this.fit(rect);
      const w = pillEl.offsetWidth || 120;
      const h = pillEl.offsetHeight || 34;
      const pad = 12; // a clear gap from the frame's edges, never flush against them
      const vw = document.documentElement.clientWidth;
      let x = corner === 'top-right' ? rect.right - w - pad : rect.left + pad;
      let y = Math.max(rect.top + pad, topInset + 8);
      y = Math.min(y, rect.bottom - h - pad);
      x = Math.max(6, Math.min(x, vw - w - 6));
      pillEl.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
      this.box = { x, y, w, h, corner };
      grid.place();
    },
    show() { mount(); if (!this.visible) { pillEl.classList.add('on'); this.visible = true; } },
    hide() { if (pillEl && this.visible) { pillEl.classList.remove('on'); this.visible = false; } grid.setOpen(false); },
  };

  // ------------------------------------------------------------- media grid
  const grid = {
    onClick: null,
    open: false,
    keysSig: '',
    hasModel: false,
    closeTimer: 0,
    setOpen(v) {
      mount();
      this.cancelClose();
      v = !!v && this.hasModel;
      if (v === this.open) return;
      this.open = v;
      gridEl.classList.toggle('on', v);
      pillEl.querySelector('.btn[data-id="more"]')?.setAttribute('aria-expanded', String(v));
      if (v) this.place();
    },
    scheduleClose() { if (!this.open) return; clearTimeout(this.closeTimer); this.closeTimer = setTimeout(() => this.setOpen(false), 220); },
    cancelClose() { clearTimeout(this.closeTimer); },
    /** model: {title, summaryHtml, items:[{key, index, thumb, kind, state, pct, current, title}]} or null */
    render(model) {
      mount();
      this.hasModel = !!model;
      if (!model) { this.setOpen(false); this.keysSig = ''; return; }
      gridEl.querySelector('.g-title').textContent = model.title;
      gridEl.querySelector('.g-sum').innerHTML = model.summaryHtml;
      const box = gridEl.querySelector('.cells');
      const n = model.items.length;
      const cols = n <= 4 ? n : n <= 9 ? 3 : n <= 16 ? 4 : 5;
      box.style.setProperty('--cols', cols);
      box.style.setProperty('--cell', n <= 4 ? '64px' : n <= 9 ? '60px' : '54px');
      const sig = model.items.map((i) => i.key).join('|');
      if (sig !== this.keysSig) {
        this.keysSig = sig;
        box.innerHTML = model.items.map((it, i) =>
          `<button class="cell" data-key="${esc(it.key)}" style="--i:${i}">` +
          (it.thumb ? `<img src="${esc(it.thumb)}" alt="" loading="lazy" decoding="async">` : `<span class="ph">${ICONS[it.kind] || ICONS.image}</span>`) +
          `<span class="hov"></span><span class="cring"></span><span class="mark"></span><span class="num">${it.index}</span></button>`).join('');
        for (const img of box.querySelectorAll('img')) img.addEventListener('error', () => img.remove(), { once: true });
      }
      const cells = box.children;
      model.items.forEach((it, i) => {
        const c = cells[i];
        const prev = c.dataset.state;
        if (prev !== it.state) {
          c.dataset.state = it.state;
          c.querySelector('.mark').innerHTML = it.state === 'error' ? ICONS.cross : ICONS.check;
          c.querySelector('.hov').innerHTML = it.state === 'error' ? ICONS.retry : it.state === 'saved' || it.state === 'done' ? '' : ICONS.download;
          // Animate real transitions only, not the first paint.
          if (prev && it.state === 'done') { c.classList.remove('flash'); void c.offsetWidth; c.classList.add('flash'); setTimeout(() => c.classList.remove('flash'), 700); }
          if (prev && it.state === 'error') { c.classList.remove('shake'); void c.offsetWidth; c.classList.add('shake'); setTimeout(() => c.classList.remove('shake'), 450); }
        }
        if (it.state === 'busy') {
          const r = ring(it.pct);
          const cr = c.querySelector('.cring');
          if (cr.dataset.sig !== r) { cr.innerHTML = r; cr.dataset.sig = r; }
        }
        c.dataset.current = String(!!it.current);
        if (c.title !== it.title) { c.title = it.title; c.setAttribute('aria-label', it.title); }
      });
      if (this.open) this.place();
    },
    place() {
      if (!gridEl || !this.open || !pill.box) return;
      const { x, y, w, h, corner } = pill.box;
      const gw = gridEl.offsetWidth, gh = gridEl.offsetHeight;
      const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
      let gx = corner === 'top-right' ? x + w - gw : x;
      let gy = y + h + 6;
      if (gy + gh > vh - 8 && y - gh - 6 > 8) gy = y - gh - 6; // flip above when there's no room below
      gx = Math.max(8, Math.min(gx, vw - gw - 8));
      gridEl.style.setProperty('--ox', corner === 'top-right' ? 'right' : 'left');
      gridEl.style.left = Math.round(gx) + 'px';
      gridEl.style.top = Math.round(gy) + 'px';
    },
  };

  // ------------------------------------------------------------- toasts
  const KIND_ICON = { busy: null, success: ICONS.check, warn: ICONS.warn, error: ICONS.alert, info: ICONS.download };

  function toast(opts) {
    mount();
    const el = document.createElement('div');
    el.className = 'toast';
    el.innerHTML = `<div class="t-ico"></div><div class="t-body"><div class="t-title"></div><div class="t-msg"></div><div class="t-actions"></div></div><button class="t-x" title="Dismiss" aria-label="Dismiss">${ICONS.x}</button><div class="t-bar" hidden></div>`;
    const $ = (s) => el.querySelector(s);
    let timer = null;
    let closed = false;
    let state = {};

    const api = {
      el,
      update(o) {
        if (closed) return api;
        state = { ...state, ...o };
        el.dataset.kind = state.kind || 'info';
        $('.t-ico').innerHTML = state.kind === 'busy' ? ring(null) : (KIND_ICON[state.kind] || ICONS.download);
        $('.t-title').textContent = state.title || '';
        $('.t-title').title = state.title || '';
        $('.t-msg').textContent = state.msg || '';
        const bar = $('.t-bar');
        if (state.kind === 'busy') {
          bar.hidden = false;
          const indet = state.pct == null || !isFinite(state.pct);
          bar.classList.toggle('indet', indet);
          if (!indet) bar.style.width = `${Math.max(3, Math.min(100, state.pct * 100))}%`;
        } else bar.hidden = true;
        if ('actions' in o) {
          const box = $('.t-actions');
          box.textContent = '';
          for (const a of state.actions || []) {
            const b = document.createElement('button');
            b.className = 't-act' + (a.primary ? ' primary' : '');
            b.textContent = a.label;
            b.addEventListener('click', (e) => { e.stopPropagation(); a.onClick?.(); if (a.close !== false) api.close(); });
            box.appendChild(b);
          }
        }
        clearTimeout(timer);
        const ttl = state.timeout ?? (state.kind === 'busy' ? 0 : state.actions?.length ? 7000 : 3500);
        if (ttl > 0) timer = setTimeout(() => api.close(), ttl);
        return api;
      },
      close() {
        if (closed) return;
        closed = true;
        clearTimeout(timer);
        el.classList.add('out');
        setTimeout(() => el.remove(), 200);
      },
      get closed() { return closed; },
    };
    $('.t-x').addEventListener('click', () => api.close());
    el.addEventListener('mouseenter', () => clearTimeout(timer));
    el.addEventListener('mouseleave', () => { if (!closed && state.kind !== 'busy') api.update({}); });
    toastsEl.appendChild(el);
    while (toastsEl.children.length > 4) toastsEl.firstElementChild.remove();
    return api.update(opts);
  }

  globalThis.RMD = Object.assign(globalThis.RMD || {}, { ui: { pill, grid, toast, mount, destroy } });
})();
