#!/usr/bin/env node
/**
 * Régénère la texture équirectangulaire du globe holographique
 * pour chaque album publié dans data/albums.json.
 *
 *   node scripts/build-globe-textures.mjs
 *   node scripts/build-globe-textures.mjs --album "Cold Justice"
 *
 * Écrit Songs/<Album>/globe.webp (2048×1024).
 * Utilise Songs/<Album>/cover-untitled.jpg s'il existe, sinon cover.jpg
 * en masquant le titre déjà imprimé pour ne pas le doubler.
 *
 * Dépendance locale : Playwright (Chromium). Le site lui-même reste statique.
 */

import { createServer } from "node:http";
import { readFile, writeFile, access } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);

function argValue(flag) {
  const index = process.argv.indexOf(flag);
  if (index >= 0 && process.argv[index + 1] && !process.argv[index + 1].startsWith("--")) {
    return process.argv[index + 1];
  }
  return "";
}

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

function loadPlaywright() {
  const candidates = [
    "playwright",
    join(ROOT, "node_modules", "playwright"),
  ];
  if (process.env.PLAYWRIGHT_MODULE) candidates.push(process.env.PLAYWRIGHT_MODULE);
  for (const candidate of candidates) {
    try {
      return require(candidate);
    } catch {
      // Try the next known install.
    }
  }
  throw new Error("Playwright est requis pour régénérer les textures du globe.");
}

function albumDir(album) {
  const cover = decodeURIComponent(String(album.cover || "").replace(/^\//, ""));
  const parts = cover.split("/");
  if (parts[0] !== "Songs" || parts.length < 3) {
    throw new Error("Chemin de pochette inattendu : " + album.cover);
  }
  return join(ROOT, "Songs", parts[1]);
}

function mimeFor(filePath) {
  const ext = extname(filePath).toLowerCase();
  if (ext === ".png") return "image/png";
  if (ext === ".webp") return "image/webp";
  if (ext === ".ttf") return "font/ttf";
  if (ext === ".js") return "text/javascript";
  if (ext === ".html") return "text/html";
  return "image/jpeg";
}

function startServer() {
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", "http://127.0.0.1");
      const rel = decodeURIComponent(url.pathname).replace(/^\/+/, "");
      const filePath = join(ROOT, rel);
      if (!filePath.startsWith(ROOT)) {
        res.writeHead(403);
        res.end();
        return;
      }
      const body = await readFile(filePath);
      res.writeHead(200, { "content-type": mimeFor(filePath), "cache-control": "no-store" });
      res.end(body);
    } catch {
      res.writeHead(404);
      res.end();
    }
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      resolve({ server, port: address.port });
    });
  });
}

function pageHtml(origin) {
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8" />
<style>
  @font-face {
    font-family: "Outfit";
    src: url("${origin}/assets/fonts/Outfit-Light.ttf") format("truetype");
    font-weight: 300;
    font-style: normal;
  }
  html, body { margin: 0; background: #000; }
  canvas { display: block; }
</style>
</head>
<body>
<canvas id="c" width="2048" height="1024"></canvas>
<script>
const W = 2048, H = 1024;
const EQ = H / 2;
const BAND_Y = EQ + 12;

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("image " + src));
    img.src = src;
  });
}

