import { describe, expect, it } from 'vitest';
import { ARENA, CROSS, arenaFor } from '../src/levels/arena';
import { CROSS_MAP } from '../src/levels/cross.map';
import { ArenaWorld, FRAG_LIMIT, FRAG_LIMITS, RESPAWN_TIME, isFragLimit, spreadStarts, type FragLimit } from '../src/sim/arena';
import { parseLevel } from '../src/sim/level';
import { IDLE_INPUT, type Input } from '../src/sim/world';
import { encode, parseHostMessage } from '../src/net/protocol';
import { MAX_PLAYERS, TEAMS, isSlot, teamOf } from '../src/sim/players';

const STEP = 1 / 60;

function run(w: ArenaWorld, seconds: number, a: Partial<Input> = {}, b: Partial<Input> = {}): void {
  for (let t = 0; t < seconds; t += STEP) {
    const [p0, p1] = w.players;
    w.update(STEP, [
      { ...IDLE_INPUT, aimX: p1.x, aimY: p1.y, ...a },
      { ...IDLE_INPUT, aimX: p0.x, aimY: p0.y, ...b },
    ]);
  }
}

const duel = (): ArenaWorld => new ArenaWorld(parseLevel('duel', '##########\n#P......P#\n##########'), ['Green', 'Blue']);

describe('arena', () => {
  it('loads the arena with a green host and a blue guest on different spawns', () => {
    const w = new ArenaWorld(ARENA.load(), ['Ana', 'Bo']);
    expect(w.spawns.length).toBeGreaterThanOrEqual(2);
    expect(w.players.map((p) => [p.name, p.slot, teamOf(p.slot).id])).toEqual([
      ['Ana', 0, 'green'],
      ['Bo', 1, 'blue'],
    ]);
    expect(w.players[0].x).not.toBe(w.players[1].x);
    expect(w.items.some((i) => i.kind === 'medkit')).toBe(true);
    expect(w.items.some((i) => i.kind === 'stimpack')).toBe(true);
  });

  it('frags a player, scores the killer and respawns the victim away from the killer', () => {
    const w = duel();
    w.players[1].health = 1;
    run(w, 0.5, { fire: true });
    expect(w.players[1].alive).toBe(false);
    expect(w.players[0].frags).toBe(1);
    w.players[0].x = 2.5;
    run(w, RESPAWN_TIME + 0.1);
    expect(w.players[1].alive).toBe(true);
    expect(w.players[1].health).toBe(100);
    expect(w.players[1].x).toBe(8.5);
  });

  it('ends the match at the frag limit', () => {
    const w = duel();
    w.players[0].frags = FRAG_LIMIT - 1;
    w.players[1].health = 1;
    run(w, 0.5, { fire: true });
    expect(w.status).toBe('over');
    expect(w.winner).toBe(0);
  });

  it('lets armor absorb a third of the damage', () => {
    const w = duel();
    w.players[1].armor = 100;
    w.players[0].weapon = 'knife';
    w.players[1].x = 2.4;
    run(w, 0.35, { fire: true });
    const p = w.players[1];
    expect(100 - p.health).toBeGreaterThan(0);
    expect(100 - p.armor).toBe(Math.floor((100 - p.health + (100 - p.armor)) / 3));
  });

  it('brings medical aid back after it is taken', () => {
    const w = new ArenaWorld(parseLevel('aid', '########\n#P.m..P#\n########'), ['A', 'B']);
    w.players[0].health = 50;
    run(w, 0.6, { moveX: 1 });
    expect(w.players[0].health).toBe(75);
    expect(w.items[0].respawn).toBeGreaterThan(0);
    run(w, 16);
    expect(w.items[0].respawn).toBe(0);
  });

  it('copies the host state to the guest through a validated snapshot', () => {
    const host = duel();
    run(host, 0.4, { moveX: 1, fire: true }, { moveX: -1 });
    const raw = encode({ t: 'snap', snap: host.snapshot(host.drainEvents()) });
    const msg = parseHostMessage(raw, host.items.length, host.players.length);
    expect(msg?.t).toBe('snap');
    const guest = duel();
    if (msg?.t === 'snap') guest.applySnapshot(msg.snap);
    expect(guest.players.map((p) => [p.x, p.y, p.health, p.ammo.bullets])).toEqual(host.players.map((p) => [p.x, p.y, p.health, p.ammo.bullets]));
  });
});

