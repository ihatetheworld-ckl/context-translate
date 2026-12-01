import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const outDir = path.join(rootDir, 'public', 'icons');

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  const crc = crc32(Buffer.concat([typeBuf, data]));
  crcBuf.writeUInt32BE(crc, 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0; // filter type 0
    rgba.copy(raw, y * stride + 1, y * width * 4, (y + 1) * width * 4);
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function roundedRectSdf(x, y, size, radius) {
  const cx = x - size / 2;
  const cy = y - size / 2;
  const half = size / 2 - radius;
  const qx = Math.abs(cx) - half;
  const qy = Math.abs(cy) - half;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius;
}

function blendPixel(buf, idx, r, g, b, alpha) {
  const a = Math.max(0, Math.min(1, alpha));
  const inv = 1 - a;
  buf[idx] = Math.round(buf[idx] * inv + r * a);
  buf[idx + 1] = Math.round(buf[idx + 1] * inv + g * a);
  buf[idx + 2] = Math.round(buf[idx + 2] * inv + b * a);
  buf[idx + 3] = Math.round(Math.min(255, buf[idx + 3] + 255 * a * (1 - buf[idx + 3] / 255)));
}

function renderIcon(size) {
  const buf = Buffer.alloc(size * size * 4);
  const pad = size * 0.04;
  const boxSize = size - pad * 2;
  const radius = size * 0.24;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      const idx = (y * size + x) * 4;

      const sdf = roundedRectSdf(px - pad, py - pad, boxSize, radius);
      const bgAlpha = Math.max(0, Math.min(1, 0.7 - sdf));
      if (bgAlpha <= 0) continue;

      // Gradient from #2563EB (blue-600) to #4F46E5 (indigo-600) to #7C3AED (violet-600)
      const t = (px + py) / (size * 2);
      const r = Math.round(37 + (109 - 37) * t);
      const g = Math.round(99 + (40 - 99) * t);
      const b = Math.round(235 + (217 - 235) * t);

      buf[idx] = r;
      buf[idx + 1] = g;
      buf[idx + 2] = b;
      buf[idx + 3] = Math.round(bgAlpha * 255);

      // Stylized "文" on top-left & "A" on bottom-right
      const stroke = Math.max(1.15, size * 0.075);
      const u = px / size;
      const v = py / size;

      // "文" strokes in normalized coordinates
      const dWen = Math.min(
        // dot at top
        distToSegment(u, v, 0.31, 0.19, 0.34, 0.24),
        // horizontal bar
        distToSegment(u, v, 0.18, 0.29, 0.46, 0.29),
        // left sweep
        distToSegment(u, v, 0.39, 0.29, 0.20, 0.54),
        // right sweep
        distToSegment(u, v, 0.25, 0.32, 0.45, 0.54)
      ) * size;

      // "A" strokes in normalized coordinates
      const dA = Math.min(
        distToSegment(u, v, 0.67, 0.45, 0.53, 0.81),
        distToSegment(u, v, 0.67, 0.45, 0.81, 0.81),
        distToSegment(u, v, 0.58, 0.69, 0.76, 0.69)
      ) * size;

      // Subtle connecting arc / dot in bottom-left & top-right
      const dAccent = Math.min(
        distToSegment(u, v, 0.61, 0.25, 0.74, 0.25),
        distToSegment(u, v, 0.74, 0.25, 0.74, 0.35),
        distToSegment(u, v, 0.24, 0.66, 0.24, 0.76),
        distToSegment(u, v, 0.24, 0.76, 0.37, 0.76)
      ) * size;

      const glyphDist = Math.min(dWen, dA);
      const glyphAlpha = Math.max(0, Math.min(1, stroke * 0.55 - glyphDist + 0.6));
      if (glyphAlpha > 0) {
        blendPixel(buf, idx, 255, 255, 255, glyphAlpha * 0.96);
      }

      const accentAlpha = Math.max(0, Math.min(1, stroke * 0.38 - dAccent + 0.45));
      if (accentAlpha > 0) {
        blendPixel(buf, idx, 199, 210, 254, accentAlpha * 0.75);
      }
    }
  }

  return encodePng(size, size, buf);
}

export function generateIcons() {
  fs.mkdirSync(outDir, { recursive: true });
  for (const size of [16, 32, 48, 128]) {
    const png = renderIcon(size);
    fs.writeFileSync(path.join(outDir, `icon-${size}.png`), png);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  generateIcons();
  console.log('Generated icons in public/icons/');
}
