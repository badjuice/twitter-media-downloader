/* Runs in the page itself (MAIN world), before Twitter's own code. Twitter's web app loads every
   post it shows from its API; this reads those answers as they arrive (nothing extra is requested)
   and passes a short summary of each post with media to the extension's content script: who posted
   it, its text and date, and every photo, video and GIF with its best-quality file.
   The extension's content script can't see the page's network answers, hence this small bridge. */
(function () {
  'use strict';
  if (window.__tmdHook) return;
  window.__tmdHook = true;

  const API = /\/i\/api\/(?:graphql|1\.1|2)\//;
  const sent = new Map(); // post id -> summary (kept so a late-starting content script can ask again)
  const MAX = 4000;

  function userOf(t) {
    const u = t.core?.user_results?.result;
    return {
      user: u?.core?.screen_name || u?.legacy?.screen_name || '',
      name: u?.core?.name || u?.legacy?.name || '',
    };
  }

  function mediaOf(list) {
    const out = [];
    for (const m of list || []) {
      if (m.ext_media_availability?.status === 'Unavailable') continue;
      out.push({
        id: m.id_str, type: m.type, url: m.media_url_https,
        w: m.original_info?.width || 0, h: m.original_info?.height || 0,
        variants: (m.video_info?.variants || []).filter((v) => /mp4/.test(v.content_type || '')).map((v) => ({ url: v.url, bitrate: v.bitrate || 0 })),
        hlsOnly: !!m.video_info && !(m.video_info.variants || []).some((v) => /mp4/.test(v.content_type || '')),
      });
    }
    return out;
  }

  function summary(t) {
    const L = t.legacy;
    const text = t.note_tweet?.note_tweet_results?.result?.text || L.full_text || '';
    const q = t.quoted_status_result?.result;
    const qt = q?.tweet || q;
    return {
      id: t.rest_id, ...userOf(t),
      text: text.replace(/\s*https:\/\/t\.co\/\w+\s*$/, ''),
      created: Date.parse(L.created_at) / 1000 || 0,
      media: mediaOf(L.extended_entities?.media || L.entities?.media),
      quoted: qt?.rest_id || null,
      sensitive: !!L.possibly_sensitive,
    };
  }

  // Walk an API answer and collect every post in it (timelines, threads, quotes, retweets).
  function collect(node, out, depth = 0) {
    if (!node || typeof node !== 'object' || depth > 60) return;
    if (Array.isArray(node)) { for (const x of node) collect(x, out, depth + 1); return; }
    if (node.rest_id && node.legacy && typeof node.legacy === 'object' && ('full_text' in node.legacy || node.legacy.extended_entities)) {
      try { out.push(summary(node)); } catch { /* an unusual shape: skip it */ }
    }
    for (const k in node) {
      const v = node[k];
      if (v && typeof v === 'object') collect(v, out, depth + 1);
    }
  }

  function publish(list) {
    if (!list.length) return;
    for (const t of list) {
      const prev = sent.get(t.id);
      // keep the richer copy (some answers carry a post without its media)
      if (prev && prev.media.length && !t.media.length) continue;
      sent.set(t.id, t);
    }
    while (sent.size > MAX) sent.delete(sent.keys().next().value);
    document.dispatchEvent(new CustomEvent('tmd-posts', { detail: JSON.stringify(list) }));
  }

  function handle(url, data) {
    try {
      if (!API.test(url)) return;
      const out = [];
      collect(typeof data === 'string' ? JSON.parse(data) : data, out);
      publish(out);
    } catch { /* not JSON, or not a post: ignore */ }
  }

  // XMLHttpRequest (what Twitter's app uses for its API)
  const XO = XMLHttpRequest.prototype.open;
  const XS = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__tmdUrl = String(url);
    return XO.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function () {
    if (this.__tmdUrl && API.test(this.__tmdUrl)) {
      this.addEventListener('load', () => {
        try {
          const rt = this.responseType;
          if (rt === '' || rt === 'text') handle(this.__tmdUrl, this.responseText);
          else if (rt === 'json') handle(this.__tmdUrl, this.response);
        } catch { /* ignore */ }
      });
    }
    return XS.apply(this, arguments);
  };

  // fetch (in case some requests use it)
  const F = window.fetch;
  window.fetch = function (input) {
    const p = F.apply(this, arguments);
    try {
      const url = typeof input === 'string' ? input : input?.url || '';
      if (API.test(url)) p.then((r) => r.clone().text().then((t) => handle(url, t))).catch(() => {});
    } catch { /* ignore */ }
    return p;
  };

  // The content script asks for everything seen so far when it starts (it may start after us).
  document.addEventListener('tmd-hello', () => {
    if (sent.size) document.dispatchEvent(new CustomEvent('tmd-posts', { detail: JSON.stringify([...sent.values()]) }));
  });
})();
