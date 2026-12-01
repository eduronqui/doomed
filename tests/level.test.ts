import { describe, expect, it } from 'vitest';
import { ALL_LEVELS } from '../src/levels';
import { DIFFICULTIES } from '../src/sim/defs';
import { exitClosetCells, parseLevel, type DoorKind, type LevelData } from '../src/sim/level';
import { World } from '../src/sim/world';

const KEY_OF: Record<string, DoorKind> = { redkey: 'red', bluekey: 'blue', yellowkey: 'yellow' };
const SOLID_DECOS = ['crate'];
const MONSTER_KINDS_FOR_TEST: Record<string, true> = { husk: true, shotgunner: true, fiend: true, brute: true, shade: true, gunner: true, stalker: true, warden: true, hollow: true, gatekeeper: true, sergeant: true };

function gateCells(level: LevelData, from: [number, number]): number[] {
  const start = from[1] * level.width + from[0];
  const cells = [start];
  const seen = new Set(cells);
  for (let k = 0; k < cells.length; k++) {
    const i = cells[k];
    for (const n of [i + 1, i - 1, i + level.width, i - level.width]) {
      if (!seen.has(n) && level.tiles[n]?.door === 'gate') {
        seen.add(n);
        cells.push(n);
      }
    }
  }
  return cells;
}

function openedGates(level: LevelData, area: Set<number>): Set<number> {
  const open = new Set<number>();
  for (const link of level.switches) {
    if (!area.has((link.at[1] + 1) * level.width + link.at[0])) continue;
    for (const g of link.gates) for (const c of gateCells(level, g)) open.add(c);
  }
  return open;
}

function reachable(level: LevelData, from: { x: number; y: number }, keys: Set<DoorKind>, gates = new Set<number>()): Set<number> {
  const seen = new Set<number>();
  const start = Math.floor(from.y) * level.width + Math.floor(from.x);
  const stack = [start];
  seen.add(start);
  while (stack.length) {
    const i = stack.pop()!;
    const x = i % level.width;
    const y = Math.floor(i / level.width);
    for (const [nx, ny] of [
      [x + 1, y],
      [x - 1, y],
      [x, y + 1],
      [x, y - 1],
    ]) {
      const ni = ny * level.width + nx;
      const t = level.tiles[ni];
      if (!t || seen.has(ni) || nx < 0 || nx >= level.width) continue;
      const door = t.type === 'door' ? t.door! : null;
      const passable = t.type === 'floor' || door === 'normal' || door === 'secret' || door === 'seal' || (door === 'gate' ? gates.has(ni) : door !== null && keys.has(door));
      if (passable) {
        seen.add(ni);
        stack.push(ni);
      }
    }
  }
  return seen;
}

function solve(level: LevelData, from: { x: number; y: number }, startKeys: DoorKind[], collect: { kind: string; x: number; y: number }[] = []): Set<number> {
  const keys = new Set<DoorKind>(startKeys);
  let gates = new Set<number>();
  let area = reachable(level, from, keys, gates);
  for (;;) {
    const found = collect.filter((s) => area.has(Math.floor(s.y) * level.width + Math.floor(s.x)) && !keys.has(KEY_OF[s.kind]));
    for (const s of found) keys.add(KEY_OF[s.kind]);
    const nextGates = openedGates(level, area);
    if (found.length === 0 && nextGates.size === gates.size) return area;
    gates = nextGates;
    area = reachable(level, from, keys, gates);
  }
}

