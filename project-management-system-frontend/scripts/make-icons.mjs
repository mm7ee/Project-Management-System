// Draws the platform's app icons as PNG files in public/: the favicon, the Apple touch icon and the installable app's
// icons (one "maskable", with no rounded corners). The PMS mark is a "P" whose bowl is a progress ring: the solid
// stroke is work done, the faint one what's left, and the red dot is where the project is now, on a navy tile. Browsers
// and phones need PNG here; the tab itself uses the same drawing as SVG (platformIconSvg in src/data/branding.js).
// No image libraries: the shapes are round-capped strokes and circles, filled with 4×4 supersampling, written with zlib.
// Run after changing the mark:  node scripts/make-icons.mjs
import { writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

/** @typedef {[number, number]} Pt */
/** @typedef {[number, number, number]} RGB */
const BG_FROM = /** @type {RGB} */ ([0x16, 0x36, 0xc4]);
const BG_MID = /** @type {RGB} */ ([0x0b, 0x24, 0x99]);
const BG_TO = /** @type {RGB} */ ([0x06, 0x12, 0x5a]);
const WHITE = /** @type {RGB} */ ([0xff, 0xff, 0xff]);
const ICE = /** @type {RGB} */ ([0x9b, 0xe0, 0xff]);
const RED = /** @type {RGB} */ ([0xff, 0x3b, 0x44]);

/** Points along an arc (screen coordinates, y down; degrees). @returns {Pt[]} */
function arc(/** @type {number} */ cx, /** @type {number} */ cy, /** @type {number} */ r, /** @type {number} */ from, /** @type {number} */ to, steps = 32) {
  return Array.from({ length: steps + 1 }, (_, i) => {
    const t = ((from + ((to - from) * i) / steps) * Math.PI) / 180;
    return /** @type {Pt} */ ([cx + r * Math.cos(t), cy + r * Math.sin(t)]);
  });
}
/** The mark in the 64×64 box of platformIconSvg, as layers painted in order. */
const LAYERS = [
  // What's left: the lower half of the bowl, faint ice.
  { line: [...arc(32, 28.5, 12, 0, 90), /** @type {Pt} */ ([27.5, 40.5])], half: 4.5, color: ICE, alpha: 0.45 },
  // Work done: the stem, the top bar and the upper half of the bowl.
  { line: [/** @type {Pt} */ ([18.5, 47.5]), /** @type {Pt} */ ([18.5, 16.5]), /** @type {Pt} */ ([32, 16.5]), ...arc(32, 28.5, 12, -90, 0)], half: 4.5, color: WHITE, alpha: 1 },
  // The "now" dot, with a navy ring that separates it from the strokes.
  { dot: /** @type {Pt} */ ([44, 28.5]), r: 7.6, color: BG_MID, alpha: 1 },
  { dot: /** @type {Pt} */ ([44, 28.5]), r: 5.6, color: RED, alpha: 1 },
];
/** Distance from a point to a segment. */
function segDist(/** @type {Pt} */ q, /** @type {Pt} */ a, /** @type {Pt} */ b) {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const t = Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(q[0] - (a[0] + t * dx), q[1] - (a[1] + t * dy));
}
/** Inside a rounded square of radius r (as a share), or the full square when r is 0. */
function inSquare(/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ r) {
  if (!r) return true;
  const cx = Math.min(Math.max(x, r), 1 - r);
  const cy = Math.min(Math.max(y, r), 1 - r);
  return Math.hypot(x - cx, y - cy) <= r;
}
/** The tile's diagonal gradient at t (0 top left, 1 bottom right). @returns {RGB} */
function tile(/** @type {number} */ t) {
  const [a, b, k] = t < 0.55 ? [BG_FROM, BG_MID, t / 0.55] : [BG_MID, BG_TO, (t - 0.55) / 0.45];
  return /** @type {RGB} */ (a.map((v, i) => v + (b[i] - v) * k));
}
/** RGBA pixels of the icon. scale shrinks the mark about the centre (the maskable icon keeps it in the safe zone). */
function draw(/** @type {number} */ size, /** @type {number} */ corner, /** @type {number} */ scale) {
  const px = Buffer.alloc(size * size * 4);
  const N = 4;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const sum = [0, 0, 0];
      let cov = 0;
      for (let sy = 0; sy < N; sy++) {
        for (let sx = 0; sx < N; sx++) {
          const u = (x + (sx + 0.5) / N) / size;
          const v = (y + (sy + 0.5) / N) / size;
          if (!inSquare(u, v, corner)) continue;
          cov++;
          // The point in the mark's 64×64 box.
          const q = /** @type {Pt} */ ([32 + (u * 64 - 32) / scale, 32 + (v * 64 - 32) / scale]);
          let c = tile((u + v) / 2);
          for (const L of LAYERS) {
            const hit = "dot" in L ? Math.hypot(q[0] - L.dot[0], q[1] - L.dot[1]) <= L.r : L.line.some((a, i) => i > 0 && segDist(q, L.line[i - 1], a) <= L.half);
            if (hit) c = /** @type {RGB} */ (c.map((v0, i) => v0 + (L.color[i] - v0) * L.alpha));
          }
          for (let i = 0; i < 3; i++) sum[i] += c[i];
        }
      }
      const i = (y * size + x) * 4;
      for (let c = 0; c < 3; c++) px[i + c] = cov ? Math.round(sum[c] / cov) : 0;
      px[i + 3] = Math.round((255 * cov) / (N * N));
    }
  }
  return px;
}
/** A PNG file from RGBA pixels. */
function png(/** @type {number} */ size, /** @type {Buffer} */ rgba) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (/** @type {Buffer} */ b) => {
    let c = 0xffffffff;
    for (const v of b) c = crcTable[(c ^ v) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (/** @type {string} */ type, /** @type {Buffer} */ data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

const out = new URL("../public/", import.meta.url);
/** [file, size, rounded corner, mark scale]: the maskable icon fills its square and keeps the mark inside the safe zone. */
const ICONS = /** @type {const} */ ([
  ["favicon.png", 64, 0.234, 1],
  ["apple-touch-icon.png", 180, 0, 0.92],
  ["icon-192.png", 192, 0.234, 1],
  ["icon-512.png", 512, 0.234, 1],
  ["icon-maskable-512.png", 512, 0, 0.78],
]);
for (const [file, size, corner, scale] of ICONS) {
  writeFileSync(new URL(file, out), png(size, draw(size, corner, scale)));
  console.log(`public/${file} (${size}×${size})`);
}