function luma(r, g, b) {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

function edgeColour(img) {
  const c = document.createElement("canvas");
  c.width = img.width;
  c.height = img.height;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(img, 0, 0);
  const { data, width, height } = ctx.getImageData(0, 0, c.width, c.height);
  const buckets = new Map();
  const add = (x, y) => {
    const i = (y * width + x) * 4;
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const key = (r >> 4) + "," + (g >> 4) + "," + (b >> 4);
    const slot = buckets.get(key) || { n: 0, r: 0, g: 0, b: 0 };
    slot.n += 1; slot.r += r; slot.g += g; slot.b += b;
    buckets.set(key, slot);
  };
  for (let x = 0; x < width; x += 2) {
    add(x, 0); add(x, 1); add(x, height - 1); add(x, height - 2);
  }
  for (let y = 0; y < height; y += 2) {
    add(0, y); add(1, y); add(width - 1, y); add(width - 2, y);
  }
  let best = null;
  for (const slot of buckets.values()) {
    if (!best || slot.n > best.n) best = slot;
  }
  return {
    r: Math.round(best.r / best.n),
    g: Math.round(best.g / best.n),
    b: Math.round(best.b / best.n),
  };
}

function liftAccent(colour) {
  const r = colour.r / 255, g = colour.g / 255, b = colour.b / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0;
  const l = (max + min) / 2;
  const d = max - min;
  const s = d < 1e-6 ? 0 : d / (1 - Math.abs(2 * l - 1));
  if (d >= 1e-6) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  const sat = Math.max(s, 0.55);
  const light = Math.min(0.72, Math.max(0.58, l));
  const c = (1 - Math.abs(2 * light - 1)) * sat;
  const x = c * (1 - Math.abs((h / 60) % 2 - 1));
  const m = light - c / 2;
  let rr = 0, gg = 0, bb = 0;
  if (h < 60) { rr = c; gg = x; }
  else if (h < 120) { rr = x; gg = c; }
  else if (h < 180) { gg = c; bb = x; }
  else if (h < 240) { gg = x; bb = c; }
  else if (h < 300) { rr = x; bb = c; }
  else { rr = c; bb = x; }
  return {
    r: Math.round((rr + m) * 255),
    g: Math.round((gg + m) * 255),
    b: Math.round((bb + m) * 255),
  };
}

function accentColour(img, forced) {
  if (forced) return liftAccent(forced);
  const c = document.createElement("canvas");
  const size = 64;
  c.width = size; c.height = size;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, size, size);
  const data = ctx.getImageData(0, 0, size, size).data;
  let r = 0, g = 0, b = 0, w = 0;
  for (let i = 0; i < data.length; i += 4) {
    const rr = data[i], gg = data[i + 1], bb = data[i + 2];
    const max = Math.max(rr, gg, bb), min = Math.min(rr, gg, bb);
    const sat = max === 0 ? 0 : (max - min) / max;
    const lum = luma(rr, gg, bb) / 255;
    if (sat < 0.28 || lum < 0.18 || lum > 0.92) continue;
    const weight = sat * (0.35 + lum);
    r += rr * weight; g += gg * weight; b += bb * weight; w += weight;
  }
  if (w < 1) return { r: 120, g: 230, b: 255 };
  return liftAccent({ r: Math.round(r / w), g: Math.round(g / w), b: Math.round(b / w) });
}