describe('player count in one place', () => {
  it('has a team color and sprite for every allowed player', () => {
    expect(TEAMS.length).toBeGreaterThanOrEqual(MAX_PLAYERS);
    for (let slot = 0; slot < MAX_PLAYERS; slot++) {
      expect(teamOf(slot).color).toMatch(/^#[0-9a-f]{6}$/);
      expect(teamOf(slot).tint).toBeGreaterThan(0);
      expect(teamOf(slot).tint).toBeLessThanOrEqual(0xffffff);
    }
    expect(new Set(TEAMS.map((t) => t.tint)).size).toBe(TEAMS.length);
  });

  it('accepts only whole slots inside the match size', () => {
    expect(isSlot(0)).toBe(true);
    expect(isSlot(MAX_PLAYERS - 1)).toBe(true);
    expect(isSlot(MAX_PLAYERS)).toBe(false);
    expect(isSlot(2, 3)).toBe(true);
    expect(isSlot(-1)).toBe(false);
    expect(isSlot(0.5)).toBe(false);
    expect(isSlot('0')).toBe(false);
  });

  it('refuses a match with one player, or more players than starts', () => {
    const map = parseLevel('pair', '######\n#P..P#\n######');
    expect(() => new ArenaWorld(map, ['Solo'])).toThrow();
    expect(() => new ArenaWorld(map, ['A', 'B', 'C'])).toThrow();
  });
});

describe('arena rules with three players', () => {
  const trio = (): ArenaWorld => {
    const w = new ArenaWorld(parseLevel('trio', '##############\n#P....P.....P#\n##############'), ['A', 'B', 'C']);
    for (const p of w.players) p.cooldown = 0;
    return w;
  };
  const idle = (w: ArenaWorld): Input[] => w.players.map((p) => ({ ...IDLE_INPUT, aimX: p.x, aimY: p.y + 1 }));

  it('builds one player per name, each on its own start', () => {
    const w = trio();
    expect(w.players.map((p) => p.slot)).toEqual([0, 1, 2]);
    expect(new Set(w.players.map((p) => p.x)).size).toBe(3);
    expect(w.others(w.players[1]).map((p) => p.slot)).toEqual([0, 2]);
  });

  it('a shot hits the nearest player on the line, not the one behind', () => {
    const w = trio();
    const [a, b, c] = w.players;
    b.x = 6.5;
    c.x = 12.5;
    b.health = 1;
    c.health = 1;
    const inputs = idle(w);
    inputs[0] = { ...inputs[0], aimX: c.x, aimY: c.y, fire: true };
    w.update(STEP, inputs);
    expect(b.alive).toBe(false);
    expect(c.alive).toBe(true);
    expect(a.frags).toBe(1);
  });

  it('respawns away from the nearest living player', () => {
    const w = trio();
    const [a, b, c] = w.players;
    b.x = 6.5;
    c.x = 12.5;
    const starts = [...w.spawns];
    b.health = 1;
    const inputs = idle(w);
    inputs[0] = { ...inputs[0], aimX: b.x, aimY: b.y, fire: true };
    w.update(STEP, inputs);
    expect(b.alive).toBe(false);
    a.x = starts[0].x;
    c.x = starts[0].x + 1;
    for (let t = 0; t < RESPAWN_TIME + 0.2; t += STEP) w.update(STEP, idle(w));
    expect(b.alive).toBe(true);
    expect(b.x).toBe(starts[2].x);
  });

  it('every player scores for themselves, and the first to the limit wins', () => {
    const w = trio();
    const [, b, c] = w.players;
    c.frags = FRAG_LIMIT - 1;
    b.health = 1;
    const inputs = idle(w);
    inputs[2] = { ...inputs[2], aimX: b.x, aimY: b.y, fire: true };
    w.update(STEP, inputs);
    expect(w.status).toBe('over');
    expect(w.winner).toBe(2);
  });

  it('sends every player in the snapshot and copies them to a guest', () => {
    const host = trio();
    const inputs = idle(host);
    inputs[1] = { ...inputs[1], moveX: 1 };
    for (let t = 0; t < 0.3; t += STEP) host.update(STEP, inputs);
    const msg = parseHostMessage(encode({ t: 'snap', snap: host.snapshot(host.drainEvents()) }), host.items.length, 3);
    expect(msg?.t === 'snap' && msg.snap.players).toHaveLength(3);
    const guest = trio();
    if (msg?.t === 'snap') guest.applySnapshot(msg.snap);
    expect(guest.players.map((p) => p.x)).toEqual(host.players.map((p) => p.x));
  });
});

describe('starts', () => {
  it('puts 2 players in opposite corners of The Pit and 4 players in all four', () => {
    const corners = (n: number) => new ArenaWorld(ARENA.load(), Array.from({ length: n }, (_, i) => `P${i}`)).players.map((p) => [p.x, p.y]);
    const two = corners(2);
    expect(Math.abs(two[0][0] - two[1][0])).toBeGreaterThan(30);
    expect(Math.abs(two[0][1] - two[1][1])).toBeGreaterThan(15);
    const four = corners(4);
    expect(new Set(four.map(([x, y]) => `${x < 20}-${y < 12}`)).size).toBe(4);
  });

  it('spreads starts by distance, and keeps the map order for the first', () => {
    const line = [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 10, y: 0 }];
    expect(spreadStarts(line, 2)).toEqual([line[0], line[2]]);
    expect(spreadStarts(line, 3)).toEqual([line[0], line[2], line[1]]);
    expect(spreadStarts(line, 0)).toEqual([]);
  });
});

