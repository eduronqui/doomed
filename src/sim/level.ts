import type { MonsterKind } from '../characters';
import type { DecoKind, ItemKind } from './defs';

export type FloorKind = 'metal' | 'concrete' | 'grate' | 'rock' | 'slime' | 'lava';
export type WallKind = 'tech' | 'stone';
export type DoorKind = 'normal' | 'red' | 'blue' | 'yellow' | 'secret' | 'trap' | 'gate' | 'seal';
export type TileType = 'void' | 'floor' | 'wall' | 'door' | 'exit';

export interface Tile {
  type: TileType;
  floor: FloorKind;
  wall: WallKind;
  door: DoorKind | null;
  secretId: number;
  height: number;
  switchId: number;
}

export type SpawnKind = 'player' | 'barrel' | MonsterKind | ItemKind | DecoKind;

export interface Spawn {
  kind: SpawnKind;
  x: number;
  y: number;
}

export interface LevelData {
  name: string;
  width: number;
  height: number;
  tiles: Tile[];
  spawns: Spawn[];
  secretCount: number;
  switches: SwitchLink[];
}

export interface SwitchLink {
  at: [number, number];
  gates: [number, number][];
}

const SECRET_FLOOR_CHARS = '?d';

const FLOORS: Record<string, FloorKind> = {
  '.': 'metal',
  ',': 'concrete',
  ':': 'grate',
  r: 'rock',
  '~': 'slime',
  '=': 'lava',
  '?': 'metal',
  d: 'rock',
};

const SPAWNS: Record<string, SpawnKind> = {
  P: 'player',
  h: 'husk',
  H: 'shotgunner',
  f: 'fiend',
  b: 'brute',
  '+': 'stimpack',
  m: 'medkit',
  a: 'armor',
  v: 'sphere',
  c: 'clip',
  s: 'shells',
  G: 'shotgun',
  W: 'rotary',
  k: 'redkey',
  j: 'bluekey',
  y: 'yellowkey',
  g: 'shade',
  o: 'barrel',
  l: 'lamp',
  C: 'crate',
  t: 'brazier',
  x: 'gore',
  z: 'body',
  n: 'grenades',
  u: 'fuel',
  e: 'cells',
  L: 'launcher',
  F: 'flamer',
  A: 'arc',
  Q: 'rift',
  M: 'gunner',
  S: 'stalker',
  w: 'warden',
  V: 'hollow',
  Z: 'gatekeeper',
  N: 'sergeant',
};

const DOOR_CHARS: Record<string, DoorKind> = { D: 'normal', R: 'red', B: 'blue', Y: 'yellow', X: 'secret', T: 'trap', J: 'gate', U: 'seal' };

export function monsterOfChar(c: string): MonsterKind | null {
  const kind = SPAWNS[c];
  return kind && MONSTER_KINDS.has(kind) ? (kind as MonsterKind) : null;
}

export function looksLikeWall(kind: DoorKind | null): boolean {
  return kind === 'secret' || kind === 'trap';
}

export const FLOOR_HAZARD: Record<FloorKind, number> = {
  metal: 0,
  concrete: 0,
  grate: 0,
  rock: 0,
  slime: 5,
  lava: 10,
};

function floorTile(floor: FloorKind, secretId = -1): Tile {
  return { type: 'floor', floor, wall: 'tech', door: null, secretId, height: 0, switchId: -1 };
}

export const STAIR_HEIGHT = 0.5;
const HEIGHT_CHARS: Record<string, number> = { '1': 1, '/': STAIR_HEIGHT };

const HIDDEN_DOOR_CHARS = 'XT';

function wallOfNeighbours(rows: string[], x: number, y: number): WallKind {
  for (const [dx, dy] of [
    [0, -1],
    [0, 1],
    [-1, 0],
    [1, 0],
  ]) {
    let step = 1;
    while (HIDDEN_DOOR_CHARS.includes(rows[y + dy * step]?.[x + dx * step] ?? ' ')) step++;
    const c = rows[y + dy * step]?.[x + dx * step];
    if (c === '%') return 'stone';
    if (c === '#') return 'tech';
  }
  return 'tech';
}

function mapRows(map: string): string[] {
  return map.split('\n').filter((r, i, all) => !(r.trim() === '' && (i === 0 || i === all.length - 1)));
}