function parseAccent(value) {
  const match = String(value || "").trim().match(/^#([0-9a-f]{6})$/i);
  if (!match) return null;
  const n = parseInt(match[1], 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

function rgba(c, a) {
  return "rgba(" + c.r + "," + c.g + "," + c.b + "," + a + ")";
}

function drawWrapped(ctx, fn) {
  for (const dx of [-W, 0, W]) {
    ctx.save();
    ctx.translate(dx, 0);
    fn();
    ctx.restore();
  }
}

function radialBlob(ctx, cx, cy, rx, ry, stops) {
  drawWrapped(ctx, () => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1, ry / rx);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
    for (const [stop, col] of stops) g.addColorStop(stop, col);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  });
}

function suppressPrintedTitle(img) {
  const c = document.createElement("canvas");
  c.width = img.width;
  c.height = img.height;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(img, 0, 0);
  const image = ctx.getImageData(0, 0, c.width, c.height);
  const { data, width, height } = image;
  const src = new Uint8ClampedArray(data);

  const art = new Uint8Array(width * height);
  const stack = [];
  const pushArt = (x, y) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const idx = y * width + x;
    if (art[idx]) return;
    const i = idx * 4;
    if (luma(src[i], src[i + 1], src[i + 2]) < 36) return;
    art[idx] = 1;
    stack.push(idx);
  };
  for (let y = Math.floor(height * 0.28); y < Math.floor(height * 0.72); y++) {
    pushArt(Math.floor(width * 0.42), y);
    pushArt(Math.floor(width * 0.50), y);
  }
  while (stack.length) {
    const idx = stack.pop();
    const x = idx % width;
    const y = (idx - x) / width;
    pushArt(x + 1, y); pushArt(x - 1, y); pushArt(x, y + 1); pushArt(x, y - 1);
  }

  const inkAt = (x, y, lumMin, satMax) => {
    const i = (y * width + x) * 4;
    const lum = luma(src[i], src[i + 1], src[i + 2]);
    const sat = Math.max(src[i], src[i + 1], src[i + 2]) - Math.min(src[i], src[i + 1], src[i + 2]);
    return lum >= lumMin && sat <= satMax;
  };

  const components = (mask) => {
    const seen = new Uint8Array(width * height);
    const found = [];
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const startIdx = y * width + x;
        if (!mask[startIdx] || seen[startIdx]) continue;
        const cells = [];
        const queue = [startIdx];
        seen[startIdx] = 1;
        let minX = x, maxX = x, minY = y, maxY = y, lumSum = 0;
        while (queue.length) {
          const idx = queue.pop();
          cells.push(idx);
          const cx = idx % width;
          const cy = (idx - cx) / width;
          const i = idx * 4;
          lumSum += luma(src[i], src[i + 1], src[i + 2]);
          if (cx < minX) minX = cx;
          if (cx > maxX) maxX = cx;
          if (cy < minY) minY = cy;
          if (cy > maxY) maxY = cy;
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const nx = cx + dx, ny = cy + dy;
            if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
            const nidx = ny * width + nx;
            if (seen[nidx] || !mask[nidx]) continue;
            seen[nidx] = 1;
            queue.push(nidx);
          }
        }
        found.push({
          cells,
          minX, maxX, minY, maxY,
          w: maxX - minX + 1,
          h: maxY - minY + 1,
          lum: lumSum / cells.length,
        });
      }
    }
    return found;
  };

  const title = new Uint8Array(width * height);

  // Upper printed titles sit off the subject, usually on a dark field.
  const upper = new Uint8Array(width * height);
  for (let y = 0; y < Math.floor(height * 0.48); y++) {
    for (let x = Math.floor(width * 0.34); x < width; x++) {
      const idx = y * width + x;
      if (art[idx]) continue;
      if (inkAt(x, y, 48, 82)) upper[idx] = 1;
    }
  }
  const upperParts = components(upper).filter((part) => {
    const letter = part.h >= height * 0.016 && part.h <= height * 0.16 && part.w <= width * 0.22;
    const word = part.w <= width * 0.62 && part.h <= height * 0.12 && part.w >= width * 0.12;
    return (letter || word) && part.cells.length >= 12;
  });
  if (upperParts.length >= 3) {
    for (const part of upperParts) {
      for (const idx of part.cells) title[idx] = 1;
    }
  }

  // Bottom titles are bright letter strokes. Large subject shapes stay intact.
  const lower = new Uint8Array(width * height);
  for (let y = Math.floor(height * 0.70); y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (inkAt(x, y, 112, 86)) lower[y * width + x] = 1;
    }
  }
  for (const part of components(lower)) {
    const letter = part.h >= height * 0.012 && part.h <= height * 0.20 && part.w <= width * 0.24;
    const word = part.w >= width * 0.22 && part.h <= height * 0.16;
    if (!letter && !word) continue;
    if (part.lum < 120) continue;
    for (const idx of part.cells) title[idx] = 1;
  }

  const grown = new Uint8Array(title);
  const radius = Math.max(4, Math.round(width * 0.008));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!title[y * width + x]) continue;
      for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          const xx = x + dx, yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= width || yy >= height) continue;
          if (art[yy * width + xx] && yy < height * 0.70) continue;
          grown[yy * width + xx] = 1;
        }
      }
    }
  }

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!grown[y * width + x]) continue;
      let r = 0, g = 0, b = 0, w = 0;
      const preferUp = y > height * 0.68;
      for (let rad = 3; rad <= 48 && w < 8; rad += 2) {
        for (let dy = -rad; dy <= rad; dy++) {
          for (let dx = -rad; dx <= rad; dx++) {
            if (Math.abs(dx) !== rad && Math.abs(dy) !== rad) continue;
            if (preferUp && dy > 1) continue;
            const xx = x + dx, yy = y + dy;
            if (xx < 0 || yy < 0 || xx >= width || yy >= height) continue;
            if (grown[yy * width + xx]) continue;
            const k = (yy * width + xx) * 4;
            const dist = Math.hypot(dx, dy) || 1;
            const weight = 1 / dist;
            r += src[k] * weight; g += src[k + 1] * weight; b += src[k + 2] * weight; w += weight;
          }
        }
      }
      if (w < 0.001) continue;
      const i = (y * width + x) * 4;
      data[i] = Math.round(r / w);
      data[i + 1] = Math.round(g / w);
      data[i + 2] = Math.round(b / w);
    }
  }

  // Letter edges can stay brighter than the cover. Fill those leftovers
  // from the already cleaned pixels around them.
  const residual = new Uint8Array(width * height);
  for (let y = 2; y < height - 2; y++) {
    for (let x = 2; x < width - 2; x++) {
      const idx = y * width + x;
      if (!grown[idx]) continue;
      if (art[idx] && y < height * 0.70) continue;
      const i = idx * 4;
      const lum = luma(data[i], data[i + 1], data[i + 2]);
      let around = 0, n = 0;
      for (let dy = -6; dy <= 6; dy += 3) {
        for (let dx = -6; dx <= 6; dx += 3) {
          const xx = x + dx, yy = y + dy;
          if (grown[yy * width + xx]) continue;
          const k = (yy * width + xx) * 4;
          around += luma(data[k], data[k + 1], data[k + 2]);
          n += 1;
        }
      }
      if (n && lum > around / n + 14) residual[idx] = 1;
    }
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!residual[y * width + x]) continue;
      let r = 0, g = 0, b = 0, n = 0;
      for (let rad = 4; rad <= 22 && n < 10; rad += 3) {
        for (let dy = -rad; dy <= rad; dy += 2) {
          for (let dx = -rad; dx <= rad; dx += 2) {
            const xx = x + dx, yy = y + dy;
            if (xx < 0 || yy < 0 || xx >= width || yy >= height) continue;
            if (residual[yy * width + xx] || grown[yy * width + xx]) continue;
            const k = (yy * width + xx) * 4;
            r += data[k]; g += data[k + 1]; b += data[k + 2]; n += 1;
          }
        }
      }
      if (!n) continue;
      const i = (y * width + x) * 4;
      data[i] = Math.round(r / n);
      data[i + 1] = Math.round(g / n);
      data[i + 2] = Math.round(b / n);
    }
  }

  ctx.putImageData(image, 0, 0);
  return c;
}