describe('frag limit setting', () => {
  it('ends the match at the chosen limit', () => {
    for (const limit of FRAG_LIMITS) {
      const w = new ArenaWorld(parseLevel('duel', '##########\n#P......P#\n##########'), ['Green', 'Blue'], 1, limit);
      expect(w.fragLimit).toBe(limit);
      w.players[0].frags = limit - 1;
      w.players[1].health = 1;
      run(w, 0.5, { fire: true });
      expect(w.status).toBe('over');
      expect(w.winner).toBe(0);
    }
  });

  it('keeps 10 as the default and refuses a limit outside the list', () => {
    expect(duel().fragLimit).toBe(FRAG_LIMIT);
    expect(FRAG_LIMIT).toBe(10);
    for (const bad of [0, 1, 3, 12, 2.5, -2]) {
      expect(() => new ArenaWorld(parseLevel('duel', '##########\n#P......P#\n##########'), ['A', 'B'], 1, bad as FragLimit)).toThrow();
      expect(isFragLimit(bad)).toBe(false);
    }
  });
});

describe('a player who leaves', () => {
  const trio = (): ArenaWorld => {
    const w = new ArenaWorld(parseLevel('trio', '##############\n#P....P.....P#\n##############'), ['A', 'B', 'C']);
    for (const p of w.players) p.cooldown = 0;
    return w;
  };
  const idle = (w: ArenaWorld): Input[] => w.players.map((p) => ({ ...IDLE_INPUT, aimX: p.x, aimY: p.y + 1 }));

  it('drops out, keeps the slot and frags, and the match goes on with 2 players', () => {
    const w = trio();
    w.players[1].frags = 3;
    w.removePlayer(1);
    expect(w.status).toBe('playing');
    expect(w.players.map((p) => p.slot)).toEqual([0, 1, 2]);
    expect(w.players[1]).toMatchObject({ left: true, alive: false, frags: 3 });
    expect(w.others(w.players[0]).map((p) => p.slot)).toEqual([2]);
    expect(w.drainEvents()).toContainEqual({ type: 'message', slot: null, text: 'B left the match.' });
  });

  it('cannot be hit, blocks no shot and never respawns', () => {
    const w = trio();
    const [a, b, c] = w.players;
    c.health = 1;
    w.removePlayer(1);
    const inputs = idle(w);
    inputs[0] = { ...inputs[0], aimX: c.x, aimY: c.y, fire: true };
    w.update(STEP, inputs);
    expect(c.alive).toBe(false);
    expect(a.frags).toBe(1);
    for (let t = 0; t < RESPAWN_TIME * 2; t += STEP) w.update(STEP, idle(w));
    expect(b.alive).toBe(false);
    expect(b.left).toBe(true);
  });

  it('ends the match when only one player remains, and that player wins', () => {
    const w = trio();
    w.removePlayer(1);
    w.removePlayer(2);
    expect(w.status).toBe('over');
    expect(w.winner).toBe(0);
  });

  it('is copied to the guest through the snapshot', () => {
    const host = trio();
    host.removePlayer(2);
    const msg = parseHostMessage(encode({ t: 'snap', snap: host.snapshot([]) }), host.items.length, 3);
    const guest = trio();
    if (msg?.t === 'snap') guest.applySnapshot(msg.snap);
    expect(guest.players[2].left).toBe(true);
    expect(guest.others(guest.players[0]).map((p) => p.slot)).toEqual([1]);
  });
});

