"use strict";
// Writes extension/icons/icon.svg and icon-{16,32,48,96,128}.png from icon-shapes.js.
// Dependency-free: a tiny supersampling rasterizer and PNG encoder (node:zlib).
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const shapes = require("./icon-shapes");

const OUT = path.join(__dirname, "..", "extension", "icons");
const SIZES = [16, 32, 48, 96, 128];

function svg() {
  const body = shapes
    .map((s) => {
      if (s.type === "rect") return `  <rect x="${s.x}" y="${s.y}" width="${s.w}" height="${s.h}" rx="${s.r}" fill="${s.fill}"/>`;
      if (s.type === "circle") return `  <circle cx="${s.cx}" cy="${s.cy}" r="${s.r}" fill="${s.fill}"/>`;
      const pts = s.points.map((p) => p.join(",")).join(" ");
      return `  <polyline points="${pts}" fill="none" stroke="${s.stroke}" stroke-width="${s.width}" stroke-linecap="round" stroke-linejoin="round"/>`;
    })
    .join("\n");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128">\n${body}\n</svg>\n`;
}

function hex(color) {
  const n = parseInt(color.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function segDist(px, py, [ax, ay], [bx, by]) {
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function inside(s, x, y) {
  if (s.type === "circle") return Math.hypot(x - s.cx, y - s.cy) <= s.r;
  if (s.type === "polyline") {
    for (let i = 1; i < s.points.length; i++) if (segDist(x, y, s.points[i - 1], s.points[i]) <= s.width / 2) return true;
    return false;
  }
  if (x < s.x || y < s.y || x > s.x + s.w || y > s.y + s.h) return false;
  const r = s.r;
  const cx = Math.min(Math.max(x, s.x + r), s.x + s.w - r);
  const cy = Math.min(Math.max(y, s.y + r), s.y + s.h - r);
  return Math.hypot(x - cx, y - cy) <= r;
}

function render(size) {
  const ss = size <= 48 ? 8 : 4;
  const scale = 128 / size;
  const colors = shapes.map((s) => hex(s.fill || s.stroke));
  const px = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const ux = (x + (sx + 0.5) / ss) * scale;
          const uy = (y + (sy + 0.5) / ss) * scale;
          for (let i = shapes.length - 1; i >= 0; i--) {
            if (inside(shapes[i], ux, uy)) {
              r += colors[i][0]; g += colors[i][1]; b += colors[i][2]; a++;
              break;
            }
          }
        }
      }
      const o = (y * size + x) * 4;
      if (a) {
        px[o] = Math.round(r / a); px[o + 1] = Math.round(g / a); px[o + 2] = Math.round(b / a);
        px[o + 3] = Math.round((255 * a) / (ss * ss));
      }
    }
  }
  return png(size, size, px);
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function png(w, h, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, "icon.svg"), svg());
for (const size of SIZES) fs.writeFileSync(path.join(OUT, `icon-${size}.png`), render(size));
console.log("wrote icon.svg and", SIZES.map((s) => `icon-${s}.png`).join(", "));