export function parseLevel(name: string, map: string, heightMap?: string, switches: SwitchLink[] = []): LevelData {
  const rows = mapRows(map);
  const height = rows.length;
  const width = Math.max(...rows.map((r) => r.length));
  const tiles: Tile[] = [];
  const noFloorToCopy: number[] = [];
  const spawns: Spawn[] = [];

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const c = rows[y][x] ?? ' ';
      let tile: Tile;
      if (c === ' ') tile = { type: 'void', floor: 'metal', wall: 'tech', door: null, secretId: -1, height: 0, switchId: -1 };
      else if (c === '#' || c === '%') tile = { type: 'wall', floor: 'metal', wall: c === '%' ? 'stone' : 'tech', door: null, secretId: -1, height: 0, switchId: -1 };
      else if (c === 'K') tile = { type: 'wall', floor: 'metal', wall: wallOfNeighbours(rows, x, y), door: null, secretId: -1, height: 0, switchId: 0 };
      else if (c in DOOR_CHARS) {
        const under = tiles[y * width + x - 1];
        tile = {
          type: 'door',
          floor: under && under.type === 'floor' ? under.floor : 'metal',
          wall: wallOfNeighbours(rows, x, y),
          door: DOOR_CHARS[c],
          secretId: -1,
          height: 0,
          switchId: -1,
        };
      } else if (c === 'E') tile = { type: 'exit', floor: 'metal', wall: wallOfNeighbours(rows, x, y), door: null, secretId: -1, height: 0, switchId: -1 };
      else if (FLOORS[c]) tile = floorTile(FLOORS[c], SECRET_FLOOR_CHARS.includes(c) ? 0 : -1);
      else if (SPAWNS[c]) {
        const left = x > 0 ? tiles[y * width + x - 1] : undefined;
        if (left && left.type === 'floor') tile = floorTile(left.floor, left.secretId);
        else {
          tile = floorTile('metal');
          noFloorToCopy.push(y * width + x);
        }
        spawns.push({ kind: SPAWNS[c], x: x + 0.5, y: y + 0.5 });
      } else throw new Error(`Unknown map char '${c}' at ${x},${y}`);
      tiles.push(tile);
    }
  }

  copyFloorFromNeighbours(tiles, width, noFloorToCopy);

  if (heightMap) applyHeights(name, tiles, width, height, heightMap.split('\n').filter((r, i, all) => !(r === '' && (i === 0 || i === all.length - 1))));

  tiles.forEach((t, i) => {
    if (t.type !== 'exit') return;
    const ex = i % width;
    const ey = Math.floor(i / width);
    const below = tiles[i + width];
    if (!below || below.type !== 'floor') throw new Error(`Exit switch at ${ex},${ey} must sit on a top wall, with floor below it`);
    if (!hasGuard(tiles, spawns, width, height, ex, ey + 1)) {
      throw new Error(`Exit switch at ${ex},${ey} needs a monster within ${EXIT_GUARD_RADIUS} tiles, in its room or the room in front of its door, to guard it`);
    }
  });

  linkSwitches(name, tiles, width, switches);
  const secretCount = labelSecrets(tiles, width, height);
  return { name, width, height, tiles, spawns, secretCount, switches };
}

function linkSwitches(name: string, tiles: Tile[], width: number, switches: SwitchLink[]): void {
  const at = (x: number, y: number): Tile | undefined => (x >= 0 && x < width ? tiles[y * width + x] : undefined);
  switches.forEach((link, id) => {
    const [x, y] = link.at;
    const t = at(x, y);
    if (!t || t.switchId < 0) throw new Error(`Switch link ${id} of ${name} points at ${x},${y}, which is not a switch`);
    if (at(x, y + 1)?.type !== 'floor') throw new Error(`Switch at ${x},${y} in ${name} must sit on a top wall, with floor below it`);
    if (link.gates.length === 0) throw new Error(`Switch at ${x},${y} in ${name} opens no gate`);
    for (const [gx, gy] of link.gates) {
      if (at(gx, gy)?.door !== 'gate') throw new Error(`Switch at ${x},${y} in ${name} links to ${gx},${gy}, which is not a gate`);
    }
    t.switchId = id + 1;
  });
  tiles.forEach((t, i) => {
    if (t.switchId === 0) throw new Error(`Switch at ${i % width},${Math.floor(i / width)} in ${name} has no link`);
    if (t.switchId > 0) t.switchId--;
  });
}

