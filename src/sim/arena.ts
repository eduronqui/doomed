import { MARINE } from '../characters';
import { FALLBACK_ORDER, MAX_AMMO, WEAPONS, WEAPON_ORDER, type AmmoType, type WeaponId } from '../weapons';
import { DECO_POSTS, ITEM_NAMES, SOLID_DECOS, type DecoKind, type ItemKind, type KeyColor, type SoundId } from './defs';
import { Grid } from './grid';
import type { LevelData } from './level';
import { Rng } from './rng';
import { angleDiff, clamp, dirFromAngle, dist, rayCircle, type Dir } from './types';
import { HOST_SLOT, MIN_PLAYERS, type Slot } from './players';
import { IDLE_INPUT, type Input } from './world';

export type { Slot } from './players';

export const FRAG_LIMITS = [2, 4, 6, 8, 10] as const;
export type FragLimit = (typeof FRAG_LIMITS)[number];
export const FRAG_LIMIT: FragLimit = 10;

export function isFragLimit(value: unknown): value is FragLimit {
  return (FRAG_LIMITS as readonly unknown[]).includes(value);
}
export const RESPAWN_TIME = 2.5;
const SPAWN_ARMOR = 0;
const SPAWN_BULLETS = 40;
const MELEE_ARC = 0.9;
const PICKUP_REACH = 0.45;
const ITEM_RESPAWN: Partial<Record<ItemKind, number>> = { shotgun: 20, rotary: 30, sphere: 45, armor: 30, launcher: 45 };
const LAUNCHER_GRENADES = 4;
const GRENADE_HIT = 0.15;
export const MAX_GRENADES = 32;
const DEFAULT_RESPAWN = 15;
const WEAPON_PICKUP_AMMO: Record<'shotgun' | 'rotary' | 'launcher', { type: AmmoType; amount: number }> = {
  shotgun: { type: 'shells', amount: 8 },
  rotary: { type: 'bullets', amount: 20 },
  launcher: { type: 'grenades', amount: LAUNCHER_GRENADES },
};
const ARENA_ITEMS: ReadonlySet<ItemKind> = new Set<ItemKind>(['stimpack', 'medkit', 'armor', 'sphere', 'clip', 'shells', 'shotgun', 'rotary', 'launcher']);

/** Picks the first start, then each time the start farthest from the ones already taken, so 2 players begin in opposite corners and 4 in all four. */
export function spreadStarts<T extends { x: number; y: number }>(starts: readonly T[], count: number): T[] {
  const picked: T[] = starts.slice(0, Math.min(1, count));
  while (picked.length < count) {
    const gap = (s: T): number => Math.min(...picked.map((p) => dist(s.x, s.y, p.x, p.y)));
    const free = starts.filter((s) => !picked.includes(s));
    picked.push(free.reduce((best, s) => (gap(s) > gap(best) ? s : best)));
  }
  return picked;
}

export interface ArenaPlayer {
  slot: Slot;
  name: string;
  x: number;
  y: number;
  r: number;
  angle: number;
  dir: Dir;
  health: number;
  armor: number;
  ammo: Record<AmmoType, number>;
  weapons: Set<WeaponId>;
  weapon: WeaponId;
  keys: ReadonlySet<KeyColor>;
  cooldown: number;
  flash: number;
  moving: boolean;
  walkTime: number;
  attackTime: number;
  hurtTime: number;
  alive: boolean;
  respawn: number;
  frags: number;
  left: boolean;
}

export interface ArenaItem {
  id: number;
  kind: ItemKind;
  x: number;
  y: number;
  respawn: number;
}

export interface ArenaGrenade {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  owner: Slot;
  travel: number;
}

export interface ArenaDeco {
  kind: DecoKind;
  x: number;
  y: number;
}

export type ArenaEvent =
  | { type: 'sound'; sound: SoundId; x: number; y: number }
  | { type: 'tracer'; x1: number; y1: number; x2: number; y2: number; slot: Slot }
  | { type: 'damage'; x: number; y: number; amount: number; slot: Slot }
  | { type: 'effect'; effect: ArenaEffect; x: number; y: number }
  | { type: 'message'; slot: Slot | null; text: string };

