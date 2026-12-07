/* Turns a post id into {meta, items[]}.
   Posts the page loaded itself come from hook.js (Twitter's own API answers, so this works for
   anything you can see, logged in or not). A post not seen there is looked up through Twitter's
   public embed service, via the service worker. */
(function () {
  'use strict';
  const posts = new Map(); // post id -> summary from the page (see hook.js) or the embed service
  const cache = new Map(); // post id -> Promise<{meta, items}>
  const waiters = new Map(); // post id -> [resolve] waiting for the page's data
  const listeners = new Set();

  document.addEventListener('tmd-posts', (e) => {
    let list;
    try { list = JSON.parse(e.detail); } catch { return; }
    const fresh = [];
    for (const t of list) {
      const prev = posts.get(t.id);
      if (prev && prev.media.length && !t.media.length) continue;
      if (prev && prev.media.length === t.media.length && prev.quoted === t.quoted) continue;
      posts.set(t.id, t);
      cache.delete(t.id); // rebuild with the newer data
      fresh.push(t.id);
      for (const w of waiters.get(t.id) || []) w();
      waiters.delete(t.id);
    }
    if (fresh.length) for (const fn of listeners) fn(fresh);
  });
  // Ask the page bridge for everything it saw before this script started.
  document.dispatchEvent(new CustomEvent('tmd-hello'));

  // Embed service answer -> the same summary shape hook.js makes.
  function fromEmbed(d) {
    if (!d?.id_str) return null;
    const media = (d.mediaDetails || []).map((m) => {
      const vs = m.video_info?.variants || [];
      return {
        id: m.id_str || (/\/(\d+)\//.exec(m.media_url_https || '')?.[1]) || '', type: m.type, url: m.media_url_https,
        w: m.original_info?.width || 0, h: m.original_info?.height || 0,
        variants: vs.filter((v) => /mp4/.test(v.content_type || '')).map((v) => ({ url: v.url, bitrate: v.bitrate || 0 })),
        hlsOnly: !!m.video_info && !vs.some((v) => /mp4/.test(v.content_type || '')),
      };
    });
    const q = d.quoted_tweet && fromEmbed(d.quoted_tweet);
    if (q) posts.set(q.id, q);
    return {
      id: d.id_str, user: d.user?.screen_name || '', name: d.user?.name || '',
      text: String(d.text || '').replace(/\s*https:\/\/t\.co\/\w+\s*$/, ''),
      created: Date.parse(d.created_at) / 1000 || 0, media, quoted: q?.id || null,
    };
  }

  const fileName = (url) => /\/([^/?#]+?)(?:\.[a-z0-9]+)?(?:[?#]|$)/i.exec(url || '')?.[1] || '';

  function itemsOf(t) {
    const items = [];
    for (const m of t.media) {
      if (m.type === 'photo') {
        // https://pbs.twimg.com/media/<name>.<ext>: ask for the original size (falling back to smaller).
        const mm = /^(https:\/\/pbs\.twimg\.com\/media\/[^.?]+)\.(\w+)/.exec(m.url || '');
        if (!mm) continue;
        const [, base, raw] = mm;
        const ext = raw.toLowerCase().replace('jpeg', 'jpg');
        const urls = ['orig', '4096x4096', 'large'].map((n) => ({ url: `${base}?format=${ext}&name=${n}`, ext }));
        const name = fileName(base);
        items.push({ key: 'img:' + name, mediaId: name, kind: 'image', source: 'direct', url: urls[0].url, ext, urls,
          thumb: `${base}?format=${ext}&name=thumb`, w: m.w, h: m.h });
      } else if (m.type === 'video' || m.type === 'animated_gif') {
        const vs = [...m.variants].sort((a, b) => b.bitrate - a.bitrate);
        if (!vs.length) continue; // only a streaming copy: nothing to save as one file
        const urls = vs.map((v) => ({ url: v.url, ext: 'mp4' }));
        const gif = m.type === 'animated_gif';
        // GIFs are named by their file (tweet_video/<name>.mp4), videos by their numeric id; both
        // appear in the player's poster image address, which is how the page's player is matched.
        const id = gif ? fileName(vs[0].url) : m.id || fileName(vs[0].url);
        items.push({ key: (gif ? 'gif:' : 'vid:') + id, mediaId: id, kind: gif ? 'gif' : 'video', source: 'direct', url: urls[0].url, ext: 'mp4', urls,
          thumb: m.url ? m.url + (m.url.includes('?') ? '' : '?name=small') : null, w: m.w, h: m.h });
      }
    }
    items.forEach((it, i) => (it.index = i + 1));
    return items;
  }

  function build(id) {
    const t = posts.get(id);
    if (!t) return null;
    let src = t, items = itemsOf(t);
    // A quote with no media of its own: offer the quoted post's media (named after that post).
    if (!items.length && t.quoted && posts.get(t.quoted)) { src = posts.get(t.quoted); items = itemsOf(src); }
    const meta = {
      id: src.id, title: src.text, author: src.user, name: src.name, created: src.created,
      permalink: src.user ? `/${src.user}/status/${src.id}` : `/i/status/${src.id}`, count: items.length,
      thumb: items[0]?.thumb || null,
    };
    return { meta, items };
  }

  // Embed-service lookups, 3 at a time.
  let running = 0;
  const queue = [];
  async function viaEmbed(id) {
    if (running >= 3) await new Promise((r) => queue.push(r));
    running++;
    try {
      const r = await chrome.runtime.sendMessage({ type: 'tweet', id });
      if (!r) throw new Error('The extension did not answer');
      if (r.error) throw new Error(r.error);
      const t = fromEmbed(r.data);
      if (!t) throw new Error("Couldn't read this post");
      if (!posts.has(id) || !posts.get(id).media.length) posts.set(id, t);
    } finally {
      running--;
      queue.shift()?.();
    }
  }

  const waitForPage = (id, ms) => new Promise((resolve) => {
    if (posts.has(id)) return resolve();
    const list = waiters.get(id) || [];
    list.push(resolve);
    waiters.set(id, list);
    setTimeout(resolve, ms);
  });

  function resolvePost(id) {
    if (!cache.has(id)) {
      const p = (async () => {
        if (!posts.has(id)) await waitForPage(id, 1200); // usually it's a moment behind the page
        if (!posts.has(id)) await viaEmbed(id);
        return build(id);
      })();
      p.catch(() => cache.delete(id));
      cache.set(id, p);
    }
    return cache.get(id);
  }

  function resolveMany(ids) {
    return Promise.allSettled(ids.map((id) => resolvePost(id)));
  }

  function peekPost(id) {
    return posts.has(id) ? build(id) : null;
  }

  // Called with the ids of posts whose data just arrived from the page.
  const onPosts = (fn) => listeners.add(fn);

  // The id of the post a post quotes (if its data is in).
  const quotedOf = (id) => posts.get(id)?.quoted || null;

  globalThis.RMD = Object.assign(globalThis.RMD || {}, { resolvePost, resolveMany, peekPost, onPosts, quotedOf });
})();