describe.each(ALL_LEVELS.map((info) => [info.title, info] as const))('%s', (_title, info) => {
  const level = info.load();
  const player = level.spawns.find((s) => s.kind === 'player')!;
  const cellOf = (s: { x: number; y: number }): number => Math.floor(s.y) * level.width + Math.floor(s.x);
  const keySpawns = level.spawns.filter((s) => s.kind in KEY_OF);
  const lockedColors = new Set(level.tiles.filter((t) => t.type === 'door' && t.door && t.door in { red: 1, blue: 1, yellow: 1 }).map((t) => t.door!));
  const exitIdx = level.tiles.findIndex((t) => t.type === 'exit');

  it('has one player start, monsters, a secret and one exit', () => {
    expect(level.spawns.filter((s) => s.kind === 'player')).toHaveLength(1);
    const monsters = level.spawns.filter((s) => ['husk', 'shotgunner', 'fiend', 'brute', 'shade', 'gunner', 'stalker', 'warden', 'hollow', 'gatekeeper', 'sergeant'].includes(s.kind)).length;
    if (info.training) expect(monsters).toBeGreaterThan(0);
    else {
      expect(monsters).toBeGreaterThan(15);
      expect(level.secretCount).toBeGreaterThanOrEqual(1);
    }
    expect(level.tiles.filter((t) => t.type === 'exit')).toHaveLength(1);
  });

  it('never lets a walkable cell touch the void', () => {
    level.tiles.forEach((t, i) => {
      if (t.type === 'void' || t.type === 'wall' || t.type === 'exit') return;
      const x = i % level.width;
      const y = Math.floor(i / level.width);
      for (const [nx, ny] of [
        [x + 1, y],
        [x - 1, y],
        [x, y + 1],
        [x, y - 1],
      ]) {
        const n = level.tiles[ny * level.width + nx];
        expect(n && n.type !== 'void', `cell ${x},${y} leaks`).toBe(true);
      }
    });
  });

  it('starts in a safe room: a door stands between the start and every enemy', () => {
    const start = cellOf(player);
    const area = new Set([start]);
    const stack = [start];
    while (stack.length) {
      const i = stack.pop()!;
      for (const n of [i + 1, i - 1, i + level.width, i - level.width]) {
        if (!area.has(n) && level.tiles[n]?.type === 'floor') {
          area.add(n);
          stack.push(n);
        }
      }
    }
    const kinds = ['husk', 'shotgunner', 'fiend', 'brute', 'shade', 'gunner', 'stalker', 'warden', 'hollow', 'gatekeeper', 'sergeant'];
    const near = level.spawns.filter((s) => kinds.includes(s.kind) && area.has(cellOf(s)));
    expect(near.map((s) => `${s.kind} at ${s.x},${s.y}`)).toEqual([]);
  });

  it('keeps doors away from raised floor, since the marine cannot drop off a ledge', () => {
    level.tiles.forEach((t, i) => {
      if (t.type !== 'door') return;
      const x = i % level.width;
      const y = Math.floor(i / level.width);
      for (const n of [i + 1, i - 1, i + level.width, i - level.width]) {
        expect(level.tiles[n]?.height === 1, `door ${x},${y} touches raised floor`).toBe(false);
      }
    });
  });

  it('puts the exit switch on a north wall that faces a room', () => {
    expect(level.tiles[exitIdx + level.width].type).toBe('floor');
  });

  it('has a key for every locked door, reachable without that door', () => {
    for (const color of lockedColors) {
      const key = keySpawns.find((s) => KEY_OF[s.kind] === color);
      expect(key, `${color} key`).toBeDefined();
      const others = [...lockedColors].filter((c) => c !== color);
      expect(solve(level, player, [...others]).has(cellOf(key!)), `${color} key behind its own door`).toBe(true);
    }
  });

  it('needs the keys to reach the exit, and collecting them in order is enough', () => {
    const exitNeighbours = [exitIdx + level.width];
    if (lockedColors.size > 0) {
      const none = reachable(level, player, new Set());
      expect(exitNeighbours.some((n) => none.has(n))).toBe(false);
    }
    const area = solve(level, player, [], keySpawns);
    expect(exitNeighbours.some((n) => area.has(n))).toBe(true);
  });

  it('places every non-solid spawn and every switch on reachable ground', () => {
    const all = solve(level, player, ['red', 'blue', 'yellow']);
    for (const link of level.switches) expect(all.has((link.at[1] + 1) * level.width + link.at[0]), `switch at ${link.at}`).toBe(true);
    for (const s of level.spawns) {
      if (SOLID_DECOS.includes(s.kind)) continue;
      expect(all.has(cellOf(s)), `${s.kind} at ${s.x},${s.y}`).toBe(true);
    }
  });
});