function liftCoverForGlobe(canvas) {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const data = image.data;
  const samples = [];
  for (let i = 0; i < data.length; i += 16) {
    const lum = luma(data[i], data[i + 1], data[i + 2]);
    if (lum > 18) samples.push(lum);
  }
  samples.sort((a, b) => a - b);
  const mid = samples.length ? samples[Math.floor(samples.length * 0.55)] / 255 : 0.4;
  // Dark album art vanishes on the semi-transparent globe. Lift shadows
  // and midtones, and keep true blacks and bright faces intact.
  const gamma = mid < 0.42 ? 0.66 : 0.84;
  const gain = mid < 0.42 ? 1.24 : 1.06;
  for (let i = 0; i < data.length; i += 4) {
    const lum = luma(data[i], data[i + 1], data[i + 2]);
    if (lum < 14) continue;
    for (let c = 0; c < 3; c++) {
      const lifted = Math.pow(data[i + c] / 255, gamma) * gain * 255;
      data[i + c] = Math.min(255, Math.round(lifted));
    }
  }
  ctx.putImageData(image, 0, 0);
}

function drawTrackedText(ctx, text, cx, cy, font, tracking, fill, glowColor, glowBlur) {
  ctx.save();
  ctx.font = font;
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  const chars = Array.from(text);
  const widths = chars.map((ch) => ctx.measureText(ch).width);
  const totalW = widths.reduce((a, b) => a + b, 0) + tracking * Math.max(0, chars.length - 1);
  let x = cx - totalW / 2;
  ctx.shadowColor = glowColor;
  ctx.shadowBlur = glowBlur;
  ctx.fillStyle = fill;
  for (let i = 0; i < chars.length; i++) {
    ctx.fillText(chars[i], x, cy);
    x += widths[i] + tracking;
  }
  ctx.shadowBlur = 0;
  x = cx - totalW / 2;
  for (let i = 0; i < chars.length; i++) {
    ctx.fillText(chars[i], x, cy);
    x += widths[i] + tracking;
  }
  ctx.restore();
  return totalW;
}