export type ArenaEffect = 'blood' | 'puff' | 'explosion';

export type ArenaStatus = 'playing' | 'over';

export interface PlayerState {
  x: number;
  y: number;
  angle: number;
  health: number;
  armor: number;
  bullets: number;
  shells: number;
  grenades: number;
  weapons: WeaponId[];
  weapon: WeaponId;
  alive: boolean;
  respawn: number;
  frags: number;
  left: boolean;
  moving: boolean;
  walkTime: number;
  attackTime: number;
  hurtTime: number;
  flash: number;
}

export interface ArenaSnapshot {
  time: number;
  status: ArenaStatus;
  winner: Slot | null;
  players: PlayerState[];
  items: boolean[];
  grenades: { id: number; x: number; y: number }[];
  events: ArenaEvent[];
}

export class ArenaWorld {
  readonly grid: Grid;
  readonly players: readonly ArenaPlayer[];
  readonly items: ArenaItem[] = [];
  readonly decos: ArenaDeco[] = [];
  grenades: ArenaGrenade[] = [];
  private nextGrenade = 1;
  readonly spawns: { x: number; y: number }[];
  readonly revealedRooms = new Set<number>();
  readonly fragLimit: FragLimit;
  status: ArenaStatus = 'playing';
  winner: Slot | null = null;
  time = 0;
  private events: ArenaEvent[] = [];
  private rng: Rng;
  private posts: { x: number; y: number; r: number }[] = [];

  constructor(level: LevelData, names: readonly string[], seed = 1, fragLimit: FragLimit = FRAG_LIMIT) {
    if (!isFragLimit(fragLimit)) throw new Error(`Frag limit ${String(fragLimit)} is not one of ${FRAG_LIMITS.join(', ')}`);
    this.fragLimit = fragLimit;
    this.grid = new Grid(level);
    this.rng = new Rng(seed);
    this.spawns = level.spawns.filter((s) => s.kind === 'player').map((s) => ({ x: s.x, y: s.y }));
    if (names.length < MIN_PLAYERS) throw new Error(`A match needs at least ${MIN_PLAYERS} players`);
    if (this.spawns.length < names.length) throw new Error(`Arena ${level.name} needs at least ${names.length} player starts`);
    let id = 1;
    for (const s of level.spawns) {
      if (s.kind in ITEM_NAMES && ARENA_ITEMS.has(s.kind as ItemKind)) this.items.push({ id: id++, kind: s.kind as ItemKind, x: s.x, y: s.y, respawn: 0 });
      else if (s.kind === 'lamp' || s.kind === 'crate' || s.kind === 'brazier' || s.kind === 'gore' || s.kind === 'body') {
        const kind = s.kind;
        this.decos.push({ kind, x: s.x, y: s.y });
        const cell = this.grid.index(Math.floor(s.x), Math.floor(s.y));
        if (SOLID_DECOS.has(kind)) this.grid.blockers.add(cell);
        if (kind === 'crate') this.grid.shotBlockers.add(cell);
        const postRadius = DECO_POSTS.get(kind);
        if (postRadius !== undefined) this.posts.push({ x: s.x, y: s.y, r: postRadius });
      }
    }
    for (let r = 0; r < this.grid.rooms.length; r++) if (this.grid.rooms[r] >= 0) this.revealedRooms.add(this.grid.rooms[r]);
    const starts = spreadStarts(this.spawns, names.length);
    this.players = names.map((name, slot) => this.makePlayer(slot, name, starts[slot]));
  }

  private makePlayer(slot: Slot, name: string, at: { x: number; y: number }): ArenaPlayer {
    const p: ArenaPlayer = {
      slot,
      name,
      x: at.x,
      y: at.y,
      r: MARINE.radius,
      angle: 0,
      dir: 's',
      health: 0,
      armor: 0,
      ammo: { bullets: 0, shells: 0, grenades: 0, fuel: 0, cells: 0 },
      weapons: new Set(),
      weapon: 'pistol',
      keys: new Set(),
      cooldown: 0,
      flash: 0,
      moving: false,
      walkTime: 0,
      attackTime: 0,
      hurtTime: 0,
      alive: true,
      respawn: 0,
      frags: 0,
      left: false,
    };
    this.resetLoadout(p);
    return p;
  }