function applyHeights(name: string, tiles: Tile[], width: number, height: number, rows: string[]): void {
  if (rows.length !== height) throw new Error(`Height map of ${name} has ${rows.length} rows, the map has ${height}`);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const c = rows[y][x] ?? ' ';
      const h = HEIGHT_CHARS[c];
      if (h === undefined) continue;
      const t = tiles[y * width + x];
      if (t.type !== 'floor' && t.type !== 'door') throw new Error(`Height '${c}' at ${x},${y} in ${name} is not on floor`);
      if (h === 1 && FLOOR_HAZARD[t.floor] > 0) throw new Error(`Raised floor at ${x},${y} in ${name} cannot be slime or lava`);
      t.height = h;
    }
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const t = tiles[y * width + x];
      if (t.height !== STAIR_HEIGHT) continue;
      const around = [
        [x + 1, y],
        [x - 1, y],
        [x, y + 1],
        [x, y - 1],
      ]
        .filter(([nx, ny]) => nx >= 0 && ny >= 0 && nx < width && ny < height)
        .map(([nx, ny]) => tiles[ny * width + nx])
        .filter((n) => n.type === 'floor' || n.type === 'door');
      if (!around.some((n) => n.height === 0) || !around.some((n) => n.height === 1)) {
        throw new Error(`Stairs at ${x},${y} in ${name} must join low and raised floor`);
      }
    }
  }
}

export const EXIT_GUARD_RADIUS = 5;
const MONSTER_KINDS: ReadonlySet<SpawnKind> = new Set<SpawnKind>(['husk', 'shotgunner', 'fiend', 'brute', 'shade', 'gunner', 'stalker', 'warden', 'hollow', 'gatekeeper', 'sergeant']);

function copyFloorFromNeighbours(tiles: Tile[], width: number, pending: number[]): void {
  const waiting = new Set(pending);
  let changed = true;
  while (changed && waiting.size > 0) {
    changed = false;
    for (const i of waiting) {
      const from = [i + 1, i + width, i - width].find((n) => tiles[n]?.type === 'floor' && FLOOR_HAZARD[tiles[n].floor] === 0 && !waiting.has(n));
      if (from === undefined) continue;
      tiles[i].floor = tiles[from].floor;
      waiting.delete(i);
      changed = true;
    }
  }
}

function floodFrom(tiles: Tile[], width: number, height: number, start: number, canCross: (t: Tile) => boolean): Set<number> {
  const seen = new Set<number>([start]);
  const stack = [start];
  while (stack.length) {
    const cur = stack.pop()!;
    const cx = cur % width;
    const cy = Math.floor(cur / width);
    for (const [nx, ny] of [
      [cx + 1, cy],
      [cx - 1, cy],
      [cx, cy + 1],
      [cx, cy - 1],
    ]) {
      const ni = ny * width + nx;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height || seen.has(ni) || !canCross(tiles[ni])) continue;
      seen.add(ni);
      stack.push(ni);
    }
  }
  return seen;
}

export const EXIT_CLOSET_CELLS = 9;

export function exitClosetCells(level: Pick<LevelData, 'tiles' | 'width' | 'height'>): Set<number> {
  const { tiles, width, height } = level;
  const exit = tiles.findIndex((t) => t.type === 'exit');
  if (exit < 0 || tiles[exit + width]?.type !== 'floor') return new Set();
  const room = floodFrom(tiles, width, height, exit + width, (t) => t.type === 'floor');
  return room.size <= EXIT_CLOSET_CELLS ? room : new Set();
}

function hasGuard(tiles: Tile[], spawns: Spawn[], width: number, height: number, fx: number, fy: number): boolean {
  const area = floodFrom(tiles, width, height, fy * width + fx, (t) => t.type === 'floor' || (t.type === 'door' && t.door === 'normal'));
  return spawns.some(
    (s) =>
      MONSTER_KINDS.has(s.kind) &&
      area.has(Math.floor(s.y) * width + Math.floor(s.x)) &&
      Math.hypot(s.x - (fx + 0.5), s.y - (fy + 0.5)) <= EXIT_GUARD_RADIUS,
  );
}

function labelSecrets(tiles: Tile[], width: number, height: number): number {
  const seen = new Uint8Array(tiles.length);
  let next = 0;
  for (let i = 0; i < tiles.length; i++) {
    if (tiles[i].secretId < 0 || seen[i]) continue;
    const stack = [i];
    seen[i] = 1;
    while (stack.length) {
      const cur = stack.pop()!;
      tiles[cur].secretId = next;
      const cx = cur % width;
      const cy = Math.floor(cur / width);
      for (const [nx, ny] of [
        [cx + 1, cy],
        [cx - 1, cy],
        [cx, cy + 1],
        [cx, cy - 1],
      ]) {
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const ni = ny * width + nx;
        if (!seen[ni] && tiles[ni].secretId >= 0) {
          seen[ni] = 1;
          stack.push(ni);
        }
      }
    }
    next++;
  }
  return next;
}