describe('parseLevel', () => {
  it('only accepts an exit switch on a top wall', () => {
    expect(() => parseLevel('ok', '##E##\n#.P.#\n#.h.#\n#####')).not.toThrow();
    expect(() => parseLevel('side', '#####\n#.P.E\n#.h.#\n#####')).toThrow(/top wall/);
    expect(() => parseLevel('bottom', '#####\n#.h.#\n#.P.#\n##E##')).toThrow(/top wall/);
  });

  it('requires a monster guarding the exit switch, in its room or in front of its door', () => {
    expect(() => parseLevel('none', '##E##\n#.P.#\n#####')).toThrow(/guard/);
    expect(() => parseLevel('far', '##E##\n#.P.#\n#...#\n#...#\n#...#\n#...#\n#...#\n#.b.#\n#####')).toThrow(/guard/);
    expect(() => parseLevel('behind a locked door', '##E##\n#.P.#\n##R##\n#.f.#\n#####')).toThrow(/guard/);
    expect(() => parseLevel('in front of a door', '##E##\n#...#\n##D##\n#.f.#\n#####')).not.toThrow();
    expect(() => parseLevel('guarded', '##E##\n#.P.#\n#...#\n#.g.#\n#####')).not.toThrow();
  });

  it('rejects unknown characters', () => {
    expect(() => parseLevel('bad', '###\n#!#\n###')).toThrow(/Unknown map char/);
  });

  it('copies floor and secret flag from the left neighbour to entity cells', () => {
    const lvl = parseLevel('t', '#####\n#?c.#\n#,h.#\n#####');
    expect(lvl.tiles[1 * 5 + 2].secretId).toBe(0);
    expect(lvl.tiles[2 * 5 + 2].floor).toBe('concrete');
  });

  it('gives every tile of a wide hidden door the wall kind of the wall around it', () => {
    const lvl = parseLevel('t', '%%%%%%%%\n%......%\n%%XXX%%%\n%......%\n%%%%%%%%');
    const kinds = [2, 3, 4].map((x) => lvl.tiles[2 * 8 + x].wall);
    expect(kinds).toEqual(['stone', 'stone', 'stone']);
  });

  it('draws no hidden door in a different wall kind than its neighbours in any level', () => {
    for (const info of ALL_LEVELS) {
      const lvl = info.load();
      lvl.tiles.forEach((t, i) => {
        if (t.door !== 'secret' && t.door !== 'trap') return;
        for (const n of [i + 1, i + lvl.width]) {
          const next = lvl.tiles[n];
          if (next?.door === 'secret' || next?.door === 'trap') expect(next.wall, `${info.title} tile ${i}`).toBe(t.wall);
        }
      });
    }
  });

  it('gives a spawn next to a wall the floor of its other neighbours instead of the default metal', () => {
    const lvl = parseLevel('t', '#####\n#t,,#\n#rrr#\n#####');
    expect(lvl.tiles[1 * 5 + 1].floor).toBe('concrete');
  });

  it('does not copy a hazard floor onto a spawn', () => {
    const lvl = parseLevel('t', '####\n#c=#\n####');
    expect(lvl.tiles[1 * 4 + 1].floor).toBe('metal');
  });

  it('reads d as a secret floor made of rock', () => {
    const lvl = parseLevel('t', '#####\n#dc.#\n#####');
    expect(lvl.tiles[1 * 5 + 1].floor).toBe('rock');
    expect(lvl.tiles[1 * 5 + 1].secretId).toBe(0);
    expect(lvl.tiles[1 * 5 + 2].floor).toBe('rock');
    expect(lvl.tiles[1 * 5 + 2].secretId).toBe(0);
  });

  it('reads colored doors, keycards and shades', () => {
    const lvl = parseLevel('t', '#######\n#PjyBg#\n###Y###');
    expect(lvl.spawns.map((s) => s.kind)).toEqual(['player', 'bluekey', 'yellowkey', 'shade']);
    expect(lvl.tiles[1 * 7 + 4].door).toBe('blue');
    expect(lvl.tiles[2 * 7 + 3].door).toBe('yellow');
  });
});