  private resetLoadout(p: ArenaPlayer): void {
    p.health = 100;
    p.armor = SPAWN_ARMOR;
    p.ammo = { bullets: SPAWN_BULLETS, shells: 0, grenades: 0, fuel: 0, cells: 0 };
    p.weapons = new Set<WeaponId>(['knife', 'pistol']);
    p.weapon = 'pistol';
    p.cooldown = 0.3;
    p.hurtTime = 0;
    p.alive = true;
  }

  isRevealedAt(): boolean {
    return true;
  }

  hiddenCloset(): null {
    return null;
  }

  snapshot(events: ArenaEvent[]): ArenaSnapshot {
    const state = (p: ArenaPlayer): PlayerState => ({
      x: p.x,
      y: p.y,
      angle: p.angle,
      health: p.health,
      armor: p.armor,
      bullets: p.ammo.bullets,
      shells: p.ammo.shells,
      grenades: p.ammo.grenades,
      weapons: [...p.weapons],
      weapon: p.weapon,
      alive: p.alive,
      respawn: p.respawn,
      frags: p.frags,
      left: p.left,
      moving: p.moving,
      walkTime: p.walkTime,
      attackTime: p.attackTime,
      hurtTime: p.hurtTime,
      flash: p.flash,
    });
    return {
      time: this.time,
      status: this.status,
      winner: this.winner,
      players: this.players.map(state),
      items: this.items.map((i) => i.respawn === 0),
      grenades: this.grenades.map((g) => ({ id: g.id, x: g.x, y: g.y })),
      events,
    };
  }

  applySnapshot(snap: ArenaSnapshot): void {
    this.time = snap.time;
    this.status = snap.status;
    this.winner = snap.winner;
    snap.players.forEach((s, i) => {
      const p = this.players[i];
      if (!p) return;
      Object.assign(p, {
        x: s.x,
        y: s.y,
        angle: s.angle,
        dir: dirFromAngle(s.angle),
        health: s.health,
        armor: s.armor,
        ammo: { ...p.ammo, bullets: s.bullets, shells: s.shells, grenades: s.grenades },
        weapons: new Set(s.weapons),
        weapon: s.weapon,
        alive: s.alive,
        respawn: s.respawn,
        frags: s.frags,
        left: s.left,
        moving: s.moving,
        walkTime: s.walkTime,
        attackTime: s.attackTime,
        hurtTime: s.hurtTime,
        flash: s.flash,
      });
    });
    snap.items.forEach((present, i) => {
      this.items[i].respawn = present ? 0 : 1;
    });
    this.grenades = snap.grenades.map((g) => ({ ...g, vx: 0, vy: 0, owner: HOST_SLOT, travel: 0 }));
  }

  drainEvents(): ArenaEvent[] {
    const out = this.events;
    this.events = [];
    return out;
  }

  update(dt: number, inputs: readonly Input[]): void {
    if (this.status !== 'playing') return;
    this.time += dt;
    for (const item of this.items) if (item.respawn > 0) item.respawn = Math.max(0, item.respawn - dt);
    for (const p of this.players) if (!p.left) this.updatePlayer(p, dt, inputs[p.slot] ?? IDLE_INPUT);
    this.updateGrenades(dt);
  }

  /** Grenades fly over crates, burst on a wall, on a player other than the thrower, or at the end of their range. */
  private updateGrenades(dt: number): void {
    const spec = WEAPONS.launcher.projectile!;
    for (const g of [...this.grenades]) {
      if (this.status !== 'playing') return;
      g.x += g.vx * dt;
      g.y += g.vy * dt;
      g.travel += spec.speed * dt;
      if (this.grid.isOpaque(Math.floor(g.x), Math.floor(g.y))) {
        g.x -= g.vx * dt;
        g.y -= g.vy * dt;
        this.detonate(g, null);
        continue;
      }
      const hit = this.players.find((o) => o.slot !== g.owner && o.alive && dist(g.x, g.y, o.x, o.y) < o.r + GRENADE_HIT);
      if (hit) this.detonate(g, hit);
      else if (g.travel >= WEAPONS.launcher.range) this.detonate(g, null);
    }
  }

