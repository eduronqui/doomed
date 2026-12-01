const TRANSPARENT = 0;
const MAX_CODES = 4096;
const DISPOSE_TO_BACKGROUND = 2;

function lzw(indices, minCodeSize) {
  const clear = 1 << minCodeSize;
  const end = clear + 1;
  const out = [];
  let codeSize = minCodeSize + 1;
  let next = end + 1;
  let dict = new Map();
  let acc = 0;
  let bits = 0;
  const emit = (code) => {
    acc |= code << bits;
    bits += codeSize;
    while (bits >= 8) {
      out.push(acc & 0xff);
      acc >>>= 8;
      bits -= 8;
    }
  };
  emit(clear);
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i];
    const known = dict.get((prefix << 8) | k);
    if (known !== undefined) {
      prefix = known;
      continue;
    }
    emit(prefix);
    if (next < MAX_CODES) {
      dict.set((prefix << 8) | k, next++);
      if (next > 1 << codeSize && codeSize < 12) codeSize++;
    } else {
      emit(clear);
      dict = new Map();
      codeSize = minCodeSize + 1;
      next = end + 1;
    }
    prefix = k;
  }
  emit(prefix);
  emit(end);
  if (bits > 0) out.push(acc & 0xff);
  return out;
}

function subBlocks(bytes) {
  const out = [];
  for (let i = 0; i < bytes.length; i += 255) {
    const block = bytes.slice(i, i + 255);
    out.push(block.length, ...block);
  }
  out.push(0);
  return out;
}

function u16(n) {
  return [n & 0xff, n >> 8];
}

/**
 * Encodes a looping GIF. Frames are RGBA; a pixel with alpha 0 is transparent and any other alpha is opaque.
 * Every frame covers the whole canvas and is cleared after it shows, so transparent areas never keep old pixels.
 */
export function encodeGif(width, height, frames) {
  const colors = new Map();
  const indexed = frames.map(({ rgba }) => {
    const out = new Uint8Array(width * height);
    for (let p = 0; p < out.length; p++) {
      if (rgba[p * 4 + 3] === 0) continue;
      const rgb = (rgba[p * 4] << 16) | (rgba[p * 4 + 1] << 8) | rgba[p * 4 + 2];
      if (!colors.has(rgb)) colors.set(rgb, colors.size + 1);
      out[p] = colors.get(rgb);
    }
    return out;
  });
  if (colors.size > 255) throw new Error(`GIF needs ${colors.size} colors; the limit is 255`);
  const tableBits = Math.max(2, Math.ceil(Math.log2(colors.size + 1)));
  const table = new Array(3 << tableBits).fill(0);
  for (const [rgb, i] of colors) table.splice(i * 3, 3, rgb >> 16, (rgb >> 8) & 0xff, rgb & 0xff);
  const bytes = [
    ...Buffer.from('GIF89a', 'ascii'),
    ...u16(width),
    ...u16(height),
    0xf0 | (tableBits - 1),
    TRANSPARENT,
    0,
    ...table,
    0x21, 0xff, 0x0b, ...Buffer.from('NETSCAPE2.0', 'ascii'), 0x03, 0x01, ...u16(0), 0x00,
  ];
  const parts = [Buffer.from(bytes)];
  frames.forEach(({ delay }, f) => {
    parts.push(Buffer.from([
      0x21, 0xf9, 0x04, (DISPOSE_TO_BACKGROUND << 2) | 1, ...u16(delay), TRANSPARENT, 0x00,
      0x2c, ...u16(0), ...u16(0), ...u16(width), ...u16(height), 0x00,
      tableBits,
    ]));
    parts.push(Buffer.from(subBlocks(lzw(indexed[f], tableBits))));
  });
  parts.push(Buffer.from([0x3b]));
  return Buffer.concat(parts);
}
