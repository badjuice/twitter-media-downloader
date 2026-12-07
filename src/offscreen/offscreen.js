/* Offscreen document: fetches a file and turns it into a blob URL for the downloads API (service workers can't make blob URLs). */
'use strict';

const lastSent = new Map(); // reqId -> {t, stage}
const aborts = new Map(); // reqId -> AbortController (canceled from the popup)
function progress(reqId, pct, stage) {
  const now = performance.now();
  const prev = lastSent.get(reqId);
  if (prev && prev.stage === stage && now - prev.t < 150 && pct < 1) return; // throttle
  lastSent.set(reqId, { t: now, stage });
  chrome.runtime.sendMessage({ type: 'offscreenProgress', reqId, pct, stage }).catch(() => {});
}

// Reads a whole response body. If the connection drops or stalls part-way (common with big files
// on a shaky connection), the download continues from the byte where it stopped (an HTTP Range
// request) instead of failing, up to MAX_RESUMES times. A server that ignores Range starts over.
const STALL_MS = 30000;
const MAX_RESUMES = 8;
const mbOf = (n) => (n / 1048576).toFixed(1);
async function readBody(url, first, { signal, onProgress, onResume } = {}) {
  const total = Number(first.headers.get('content-length')) || 0;
  const chunks = [];
  let got = 0;
  let r = first;
  for (let resumes = 0; ;) {
    try {
      if (!r) {
        r = await fetch(url, { credentials: 'omit', signal, headers: got ? { Range: `bytes=${got}-` } : {} });
        const start = Number(/bytes (\d+)-/.exec(r.headers.get('content-range') || '')?.[1]);
        if (r.status === 206 && start === got) { /* carries on where it stopped */ }
        else if (r.ok && r.status !== 206) { chunks.length = 0; got = 0; } // Range ignored: from the start
        else throw Object.assign(new Error(`HTTP ${r.status} while resuming the download`), { fatal: true });
      }
      if (!r.body) {
        const b = new Uint8Array(await r.arrayBuffer());
        chunks.push(b);
        got += b.length;
      } else {
        const reader = r.body.getReader();
        for (;;) {
          let timer;
          const stalled = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('stalled')), STALL_MS); });
          let res;
          try { res = await Promise.race([reader.read(), stalled]); } catch (e) { reader.cancel().catch(() => {}); throw e; } finally { clearTimeout(timer); }
          if (res.done) break;
          chunks.push(res.value);
          got += res.value.length;
          onProgress?.(got, total);
        }
      }
      if (total && got < total) throw new Error('the connection closed early');
      return { chunks, got, total };
    } catch (e) {
      if (signal?.aborted || e?.name === 'AbortError' || e?.fatal) throw e;
      if (++resumes > MAX_RESUMES) {
        throw new Error(`The connection kept dropping (got ${mbOf(got)}${total ? ` of ${mbOf(total)}` : ''} MB after ${MAX_RESUMES} tries to resume). Retry later.`);
      }
      onResume?.(resumes, got, total);
      await new Promise((res, rej) => {
        const t = setTimeout(res, Math.min(1000 * resumes, 5000));
        signal?.addEventListener('abort', () => { clearTimeout(t); rej(Object.assign(new Error('Canceled'), { name: 'AbortError' })); }, { once: true });
      });
      r = null;
    }
  }
}

async function fetchBytes(url, onProgress, onResume, signal) {
  const r = await fetch(url, { credentials: 'omit', signal });
  if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status} for ${url.split('?')[0]}`), { status: r.status });
  onProgress?.(0, Number(r.headers.get('content-length')) || 0);
  const { chunks, got } = await readBody(url, r, { signal, onProgress, onResume: (k, n, total) => onResume?.(k, n, total) });
  const out = new Uint8Array(got);
  let p = 0;
  for (const c of chunks) { out.set(c, p); p += c.length; }
  return out;
}

async function handleFetchBlob(reqId, url, signal) {
  const bytes = await fetchBytes(url, (n, t) => progress(reqId, t ? n / t : 0, 'Downloading'), null, signal);
  return { ok: true, url: URL.createObjectURL(new Blob([bytes])) };
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.target !== 'offscreen') return;
  if (msg.type === 'revoke') { URL.revokeObjectURL(msg.url); return; }
  if (msg.type === 'abort') { aborts.get(msg.reqId)?.abort(); return; }
  const ctrl = new AbortController();
  aborts.set(msg.reqId, ctrl);
  const work = msg.type === 'fetchBlob' ? handleFetchBlob(msg.reqId, msg.url, ctrl.signal)
    : Promise.resolve({ ok: false, error: 'Unknown request' });
  work.then(sendResponse, (e) => sendResponse({ ok: false, error: ctrl.signal.aborted ? 'Canceled' : String(e?.message || e) }))
    .finally(() => { aborts.delete(msg.reqId); lastSent.delete(msg.reqId); });
  return true;
});