  private detonate(g: ArenaGrenade, hit: ArenaPlayer | null): void {
    this.grenades = this.grenades.filter((o) => o !== g);
    const thrower = this.players[g.owner];
    if (hit) this.damage(hit, this.rng.int(WEAPONS.launcher.damage[0], WEAPONS.launcher.damage[1]), thrower);
    const blast = WEAPONS.launcher.projectile!.blast!;
    this.effect('explosion', g.x, g.y);
    this.sound('explode', g.x, g.y);
    for (const p of this.players) {
      if (!p.alive) continue;
      const d = dist(g.x, g.y, p.x, p.y);
      if (d >= blast.radius || !this.grid.lineOfFire(g.x, g.y, p.x, p.y)) continue;
      const amount = Math.round(blast.damage * (1 - d / blast.radius));
      if (amount > 0) this.damage(p, amount, thrower);
    }
  }

  /** A player who leaves keeps their slot and frags for the final score, but is out of play. With fewer than 2 players left, the last one wins. */
  removePlayer(slot: Slot): void {
    const p = this.players[slot];
    if (!p || p.left) return;
    p.left = true;
    p.alive = false;
    this.grenades = this.grenades.filter((g) => g.owner !== slot);
    p.moving = false;
    p.flash = 0;
    this.message(null, `${p.name} left the match.`);
    if (this.status !== 'playing') return;
    const remaining = this.players.filter((o) => !o.left);
    if (remaining.length >= MIN_PLAYERS) return;
    this.status = 'over';
    this.winner = remaining[0]?.slot ?? null;
    if (remaining[0]) this.message(null, `${remaining[0].name} wins!`);
  }

  private updatePlayer(p: ArenaPlayer, dt: number, input: Input): void {
    p.flash = Math.max(0, p.flash - dt);
    p.attackTime = Math.max(0, p.attackTime - dt);
    p.hurtTime = Math.max(0, p.hurtTime - dt);
    if (!p.alive) {
      p.respawn -= dt;
      if (p.respawn <= 0) this.respawnPlayer(p);
      return;
    }
    p.cooldown -= dt;
    if (input.weaponSlot !== null) {
      const w = WEAPON_ORDER.find((id) => WEAPONS[id].slot === input.weaponSlot);
      if (w && p.weapons.has(w)) p.weapon = w;
    }
    if (input.cycleWeapon !== 0) this.cycleWeapon(p, input.cycleWeapon);

    const len = Math.hypot(input.moveX, input.moveY);
    p.moving = len > 0.01;
    if (p.moving) {
      const mx = (input.moveX / Math.max(1, len)) * MARINE.speed * dt;
      const my = (input.moveY / Math.max(1, len)) * MARINE.speed * dt;
      const res = this.grid.move(p.x, p.y, p.r, mx, my);
      p.x = res.x;
      p.y = res.y;
      p.walkTime += dt;
      this.pushOut(p);
    }
    p.angle = Math.atan2(input.aimY - p.y, input.aimX - p.x);
    p.dir = dirFromAngle(p.angle);

    for (const item of this.items) {
      if (item.respawn === 0 && dist(item.x, item.y, p.x, p.y) < p.r + PICKUP_REACH) this.tryPickup(p, item);
    }
    if (input.fire && p.cooldown <= 0) this.fire(p);
  }

  others(p: ArenaPlayer): ArenaPlayer[] {
    return this.players.filter((o) => o !== p && !o.left);
  }

  nearestOther(p: ArenaPlayer, x = p.x, y = p.y): ArenaPlayer | null {
    const living = this.others(p).filter((o) => o.alive);
    const pool = living.length > 0 ? living : this.others(p);
    let best: ArenaPlayer | null = null;
    for (const o of pool) if (!best || dist(x, y, o.x, o.y) < dist(x, y, best.x, best.y)) best = o;
    return best;
  }

