import type { Dir } from '../sim/types';
import { type Pix, seeded, shade } from '../render/pixel';
import type { CharacterArt } from './art';
import { humanoid, humanoidCorpse, type Outfit } from './humanoid.art';

const SKIN = 0xd89a74;
const CAMO = [0x5f7a48, 0x5f7a48, 0x445a34, 0x87a066];
const MOUNT = 0x3a4a2c;
const LENS = 0x2c3040;
const LENS_LOW = 0x22252f;
const GLINT = 0x8a92a6;
const FRAME = 0x1a1a20;
const BEARD = 0x5a3a24;
const TEETH = 0xf2efe6;
const STRAP = 0x6a4428;

type Span = [y: number, x0: number, x1: number];

function helmet(p: Pix, spans: Span[], brim: Span, dir: Dir): void {
  const rng = seeded(`sergeant-helmet-${dir}`);
  for (const [y, x0, x1] of spans) {
    for (let x = x0; x <= x1; x++) {
      const base = CAMO[rng.int(0, CAMO.length - 1)];
      p.set(x, y, x <= x0 + 1 ? shade(base, 0.12) : x >= x1 - 1 ? shade(base, -0.2) : base);
    }
  }
  const [y, x0, x1] = brim;
  for (let x = x0; x <= x1; x++) p.set(x, y, shade(CAMO[0], x <= x0 + 1 ? 0.05 : -0.15));
}

function southFace(p: Pix): void {
  helmet(p, [[2, 14, 17], [3, 12, 19], [4, 11, 20], [5, 11, 20], [6, 11, 20]], [7, 10, 21], 's');
  p.set(17, 3, MOUNT).set(18, 3, MOUNT).set(17, 4, MOUNT).set(18, 4, shade(MOUNT, -0.2));
  p.rect(12, 8, 1, 2, STRAP).rect(19, 8, 1, 2, STRAP);
  p.rect(13, 8, 2, 1, LENS).rect(17, 8, 2, 1, LENS).rect(15, 8, 2, 1, FRAME);
  p.rect(13, 9, 2, 1, LENS_LOW).rect(17, 9, 2, 1, LENS_LOW);
  p.set(13, 8, GLINT).set(17, 8, GLINT);
  p.rect(15, 9, 2, 1, shade(SKIN, 0.12)).rect(15, 10, 2, 1, shade(SKIN, -0.12));
  p.rect(12, 10, 2, 3, BEARD).rect(18, 10, 2, 3, BEARD);
  p.set(14, 10, BEARD).set(17, 10, BEARD);
  p.rect(14, 11, 4, 1, TEETH).rect(13, 12, 6, 1, BEARD);
  p.set(13, 11, shade(BEARD, -0.3)).set(18, 11, shade(BEARD, -0.3));
}

function eastFace(p: Pix): void {
  helmet(p, [[2, 14, 18], [3, 13, 19], [4, 12, 20], [5, 12, 20], [6, 12, 20]], [7, 12, 21], 'e');
  p.set(18, 3, MOUNT).set(18, 4, MOUNT);
  p.rect(15, 8, 3, 1, FRAME).rect(18, 8, 2, 1, LENS).rect(18, 9, 2, 1, LENS_LOW).set(19, 8, GLINT);
  p.set(14, 9, shade(SKIN, -0.2)).set(14, 8, shade(SKIN, -0.1));
  p.set(20, 9, SKIN).set(20, 10, shade(SKIN, -0.15));
  p.set(14, 10, STRAP).set(15, 11, STRAP).set(15, 10, STRAP);
  p.rect(16, 10, 4, 1, BEARD).set(16, 11, BEARD).set(17, 11, BEARD);
  p.rect(18, 11, 2, 1, TEETH).rect(14, 12, 6, 1, BEARD);
}

function northFace(p: Pix): void {
  helmet(p, [[2, 14, 17], [3, 12, 19], [4, 11, 20], [5, 11, 20], [6, 11, 20], [7, 11, 20], [8, 11, 20]], [9, 11, 20], 'n');
  p.rect(13, 10, 6, 2, shade(SKIN, -0.2)).rect(13, 12, 6, 1, shade(SKIN, -0.3));
  p.rect(12, 10, 1, 3, BEARD).rect(19, 10, 1, 3, BEARD).set(12, 10, STRAP).set(19, 10, STRAP);
}

const FACES: Record<Dir, (p: Pix) => void> = { s: southFace, e: eastFace, n: northFace, w: eastFace };

const SERGEANT_OUTFIT: Outfit = {
  skin: SKIN,
  body: 0x5a6b40,
  legs: 0x4e5a38,
  boots: 0x2a2018,
  head: 'bare',
  helmet: 0,
  visor: 0,
  eyes: LENS,
  belt: 0x3a2c1c,
  weapon: 'pistol',
  spikes: -1,
  blood: false,
  claws: false,
  pad: 0x4e6038,
  face: (p, dir) => FACES[dir](p),
};

export const SERGEANT_ART: CharacterArt = {
  frame: (dir, frame) => humanoid(SERGEANT_OUTFIT, dir, frame, 'sergeant'),
  corpse: () =>
    humanoidCorpse('sergeant', SERGEANT_OUTFIT.body, SKIN, (q) => {
      q.ellipse(24, 18, 3.5, 2, CAMO[0]).set(23, 17, CAMO[2]).set(25, 18, CAMO[3]).set(22, 18, CAMO[2]);
      q.rect(21, 21, 2, 1, LENS).rect(23, 21, 1, 1, FRAME).rect(24, 21, 2, 1, LENS).set(21, 21, GLINT);
      q.rect(21, 22, 5, 1, BEARD);
    }),
};
