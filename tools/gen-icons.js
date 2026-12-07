// Renders the extension icons (rounded sky-blue square + white download arrow) to PNG. Usage: node tools/gen-icons.js
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, rgba) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) { raw[y * (size * 4 + 1)] = 0; rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4); }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

// signed distance helpers in a 0..1 unit square
const sdRoundRect = (x, y, cx, cy, hw, hh, r) => {
  const qx = Math.abs(x - cx) - hw + r, qy = Math.abs(y - cy) - hh + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
};
const sdSeg = (x, y, ax, ay, bx, by) => {
  const px = x - ax, py = y - ay, dx = bx - ax, dy = by - ay;
  const h = Math.max(0, Math.min(1, (px * dx + py * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - dx * h, py - dy * h);
};

function render(size) {
  const ss = 4, out = Buffer.alloc(size * size * 4);
  const w = size < 24 ? 0.105 : 0.085; // stroke half-width, thicker at tiny sizes
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let sy = 0; sy < ss; sy++) for (let sx = 0; sx < ss; sx++) {
      const u = (x + (sx + 0.5) / ss) / size, v = (y + (sy + 0.5) / ss) / size;
      if (sdRoundRect(u, v, 0.5, 0.5, 0.47, 0.47, 0.22) > 0) continue;
      const t = (u + v) / 2; // gradient #0c7fd1 -> #5cc2ff (sky blue)
      let cr = 12 + (92 - 12) * t, cg = 127 + (194 - 127) * t, cb = 209 + (255 - 209) * t;
      const glyph = Math.min(
        sdSeg(u, v, 0.5, 0.22, 0.5, 0.6),
        sdSeg(u, v, 0.31, 0.43, 0.5, 0.62),
        sdSeg(u, v, 0.69, 0.43, 0.5, 0.62),
        sdSeg(u, v, 0.26, 0.78, 0.74, 0.78),
      ) - w / 2;
      if (glyph < 0) { cr = 255; cg = 255; cb = 255; }
      r += cr; g += cg; b += cb; a += 255;
    }
    const n = ss * ss, i = (y * size + x) * 4;
    const cov = a / 255;
    out[i] = cov ? r / cov : 0; out[i + 1] = cov ? g / cov : 0; out[i + 2] = cov ? b / cov : 0; out[i + 3] = a / n;
  }
  return png(size, out);
}

const dir = path.join(__dirname, '..', 'icons');
fs.mkdirSync(dir, { recursive: true });
for (const s of [16, 32, 48, 128]) fs.writeFileSync(path.join(dir, `icon${s}.png`), render(s));
console.log('icons written to', dir);
