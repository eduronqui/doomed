import { DOC_SCALE, scaleFrame } from './doc-images.mjs';
import { encodeGif } from './gif.mjs';

export const CHARACTER_GIF_DIR = 'docs/images/characters';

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

function ditherAlpha(alpha, x, y) {
  return isOpaque(alpha, x, y) ? 255 : 0;
}

/** Builds one looping GIF per character: idle, walk and attack in each direction, then the corpse. */
export function characterGifs(sheet, kinds) {
  return kinds.map((kind) => {
    const seq = sequence(kind).map(([name, delay]) => {
      const entry = sheet.atlas.frames[name];
      if (!entry) throw new Error(`Missing sprite frame ${name}`);
      return { rect: entry.frame, delay };
    });
    const width = Math.max(...seq.map((s) => s.rect.w)) * DOC_SCALE;
    const height = Math.max(...seq.map((s) => s.rect.h)) * DOC_SCALE;
    const frames = seq.map(({ rect, delay }) => ({ rgba: scaleFrame(sheet, rect, width, height, ditherAlpha), delay }));
    return { file: `${CHARACTER_GIF_DIR}/${kind}.gif`, data: encodeGif(width, height, frames) };
  });
}
