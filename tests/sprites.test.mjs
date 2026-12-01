import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { characterGifs } from '../scripts/character-gifs.mjs';
import { spritePngs } from '../scripts/doc-images.mjs';
import { decodePng } from '../scripts/png.mjs';
import { CHARACTERS } from '../src/characters/art.ts';
import { buildSheet } from '../src/render/art/catalog.ts';
import { ICONS, drawIcon } from '../src/render/art/favicon.ts';

describe('sprite sheet', () => {
  const sheet = buildSheet();
  const atlas = JSON.parse(readFileSync(new URL('../src/assets/sprites.json', import.meta.url), 'utf8'));
  const png = decodePng(readFileSync(new URL('../src/assets/sprites.png', import.meta.url)));

  it('matches the art code (run `npm run sprites` after art changes)', () => {
    expect(atlas).toEqual(sheet.atlas);
    expect([png.width, png.height]).toEqual([sheet.width, sheet.height]);
    expect(Buffer.from(png.rgba).equals(Buffer.from(sheet.rgba))).toBe(true);
  });

  it('keeps every frame inside the image without overlaps', () => {
    const rects = Object.values(atlas.frames).map((f) => f.frame);
    for (const r of rects) {
      expect(r.x >= 0 && r.y >= 0 && r.x + r.w <= png.width && r.y + r.h <= png.height).toBe(true);
    }
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i];
        const b = rects[j];
        expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true);
      }
    }
  });
});

describe('character GIFs', () => {
  const gifs = characterGifs(buildSheet(), CHARACTERS);

  it('has one GIF per character', () => {
    expect(gifs.map((g) => g.file)).toEqual(CHARACTERS.map((k) => `docs/images/characters/${k}.gif`));
  });

  it.each(gifs)('$file matches the art code (run `npm run sprites` after art changes)', ({ file, data }) => {
    expect(readFileSync(new URL(`../${file}`, import.meta.url)).equals(data)).toBe(true);
  });
});

describe('item and weapon PNGs', () => {
  const pngs = spritePngs(buildSheet());

  it('has exactly one PNG per item pickup and weapon icon', () => {
    for (const dir of new Set(pngs.map((p) => p.dir))) {
      const committed = readdirSync(new URL(`../${dir}`, import.meta.url)).sort();
      const expected = pngs.filter((p) => p.dir === dir).map((p) => p.file.slice(dir.length + 1)).sort();
      expect(committed).toEqual(expected);
    }
  });

  it.each(pngs)('$file matches the art code (run `npm run sprites` after art changes)', ({ file, width, height, rgba }) => {
    const png = decodePng(readFileSync(new URL(`../${file}`, import.meta.url)));
    expect([png.width, png.height]).toEqual([width, height]);
    expect(Buffer.from(png.rgba).equals(Buffer.from(rgba))).toBe(true);
  });
});

describe('favicons', () => {
  it.each(ICONS)('$file matches the logo code (run `npm run sprites` after logo changes)', ({ file, size, background, palette }) => {
    const png = decodePng(readFileSync(new URL(`../public/${file}`, import.meta.url)));
    const icon = drawIcon(size, background, palette);
    expect([png.width, png.height]).toEqual([size, size]);
    expect(Buffer.from(png.rgba).equals(Buffer.from(icon.rgba))).toBe(true);
  });
});