describe('The Cross', () => {
  const rows = CROSS_MAP.split('\n').filter((r) => r.length > 0);

  it('is used for 3 or 4 players, and The Pit for 2', () => {
    expect(arenaFor(2)).toBe(ARENA);
    expect(arenaFor(3)).toBe(CROSS);
    expect(arenaFor(4)).toBe(CROSS);
  });

  it('is mirrored on both axes, so every corner is the same', () => {
    for (const row of rows) expect(row).toBe([...row].reverse().join(''));
    expect(rows).toEqual([...rows].reverse());
  });

  it('has 4 starts in the corners and one grenade launcher in the center', () => {
    const w = new ArenaWorld(CROSS.load(), ['A', 'B', 'C', 'D']);
    expect(w.spawns).toHaveLength(4);
    expect(new Set(w.players.map((p) => `${p.x < w.grid.width / 2}-${p.y < w.grid.height / 2}`)).size).toBe(4);
    const launchers = w.items.filter((i) => i.kind === 'launcher');
    expect(launchers).toHaveLength(1);
    expect(launchers[0].x).toBe(w.grid.width / 2);
    expect(launchers[0].y).toBe(w.grid.height / 2);
  });

  it('lets every start reach every item', () => {
    const w = new ArenaWorld(CROSS.load(), ['A', 'B']);
    const seen = new Set<number>();
    const start = { x: Math.floor(w.spawns[0].x), y: Math.floor(w.spawns[0].y) };
    const queue = [start];
    seen.add(w.grid.index(start.x, start.y));
    while (queue.length > 0) {
      const { x, y } = queue.pop()!;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx;
        const ny = y + dy;
        const i = w.grid.index(nx, ny);
        if (seen.has(i) || w.grid.tile(nx, ny)?.type !== 'floor' || w.grid.blockers.has(i)) continue;
        seen.add(i);
        queue.push({ x: nx, y: ny });
      }
    }
    for (const it of [...w.items, ...w.spawns]) expect(seen.has(w.grid.index(Math.floor(it.x), Math.floor(it.y)))).toBe(true);
  });
});