  private pushOut(p: ArenaPlayer): void {
    const solids = [...this.posts, ...this.others(p).filter((o) => o.alive)];
    for (const o of solids) {
      const dx = p.x - o.x;
      const dy = p.y - o.y;
      const d = Math.hypot(dx, dy);
      const min = p.r + o.r;
      if (d >= min) continue;
      const nx = d > 1e-6 ? dx / d : 1;
      const ny = d > 1e-6 ? dy / d : 0;
      const push = clamp(min - d, 0, 0.3);
      const res = this.grid.move(p.x, p.y, p.r, nx * push, ny * push);
      p.x = res.x;
      p.y = res.y;
    }
  }

  private cycleWeapon(p: ArenaPlayer, dir: number): void {
    const owned = WEAPON_ORDER.filter((w) => p.weapons.has(w));
    const i = owned.indexOf(p.weapon);
    p.weapon = owned[(i + Math.sign(dir) + owned.length) % owned.length];
  }

  private hasAmmo(p: ArenaPlayer, w: WeaponId): boolean {
    const type = WEAPONS[w].ammo;
    return type === null || p.ammo[type] > 0;
  }

  private fire(p: ArenaPlayer): void {
    if (!this.hasAmmo(p, p.weapon)) {
      p.weapon = FALLBACK_ORDER.find((w) => p.weapons.has(w) && this.hasAmmo(p, w)) ?? 'knife';
      p.cooldown = 0.2;
      return;
    }
    const w = WEAPONS[p.weapon];
    p.cooldown = w.cooldown;
    p.attackTime = 0.15;
    if (w.ammo) p.ammo[w.ammo]--;
    this.sound(w.sound, p.x, p.y);
    const targets = this.others(p).filter((o) => o.alive);
    if (w.kind === 'projectile') {
      if (this.grenades.length >= MAX_GRENADES) return;
      const a = p.angle + this.rng.range(-w.spread, w.spread);
      const speed = w.projectile!.speed;
      this.grenades.push({ id: this.nextGrenade++, x: p.x + Math.cos(a) * 0.5, y: p.y + Math.sin(a) * 0.5, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, owner: p.slot, travel: 0 });
      return;
    }
    if (w.ammo === null) {
      const reach = (o: ArenaPlayer): number => dist(p.x, p.y, o.x, o.y) - o.r;
      const inReach = targets.filter(
        (o) => reach(o) <= w.range && Math.abs(angleDiff(Math.atan2(o.y - p.y, o.x - p.x), p.angle)) < MELEE_ARC && this.grid.lineOfSight(p.x, p.y, o.x, o.y),
      );
      const victim = inReach.sort((a, b) => reach(a) - reach(b))[0];
      if (victim) {
        this.effect('blood', victim.x, victim.y);
        this.damage(victim, this.rng.int(w.damage[0], w.damage[1]), p);
      }
      return;
    }
    p.flash = 0.06;
    const totals = new Map<ArenaPlayer, number>();
    for (let i = 0; i < w.pellets; i++) {
      const a = p.angle + this.rng.range(-w.spread, w.spread);
      const dx = Math.cos(a);
      const dy = Math.sin(a);
      const wall = this.grid.raycast(p.x, p.y, dx, dy, w.range);
      let victim: ArenaPlayer | null = null;
      let end = wall.dist;
      for (const o of targets) {
        const t = rayCircle(p.x, p.y, dx, dy, o.x, o.y, o.r);
        if (t >= 0 && t < end) {
          end = t;
          victim = o;
        }
      }
      const ex = p.x + dx * end;
      const ey = p.y + dy * end;
      this.events.push({ type: 'tracer', x1: p.x + dx * 0.4, y1: p.y + dy * 0.4, x2: ex, y2: ey, slot: p.slot });
      if (victim) {
        totals.set(victim, (totals.get(victim) ?? 0) + this.rng.int(w.damage[0], w.damage[1]));
        this.effect('blood', ex, ey);
      } else if (wall.hit) this.effect('puff', ex, ey);
    }
    for (const [victim, total] of totals) this.damage(victim, total, p);
  }

