import { encodePng } from './png.mjs';

export const DOC_SCALE = 4;

const PNG_GROUPS = [
  { prefix: 'item_', dir: 'docs/images/items' },
  { prefix: 'icon_', dir: 'docs/images/weapons' },
];

/** Copies a sheet frame, centered and scaled by DOC_SCALE, into a new canvas. `alpha` maps each source pixel's alpha. */
export function scaleFrame(sheet, rect, width, height, alpha = (a) => a) {
  const rgba = new Uint8Array(width * height * 4);
  const left = (width / DOC_SCALE - rect.w) >> 1;
  const top = (height / DOC_SCALE - rect.h) >> 1;
  for (let y = 0; y < rect.h; y++) {
    for (let x = 0; x < rect.w; x++) {
      const src = ((rect.y + y) * sheet.width + rect.x + x) * 4;
      const a = alpha(sheet.rgba[src + 3], x, y);
      if (a === 0) continue;
      for (let dy = 0; dy < DOC_SCALE; dy++) {
        for (let dx = 0; dx < DOC_SCALE; dx++) {
          const dst = (((top + y) * DOC_SCALE + dy) * width + (left + x) * DOC_SCALE + dx) * 4;
          rgba.set([sheet.rgba[src], sheet.rgba[src + 1], sheet.rgba[src + 2], a], dst);
        }
      }
    }
  }
  return rgba;
}

// A weapon pickup draws the weapon icon (itemTexture() in src/render/art/items.ts), so the docs use the icon PNG for both.
function isWeaponPickup(sheet, name) {
  return name.startsWith('item_') && `icon_${name.slice('item_'.length)}` in sheet.atlas.frames;
}

/** Builds one PNG per item pickup and per weapon icon, for the gameplay docs. Weapon pickups use the icon PNG. */
export function spritePngs(sheet) {
  return PNG_GROUPS.flatMap(({ prefix, dir }) =>
    Object.keys(sheet.atlas.frames)
      .filter((name) => name.startsWith(prefix) && !isWeaponPickup(sheet, name))
      .sort()
      .map((name) => {
        const rect = sheet.atlas.frames[name].frame;
        const width = rect.w * DOC_SCALE;
        const height = rect.h * DOC_SCALE;
        const rgba = scaleFrame(sheet, rect, width, height);
        return { dir, file: `${dir}/${name.slice(prefix.length)}.png`, width, height, rgba, data: encodePng(width, height, rgba) };
      }),
  );
}