function fitTitle(ctx, text) {
  let size = 34;
  let tracking = 8;
  for (let step = 0; step < 12; step++) {
    ctx.font = "300 " + size + "px Outfit, sans-serif";
    const chars = Array.from(text);
    const width = chars.reduce((sum, ch) => sum + ctx.measureText(ch).width, 0) + tracking * Math.max(0, chars.length - 1);
    if (width <= W * 0.34) return { size, tracking, width };
    size -= 1.5;
    tracking = Math.max(3, tracking - 0.4);
  }
  return { size, tracking, width: W * 0.34 };
}

window.renderGlobe = async function renderGlobe(spec) {
  await document.fonts.load("300 34px Outfit");
  const canvas = document.getElementById("c");
  const ctx = canvas.getContext("2d");
  const img = await loadImage(spec.coverUrl);
  const untitled = Boolean(spec.untitled);
  const prepared = untitled ? img : suppressPrintedTitle(img);
  const lifted = document.createElement("canvas");
  lifted.width = prepared.width;
  lifted.height = prepared.height;
  lifted.getContext("2d").drawImage(prepared, 0, 0);
  liftCoverForGlobe(lifted);
  const source = lifted;
  const edge = edgeColour(img);
  const accent = accentColour(img, parseAccent(spec.accent));
  const base = {
    r: Math.max(4, Math.round(edge.r * 0.55)),
    g: Math.max(5, Math.round(edge.g * 0.55)),
    b: Math.max(8, Math.round(edge.b * 0.62)),
  };

  ctx.fillStyle = rgba(base, 1);
  ctx.fillRect(0, 0, W, H);

  radialBlob(ctx, 760, 310, 280, 170, [
    [0, rgba({ r: Math.min(255, accent.r + 20), g: Math.round(accent.g * 0.45), b: Math.round(accent.b * 0.55) }, 0.22)],
    [0.55, rgba(accent, 0.07)],
    [1, rgba(base, 0)],
  ]);
  radialBlob(ctx, 1280, 660, 280, 165, [
    [0, rgba(accent, 0.22)],
    [0.55, rgba(accent, 0.07)],
    [1, rgba(base, 0)],
  ]);
  radialBlob(ctx, 0, BAND_Y, 370, 180, [
    [0, rgba(accent, 0.16)],
    [0.5, rgba(accent, 0.06)],
    [1, rgba(base, 0)],
  ]);

  const eqBand = ctx.createLinearGradient(0, BAND_Y - 130, 0, BAND_Y + 130);
  eqBand.addColorStop(0, rgba(accent, 0));
  eqBand.addColorStop(0.5, rgba(accent, 0.05));
  eqBand.addColorStop(1, rgba(accent, 0));
  ctx.fillStyle = eqBand;
  ctx.fillRect(0, BAND_Y - 130, W, 260);

  const faceSize = Math.round(W * 0.26);
  const off = document.createElement("canvas");
  off.width = faceSize;
  off.height = faceSize;
  const octx = off.getContext("2d");
  octx.drawImage(source, 0, 0, faceSize, faceSize);
  octx.globalCompositeOperation = "destination-in";
  const mask = octx.createRadialGradient(
    faceSize * 0.50, faceSize * 0.48, faceSize * 0.20,
    faceSize * 0.50, faceSize * 0.48, faceSize * 0.49
  );
  mask.addColorStop(0.0, "rgba(255,255,255,1)");
  mask.addColorStop(0.46, "rgba(255,255,255,0.98)");
  mask.addColorStop(0.72, "rgba(255,255,255,0.62)");
  mask.addColorStop(0.88, "rgba(255,255,255,0.16)");
  mask.addColorStop(1.0, "rgba(255,255,255,0)");
  octx.fillStyle = mask;
  octx.fillRect(0, 0, faceSize, faceSize);

  const faceX = Math.round(W / 2 - faceSize / 2);
  const faceY = Math.round(EQ - faceSize * 0.78);
  ctx.drawImage(off, faceX, faceY);

  const titleBack = ctx.createRadialGradient(W / 2, BAND_Y, 20, W / 2, BAND_Y, 280);
  titleBack.addColorStop(0, rgba(base, 0.62));
  titleBack.addColorStop(0.65, rgba(base, 0.26));
  titleBack.addColorStop(1, rgba(base, 0));
  ctx.save();
  ctx.translate(W / 2, BAND_Y);
  ctx.scale(1, 0.18);
  ctx.fillStyle = titleBack;
  ctx.beginPath();
  ctx.arc(0, 0, 290, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  function drawEqSegment(x1, x2) {
    const grad = ctx.createLinearGradient(x1, BAND_Y, x2, BAND_Y);
    grad.addColorStop(0.0, rgba(accent, 0));
    grad.addColorStop(0.12, rgba(accent, 0.46));
    grad.addColorStop(0.5, rgba({ r: Math.min(255, accent.r + 50), g: Math.min(255, accent.g + 20), b: Math.min(255, accent.b + 10) }, 0.62));
    grad.addColorStop(0.88, rgba(accent, 0.46));
    grad.addColorStop(1.0, rgba(accent, 0));
    ctx.save();
    ctx.strokeStyle = grad;
    ctx.lineWidth = 1.4;
    ctx.shadowColor = rgba(accent, 0.85);
    ctx.shadowBlur = 8;
    ctx.beginPath();
    ctx.moveTo(x1, BAND_Y);
    ctx.lineTo(x2, BAND_Y);
    ctx.stroke();
    ctx.restore();
  }

  const title = String(spec.title || "").toLocaleUpperCase("fr-CA");
  const fitted = fitTitle(ctx, title);
  const titleFont = "300 " + fitted.size + "px Outfit, sans-serif";
  const halfTitle = fitted.width / 2;
  drawEqSegment(Math.round(W * 0.12), Math.round(W * 0.25 - 36));
  drawEqSegment(Math.round(W * 0.25 + 150), Math.round(W / 2 - halfTitle - 18));
  drawEqSegment(Math.round(W / 2 + halfTitle + 18), Math.round(W * 0.75 - 150));
  drawEqSegment(Math.round(W * 0.75 + 36), Math.round(W * 0.88));

  drawTrackedText(ctx, title, W / 2, BAND_Y, titleFont, fitted.tracking, "rgba(240, 251, 255, 0.97)", rgba(accent, 0.88), 12);
  drawWrapped(ctx, () => {
    drawTrackedText(ctx, title, 0, BAND_Y, titleFont, fitted.tracking, "rgba(240, 251, 255, 0.96)", rgba(accent, 0.88), 12);
  });

  const sideFont = "300 15px Outfit, sans-serif";
  const sideFill = rgba({ r: Math.min(255, accent.r + 70), g: Math.min(255, accent.g + 20), b: Math.min(255, accent.b + 8) }, 0.88);
  drawTrackedText(ctx, "TOKEN SOUND WAVES", W * 0.25, BAND_Y, sideFont, 4.2, sideFill, rgba(accent, 0.7), 7);
  drawTrackedText(ctx, "TOKEN SOUND WAVES", W * 0.75, BAND_Y, sideFont, 4.2, sideFill, rgba(accent, 0.7), 7);

  const pole = Math.round(H * 0.10);
  const topPole = ctx.createLinearGradient(0, 0, 0, pole);
  topPole.addColorStop(0, rgba(base, 1));
  topPole.addColorStop(1, rgba(base, 0));
  ctx.fillStyle = topPole;
  ctx.fillRect(0, 0, W, pole);
  const botPole = ctx.createLinearGradient(0, H - pole, 0, H);
  botPole.addColorStop(0, rgba(base, 0));
  botPole.addColorStop(1, rgba(base, 1));
  ctx.fillStyle = botPole;
  ctx.fillRect(0, H - pole, W, pole);

  return {
    edge,
    accent,
    untitled,
    dataUrl: canvas.toDataURL("image/webp", 0.92),
  };
};
</script>
</body>
</html>
`;
}

async function main() {
  const only = argValue("--album").trim().toLowerCase();
  const catalog = JSON.parse(await readFile(join(ROOT, "data", "albums.json"), "utf8"));
  const albums = (catalog.albums || []).filter((album) => {
    if (!only) return true;
    return String(album.title || "").trim().toLowerCase() === only;
  });
  if (!albums.length) throw new Error("Aucun album à texturer.");

  const { chromium } = loadPlaywright();
  const { server, port } = await startServer();
  const launchOptions = { args: ["--font-render-hinting=none"] };
  let browser;
  try {
    browser = await chromium.launch(launchOptions);
  } catch {
    browser = await chromium.launch({ ...launchOptions, channel: "chrome" });
  }
  try {
    const origin = "http://127.0.0.1:" + port;
    const page = await browser.newPage({ viewport: { width: 2048, height: 1024 } });
    await page.goto(origin + "/index.html", { waitUntil: "domcontentloaded" });
    await page.setContent(pageHtml(origin), { waitUntil: "load" });
    await page.evaluate(() => document.fonts.load("300 34px Outfit"));
    const fontOk = await page.evaluate(() => document.fonts.check("300 34px Outfit"));
    if (!fontOk) throw new Error("La police Outfit n'a pas pu être chargée.");

    for (const album of albums) {
      const dir = albumDir(album);
      const untitledPath = join(dir, "cover-untitled.jpg");
      const untitled = await exists(untitledPath);
      const coverName = untitled ? "cover-untitled.jpg" : "cover.jpg";
      const coverUrl = "http://127.0.0.1:" + port + "/Songs/" + encodeURIComponent(dir.split("/").pop()) + "/" + coverName;
      const result = await page.evaluate((spec) => window.renderGlobe(spec), {
        title: album.title,
        accent: album.accent || "",
        untitled,
        coverUrl,
      });
      const comma = result.dataUrl.indexOf(",");
      const buffer = Buffer.from(result.dataUrl.slice(comma + 1), "base64");
      const outPath = join(dir, "globe.webp");
      await writeFile(outPath, buffer);
      console.log(
        album.title +
          " → " +
          outPath.slice(ROOT.length + 1) +
          " (" +
          buffer.length +
          " o, " +
          (untitled ? "pochette sans titre" : "pochette titrée masquée") +
          ", accent rgb(" +
          result.accent.r +
          "," +
          result.accent.g +
          "," +
          result.accent.b +
          "))"
      );
    }
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
