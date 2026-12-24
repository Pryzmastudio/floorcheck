// Minimal PNG reader and writer for the screenshots Chrome produces: 8-bit,
// non-interlaced, truecolour with or without alpha. Enough to read pixels back and
// to cut a piece out of a capture without another dependency.

import zlib from 'node:zlib';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function decodePng(buf) {
  if (buf.length < 8 || !buf.subarray(0, 8).equals(SIGNATURE)) throw new Error('not a PNG');

  let width = 0;
  let height = 0;
  let channels = 0;
  const idat = [];
  let pos = 8;
  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('latin1', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      const bitDepth = data[8];
      const colorType = data[9];
      const interlace = data[12];
      if (bitDepth !== 8 || interlace !== 0 || (colorType !== 2 && colorType !== 6)) {
        throw new Error(`unsupported PNG (depth ${bitDepth}, colour type ${colorType}, interlace ${interlace})`);
      }
      channels = colorType === 6 ? 4 : 3;
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
    pos += 12 + len;
  }
  if (!width || !height || !idat.length) throw new Error('PNG has no image data');

  const stride = width * channels;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  if (raw.length < height * (stride + 1)) throw new Error('PNG data is truncated');

  const data = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const dst = y * stride;
    const up = dst - stride;
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? data[dst + i - channels] : 0;
      const b = y > 0 ? data[up + i] : 0;
      const c = y > 0 && i >= channels ? data[up + i - channels] : 0;
      let v = raw[src + i];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : (pb <= pc ? b : c);
      } else if (filter !== 0) {
        throw new Error(`unknown PNG filter ${filter}`);
      }
      data[dst + i] = v & 255;
    }
  }
  return { width, height, channels, data };
}

/* ---------- writing ---------- */

// zlib.crc32 only exists since Node 22.
const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => (buf.reduce((crc, byte) => CRC[(crc ^ byte) & 255] ^ (crc >>> 8), 0xffffffff) ^ 0xffffffff) >>> 0;

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

/** An image in the shape decodePng returns, as a PNG file. */
export function encodePng({ width, height, channels, data }) {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head[8] = 8;
  head[9] = channels === 4 ? 6 : 2;
  const stride = width * channels;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) data.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  return Buffer.concat([SIGNATURE, chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** A piece of an image. */
export function cropped({ width, channels, data }, clip) {
  const row = (y) => data.subarray(((clip.y + y) * width + clip.x) * channels, ((clip.y + y) * width + clip.x + clip.width) * channels);
  return { width: clip.width, height: clip.height, channels, data: Buffer.concat(Array.from({ length: clip.height }, (_, y) => row(y))) };
}

/** Draw the outline of a box into an image: a dark line next to a bright one, so it shows on any ground. */
export function outline(image, box) {
  const { width, height, channels, data } = image;
  const dot = (x, y, colour) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const at = (y * width + x) * channels;
    for (let c = 0; c < 3; c++) data[at + c] = colour[c];
    if (channels === 4) data[at + 3] = 255;
  };
  const left = Math.round(box.x), top = Math.round(box.y);
  const right = Math.round(box.x + box.width), bottom = Math.round(box.y + box.height);
  for (const [off, colour] of [[1, [225, 0, 90]], [2, [225, 0, 90]], [3, [255, 255, 255]]]) {
    for (let x = left - off; x <= right + off - 1; x++) { dot(x, top - off, colour); dot(x, bottom + off - 1, colour); }
    for (let y = top - off; y <= bottom + off - 1; y++) { dot(left - off, y, colour); dot(right + off - 1, y, colour); }
  }
  return image;
}