describe('the grenade launcher', () => {
  const lane = (): ArenaWorld => {
    const w = new ArenaWorld(parseLevel('lane', '################\n#P............P#\n################'), ['Green', 'Blue']);
    const [a] = w.players;
    a.weapons.add('launcher');
    a.weapon = 'launcher';
    a.ammo.grenades = 4;
    a.cooldown = 0;
    return w;
  };
  const aim = (w: ArenaWorld, x: number, y: number, fire = true): Input[] => [
    { ...IDLE_INPUT, aimX: x, aimY: y, fire },
    { ...IDLE_INPUT, aimX: w.players[0].x, aimY: w.players[0].y },
  ];

  it('throws a grenade that flies, then bursts on the other player with blast damage', () => {
    const w = lane();
    const [a, b] = w.players;
    b.x = a.x + 6;
    w.update(STEP, aim(w, b.x, b.y));
    expect(a.ammo.grenades).toBe(3);
    expect(w.grenades).toHaveLength(1);
    for (let t = 0; t < 1 && w.grenades.length > 0; t += STEP) w.update(STEP, aim(w, b.x, b.y, false));
    expect(w.grenades).toHaveLength(0);
    expect(b.health).toBeLessThan(100 - 60);
    expect(w.drainEvents()).toContainEqual(expect.objectContaining({ type: 'effect', effect: 'explosion' }));
  });

  it('hurts the thrower too, and a self-kill costs a frag instead of giving one', () => {
    const w = lane();
    const [a] = w.players;
    a.frags = 2;
    a.health = 10;
    w.update(STEP, aim(w, a.x - 5, a.y));
    for (let t = 0; t < 1 && w.grenades.length > 0; t += STEP) w.update(STEP, aim(w, a.x - 5, a.y, false));
    expect(a.alive).toBe(false);
    expect(a.frags).toBe(1);
    expect(w.drainEvents()).toContainEqual({ type: 'message', slot: null, text: 'Green blew themselves up.' });
  });

  it('does not hurt through a wall', () => {
    const w = new ArenaWorld(parseLevel('split', '#########\n#P..#..P#\n#########'), ['Green', 'Blue']);
    const [a, b] = w.players;
    a.weapons.add('launcher');
    a.weapon = 'launcher';
    a.ammo.grenades = 1;
    a.cooldown = 0;
    b.x = 5.5;
    w.update(STEP, aim(w, b.x, b.y));
    for (let t = 0; t < 1 && w.grenades.length > 0; t += STEP) w.update(STEP, aim(w, b.x, b.y, false));
    expect(b.health).toBe(100);
  });

  it('is picked up with 4 grenades and comes back after 45 seconds', () => {
    const w = new ArenaWorld(parseLevel('pick', '##########\n#P.L....P#\n##########'), ['Green', 'Blue']);
    const [a] = w.players;
    const item = w.items.find((i) => i.kind === 'launcher')!;
    a.x = item.x;
    a.y = item.y;
    w.update(STEP, aim(w, a.x + 1, a.y, false));
    expect(a.weapons.has('launcher')).toBe(true);
    expect(a.weapon).toBe('launcher');
    expect(a.ammo.grenades).toBe(4);
    expect(item.respawn).toBeCloseTo(45, 0);
  });

  it('removes the grenades of a player who leaves', () => {
    const w = lane();
    w.update(STEP, aim(w, w.players[1].x, w.players[1].y));
    expect(w.grenades).toHaveLength(1);
    w.removePlayer(0);
    expect(w.grenades).toHaveLength(0);
  });

  it('copies grenades in flight and grenade ammo to the guest', () => {
    const host = lane();
    host.update(STEP, aim(host, host.players[1].x, host.players[1].y));
    const msg = parseHostMessage(encode({ t: 'snap', snap: host.snapshot([]) }), host.items.length, 2);
    const guest = lane();
    if (msg?.t === 'snap') guest.applySnapshot(msg.snap);
    expect(guest.grenades.map((g) => [g.id, g.x, g.y])).toEqual(host.grenades.map((g) => [g.id, g.x, g.y]));
    expect(guest.players[0].ammo.grenades).toBe(3);
  });
});

describe('team colors for color blind players', () => {
  const SIMULATE: Record<string, number[][]> = {
    normal: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
    deuteranopia: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
    protanopia: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  };
  const linear = (c: number): number => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4);
  const lab = (tint: number, m: number[][]): number[] => {
    const rgb = [16, 8, 0].map((s) => linear((tint >> s) & 255));
    const [r, g, b] = m.map((row) => Math.min(1, Math.max(0, row[0] * rgb[0] + row[1] * rgb[1] + row[2] * rgb[2])));
    const f = (t: number): number => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
    const [fx, fy, fz] = [(0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.9505, 0.2126 * r + 0.7152 * g + 0.0722 * b, (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.089].map(f);
    return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
  };
  const closest = (m: number[][]): number => {
    let best = Infinity;
    for (let i = 0; i < MAX_PLAYERS; i++) for (let j = i + 1; j < MAX_PLAYERS; j++) best = Math.min(best, Math.hypot(...lab(TEAMS[i].tint, m).map((v, k) => v - lab(TEAMS[j].tint, m)[k])));
    return best;
  };

  it('keeps every pair of team tints apart, also for deuteranopia and protanopia', () => {
    expect(closest(SIMULATE.normal)).toBeGreaterThan(40);
    expect(closest(SIMULATE.deuteranopia)).toBeGreaterThan(25);
    expect(closest(SIMULATE.protanopia)).toBeGreaterThan(25);
  });

  it('uses green, blue, yellow and pink in join order', () => {
    expect(TEAMS.map((t) => t.id)).toEqual(['green', 'blue', 'yellow', 'pink']);
  });
});