  private damage(target: ArenaPlayer, amount: number, attacker: ArenaPlayer): void {
    if (!target.alive) return;
    let taken = amount;
    if (target.armor > 0) {
      const saved = Math.min(target.armor, Math.floor(amount / 3));
      target.armor -= saved;
      taken -= saved;
    }
    target.health -= taken;
    target.hurtTime = 0.35;
    this.events.push({ type: 'damage', x: target.x, y: target.y, amount: taken, slot: target.slot });
    if (target.health > 0) {
      this.sound('playerPain', target.x, target.y);
      return;
    }
    target.health = 0;
    target.alive = false;
    target.respawn = RESPAWN_TIME;
    target.moving = false;
    this.sound('playerDeath', target.x, target.y);
    if (attacker === target) {
      target.frags = Math.max(0, target.frags - 1);
      this.message(null, `${target.name} blew themselves up.`);
      return;
    }
    attacker.frags++;
    this.message(null, `${attacker.name} fragged ${target.name}.`);
    if (attacker.frags >= this.fragLimit) {
      this.status = 'over';
      this.winner = attacker.slot;
      this.message(null, `${attacker.name} wins!`);
    }
  }

  private respawnPlayer(p: ArenaPlayer): void {
    const room = (s: { x: number; y: number }): number => {
      const near = this.nearestOther(p, s.x, s.y);
      return near ? dist(s.x, s.y, near.x, near.y) : 0;
    };
    const spot = [...this.spawns].sort((a, b) => room(b) - room(a))[0];
    p.x = spot.x;
    p.y = spot.y;
    this.resetLoadout(p);
    this.sound('powerup', p.x, p.y);
  }

  private tryPickup(p: ArenaPlayer, item: ArenaItem): void {
    switch (item.kind) {
      case 'stimpack':
      case 'medkit':
        if (p.health >= 100) return;
        p.health = Math.min(100, p.health + (item.kind === 'stimpack' ? 10 : 25));
        break;
      case 'sphere':
        p.health = Math.min(200, p.health + 100);
        break;
      case 'armor':
        if (p.armor >= 100) return;
        p.armor = 100;
        break;
      case 'clip':
        if (!this.giveAmmo(p, 'bullets', 10)) return;
        break;
      case 'shells':
        if (!this.giveAmmo(p, 'shells', 8)) return;
        break;
      case 'shotgun':
      case 'rotary':
      case 'launcher': {
        const isNew = !p.weapons.has(item.kind);
        const gave = this.giveAmmo(p, WEAPON_PICKUP_AMMO[item.kind].type, WEAPON_PICKUP_AMMO[item.kind].amount);
        if (!isNew && !gave) return;
        p.weapons.add(item.kind);
        if (isNew) p.weapon = item.kind;
        break;
      }
      default:
        return;
    }
    item.respawn = ITEM_RESPAWN[item.kind] ?? DEFAULT_RESPAWN;
    this.sound(item.kind in WEAPON_PICKUP_AMMO ? 'weapon' : item.kind === 'sphere' ? 'powerup' : 'pickup', item.x, item.y);
    this.message(p.slot, `You picked up ${ITEM_NAMES[item.kind]}.`);
  }

  private giveAmmo(p: ArenaPlayer, type: AmmoType, amount: number): boolean {
    if (p.ammo[type] >= MAX_AMMO[type]) return false;
    p.ammo[type] = Math.min(MAX_AMMO[type], p.ammo[type] + amount);
    return true;
  }

  private sound(sound: SoundId, x: number, y: number): void {
    this.events.push({ type: 'sound', sound, x, y });
  }

  private effect(effect: ArenaEffect, x: number, y: number): void {
    this.events.push({ type: 'effect', effect, x, y });
  }

  private message(slot: Slot | null, text: string): void {
    this.events.push({ type: 'message', slot, text });
  }
}