describe('Key ambush', () => {
  const MAX_ANGLE_OFF_DOOR = (60 * Math.PI) / 180;

  it.each(ALL_LEVELS.filter((info) => info.ambush).map((info) => [info.title, info] as const))('%s: the trap key sits in front of the trap door', (_title, info) => {
    const level = info.load();
    const world = new World(level, 1, DIFFICULTIES[1], undefined, { ambush: info.ambush, alertOnEntry: info.alertOnEntry, watchDoors: info.watchDoors });
    const closet = world.hiddenCloset()!;
    const doors = level.tiles.flatMap((t, i) => (t.door === 'trap' ? [{ x: i % level.width, y: Math.floor(i / level.width) }] : []));
    const isHorizontal = new Set(doors.map((d) => d.y)).size === 1;
    const sides = isHorizontal ? [[0, -1], [0, 1]] : [[-1, 0], [1, 0]];
    const [nx, ny] = sides.find(([dx, dy]) => {
      const i = (doors[0].y + dy) * level.width + doors[0].x + dx;
      return level.tiles[i].type === 'floor' && !closet.cells.has(i);
    })!;
    const centerX = doors.reduce((sum, d) => sum + d.x + 0.5, 0) / doors.length;
    const centerY = doors.reduce((sum, d) => sum + d.y + 0.5, 0) / doors.length;
    const keys = level.spawns.filter((s) => s.kind === `${info.ambush!.key}key`);
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) {
      const toKeyX = key.x - centerX;
      const toKeyY = key.y - centerY;
      const angle = Math.acos((toKeyX * nx + toKeyY * ny) / Math.hypot(toKeyX, toKeyY));
      expect(angle).toBeLessThanOrEqual(MAX_ANGLE_OFF_DOOR);
      expect(world.grid.lineOfFire(key.x, key.y, centerX + nx, centerY + ny)).toBe(true);
    }
  });
});

describe('Exit closet', () => {
  it.each(ALL_LEVELS.filter((info) => info.id >= 1 && info.id <= 11).map((info) => [info.title, info] as const))('%s: the exit switch sits in a 3 by 3 closet with one door in line with it, and an emergency medikit', (_title, info) => {
    const level = info.load();
    const cells = [...exitClosetCells(level)];
    const xs = cells.map((i) => i % level.width);
    const ys = cells.map((i) => Math.floor(i / level.width));
    const exitIndex = level.tiles.findIndex((t) => t.type === 'exit');
    const exitX = exitIndex % level.width;
    expect(Math.max(...xs) - Math.min(...xs) + 1).toBe(3);
    expect(Math.max(...ys) - Math.min(...ys) + 1).toBe(3);
    expect(cells).toHaveLength(9);
    const inside = new Set(cells);
    const at = (s: { x: number; y: number }): number => Math.floor(s.y) * level.width + Math.floor(s.x);
    expect(level.spawns.filter((s) => s.kind in MONSTER_KINDS_FOR_TEST && inside.has(at(s)))).toEqual([]);
    expect(level.spawns.filter((s) => s.kind === 'medkit' && inside.has(at(s)))).toHaveLength(1);
    const doors = [...new Set(cells.flatMap((i) => [i + 1, i - 1, i + level.width, i - level.width]).filter((n) => level.tiles[n].type === 'door'))];
    expect(doors.map((n) => level.tiles[n].door)).toEqual(['normal']);
    expect(doors[0] % level.width).toBe(exitX);
    expect(Math.floor(doors[0] / level.width)).toBe(Math.max(...ys) + 1);
    for (const i of cells) expect(level.tiles[i].height).toBe(0);
  });
});
