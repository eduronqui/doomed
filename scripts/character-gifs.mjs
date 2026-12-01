import { encodeGif } from './gif.mjs';

export const CHARACTER_GIF_DIR = 'docs/images/characters';

const SCALE = 4;
const DIRS = ['s', 'e', 'n', 'w'];
const IDLE = 0;
const WALK = [1, 2];
const ATTACK = 3;
const BAYER_2X2 = [0, 2, 3, 1];

function actorFrame(kind, dir, frame) {
  return kind === 'marine' ? `actor_marine-pistol_${dir}_${frame}` : `actor_${kind}_${dir}_${frame}`;
}

function sequence(kind) {
  const seq = [];
  for (const dir of DIRS) {
    seq.push([actorFrame(kind, dir, IDLE), 40]);
    for (let i = 0; i < 6; i++) seq.push([actorFrame(kind, dir, WALK[i % 2]), 16]);
    for (let i = 0; i < 3; i++) seq.push([actorFrame(kind, dir, ATTACK), 15], [actorFrame(kind, dir, IDLE), 15]);
  }
  seq.push([`corpse_${kind}`, 120]);
  return seq;
}

// Partial alpha (the Gatekeeper's aura) becomes an ordered dither, because a GIF pixel is either opaque or transparent.
function isOpaque(alpha, x, y) {
  return alpha > ((BAYER_2X2[(y % 2) * 2 + (x % 2)] + 0.5) * 255) / 4;
}

function drawFrame(sheet, rect, width, height) {
  const rgba = new Uint8Array(width * height * 4);
  const left = (width / SCALE - rect.w) >> 1;
  const top = (height / SCALE - rect.h) >> 1;
  for (let y = 0; y < rect.h; y++) {
    for (let x = 0; x < rect.w; x++) {
      const src = ((rect.y + y) * sheet.width + rect.x + x) * 4;
      if (!isOpaque(sheet.rgba[src + 3], x, y)) continue;
      for (let dy = 0; dy < SCALE; dy++) {
        for (let dx = 0; dx < SCALE; dx++) {
          const dst = (((top + y) * SCALE + dy) * width + (left + x) * SCALE + dx) * 4;
          rgba.set([sheet.rgba[src], sheet.rgba[src + 1], sheet.rgba[src + 2], 255], dst);
        }
      }
    }
  }
  return rgba;
}

/** Builds one looping GIF per character: idle, walk and attack in each direction, then the corpse. */
export function characterGifs(sheet, kinds) {
  return kinds.map((kind) => {
    const seq = sequence(kind).map(([name, delay]) => {
      const entry = sheet.atlas.frames[name];
      if (!entry) throw new Error(`Missing sprite frame ${name}`);
      return { rect: entry.frame, delay };
    });
    const width = Math.max(...seq.map((s) => s.rect.w)) * SCALE;
    const height = Math.max(...seq.map((s) => s.rect.h)) * SCALE;
    const frames = seq.map(({ rect, delay }) => ({ rgba: drawFrame(sheet, rect, width, height), delay }));
    return { file: `${CHARACTER_GIF_DIR}/${kind}.gif`, data: encodeGif(width, height, frames) };
  });
}
