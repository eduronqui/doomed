import Phaser from 'phaser';
import { arenaFor, type ArenaDef } from '../levels/arena';
import { ArenaWorld, type ArenaEffect, type ArenaEvent, type ArenaPlayer, type FragLimit } from '../sim/arena';
import { HOST_SLOT, teamOf, type Slot } from '../sim/players';
import { IDLE_INPUT, type Input } from '../sim/world';
import { dist } from '../sim/types';
import { encode, parseClientMessage, parseHostMessage } from '../net/protocol';
import type { Link } from '../net/peer';
import type { HudView } from '../ui/hud';
import { ACTOR_FOOT, CORPSE_DEPTH, FLOOR_DEPTH, GUN_HEIGHT_PX, NAME_DEPTH, OVERLAY_DEPTH, VIEW_H, VIEW_W, ZOOM, hash, type GameDeps } from './GameScene';
import { TILE, WALL_HEIGHT } from './art/tiles';
import { ATLAS, FLOOR_VARIANTS, WALL_VARIANTS, key } from './atlas';
import { Lighting, type Light } from './lighting';

export type Role = 'host' | 'guest';

/** The host holds one link per guest slot. A guest holds one link, under the host's slot. */
export interface ArenaInit {
  deps: GameDeps;
  role: Role;
  names: string[];
  local: Slot;
  fragLimit: FragLimit;
  links: ReadonlyMap<Slot, Link>;
}

const SNAPSHOT_EVERY = 0.05;
const INPUT_EVERY = 1 / 30;
const MAX_PENDING_EVENTS = 200;
const RATE_WINDOW = 1;
const RATE_SOFT = 120;
const RATE_HARD = 600;
const FX_FRAMES: Record<ArenaEffect, number> = { blood: 3, puff: 3, explosion: 4 };
const FX_TIME: Record<ArenaEffect, number> = { blood: 0.065, puff: 0.065, explosion: 0.09 };

const HURT_TINT = 0xff9090;
const OWN_TRACER = 0xfff0a0;
const INPUT_STALE = 0.25;
const BACKGROUND_TICK_MS = (SNAPSHOT_EVERY * 1000) / 2;
const LEFT_COLOR = '#6f6a62';
const LAYER_GAP = 0.01;

interface MarineView {
  sprite: Phaser.GameObjects.Image;
  team: Phaser.GameObjects.Image;
  label: Phaser.GameObjects.Text;
  muzzle: Phaser.GameObjects.Image;
}

export function multiplyColor(a: number, b: number): number {
  const ch = (shift: number): number => Math.round((((a >> shift) & 0xff) * ((b >> shift) & 0xff)) / 255);
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}

export function scoreLine(players: readonly { name: string; frags: number }[]): string {
  if (players.length === 2) return `${players[0].name} ${players[0].frags} : ${players[1].frags} ${players[1].name}`;
  return [...players]
    .sort((a, b) => b.frags - a.frags)
    .map((p) => `${p.name} ${p.frags}`)
    .join(', ');
}

export class ArenaScene extends Phaser.Scene {
  private deps!: GameDeps;
  private links = new Map<Slot, Link>();
  private role: Role = 'host';
  private names: string[] = [];
  private fragLimit!: FragLimit;
  private world!: ArenaWorld;
  private local: Slot = HOST_SLOT;
  private views: MarineView[] = [];
  private itemViews: Phaser.GameObjects.Image[] = [];
  private fx: { sprite: Phaser.GameObjects.Image; name: ArenaEffect; age: number }[] = [];
  private grenadeViews = new Map<number, Phaser.GameObjects.Image>();
  private arena!: ArenaDef;
  private tracers: { x1: number; y1: number; x2: number; y2: number; age: number; slot: Slot }[] = [];
  private staticLights: Light[] = [];
  private gfx!: Phaser.GameObjects.Graphics;
  private lighting!: Lighting;
  private keys!: Record<string, Phaser.Input.Keyboard.Key>;
  private firing = false;
  private wheel = 0;
  private slotQueued: number | null = null;
  private remoteInputs: Input[] = [];
  private inputAt: number[] = [];
  private touchAim = 0;
  private ticker: Worker | null = null;
  private lastTick = 0;
  private outgoing: Input = IDLE_INPUT;
  private pending: ArenaEvent[] = [];
  private sendTimer = 0;
  private rates = new Map<Slot, { window: number; count: number }>();
  private ended = false;
  private menuOpen = false;

  constructor() {
    super('arena');
  }

  init(data: ArenaInit): void {
    this.deps = data.deps;
    this.links = new Map(data.links);
    this.role = data.role;
    this.names = data.names;
    this.fragLimit = data.fragLimit;
    this.local = data.local;
  }

  create(): void {
    this.arena = arenaFor(this.names.length);
    this.world = new ArenaWorld(this.arena.load(), this.names, (Date.now() & 0xffff) + 1, this.fragLimit);
    this.grenadeViews = new Map();
    this.rates = new Map();
    this.views = [];
    this.itemViews = [];
    this.fx = [];
    this.tracers = [];
    this.staticLights = [];
    this.pending = [];
    this.ended = false;
    this.menuOpen = false;
    this.remoteInputs = [];
    this.inputAt = [];
    this.outgoing = IDLE_INPUT;

    this.buildMap();
    for (const p of this.world.players) this.views.push(this.makeMarine(p));
    for (const it of this.world.items) this.itemViews.push(this.add.image(it.x * TILE, it.y * TILE - 4, ATLAS, key.item(it.kind)).setDepth(it.y * TILE));
    this.gfx = this.add.graphics().setDepth(OVERLAY_DEPTH - 10);
    this.lighting = new Lighting(this, VIEW_W / ZOOM, VIEW_H / ZOOM, this.arena.darkness, OVERLAY_DEPTH);

    const cam = this.cameras.main;
    cam.setZoom(ZOOM);
    cam.setBackgroundColor('#000000');
    cam.setBounds(-TILE * 2, -TILE * 2, this.world.grid.width * TILE + TILE * 4, this.world.grid.height * TILE + TILE * 4);
    cam.startFollow(this.views[this.local].sprite, true, 0.18, 0.18, 0, 14);
    cam.roundPixels = true;

    this.setupInput();
    this.deps.hud.reset(this.world, this.arena.title);
    this.deps.hud.setTip(null, null);
    this.updateScore();
    this.deps.music.play(this.arena.music);
    this.deps.hud.message(`${this.names.map((n, slot) => `${n} (${teamOf(slot).id})`).join(', ')}. First to ${this.world.fragLimit} frags wins.`, 'info', 0);

    if (import.meta.env.DEV) (window as unknown as { __arena: unknown }).__arena = { world: this.world, scene: this };
    for (const [slot, link] of this.links) {
      link.onMessage = (raw) => (this.role === 'host' ? this.onClientMessage(slot, raw) : this.onHostMessage(raw));
      link.onClose = () => (this.role === 'host' ? this.guestLeft(slot) : this.connectionLost());
    }
    this.deps.touch.setButtonLabel('Menu');
    this.deps.touch.showUse(null);
    const escAction = document.getElementById('esc-action');
    if (escAction) escAction.textContent = 'menu';
    const onVisibility = (): void => this.runHidden(document.hidden);
    document.addEventListener('visibilitychange', onVisibility);
    this.events.once('shutdown', () => {
      document.removeEventListener('visibilitychange', onVisibility);
      this.ticker?.terminate();
      this.ticker = null;
      for (const link of this.links.values()) {
        link.onMessage = () => undefined;
        link.onClose = () => undefined;
      }
    });
  }

  // ---------- map ----------

  private buildMap(): void {
    const g = this.world.grid;
    if (this.textures.exists('arena_floor')) this.textures.remove('arena_floor');
    const tex = this.textures.createCanvas('arena_floor', g.width * TILE, g.height * TILE)!;
    const ctx = tex.context;
    ctx.imageSmoothingEnabled = false;
    const isWall = (x: number, y: number): boolean => {
      const t = g.tile(x, y);
      return !t || t.type !== 'floor';
    };
    for (let y = 0; y < g.height; y++) {
      for (let x = 0; x < g.width; x++) {
        const t = g.tiles[g.index(x, y)];
        if (t.type === 'floor') {
          const variant = hash(x, y) < 700 ? 0 : hash(x, y) % FLOOR_VARIANTS;
          const fr = this.textures.getFrame(ATLAS, key.floor(t.floor, variant));
          ctx.drawImage(fr.source.image as CanvasImageSource, fr.cutX, fr.cutY, TILE, TILE, x * TILE, y * TILE, TILE, TILE);
          ctx.fillStyle = 'rgba(0,0,0,0.28)';
          if (isWall(x, y - 1)) ctx.fillRect(x * TILE, y * TILE, TILE, 7);
          if (isWall(x - 1, y)) ctx.fillRect(x * TILE, y * TILE, 5, TILE);
        } else if (t.type === 'wall') {
          const open = [-1, 0, 1].some((dy) => [-1, 0, 1].some((dx) => g.tile(x + dx, y + dy)?.type === 'floor'));
          if (!open) continue;
          const below = g.tile(x, y + 1);
          const variant = !below || below.type !== 'floor' || hash(x, y) < 600 ? 0 : 1 + (hash(x, y) % (WALL_VARIANTS[t.wall] - 1));
          this.add.image(x * TILE, y * TILE - WALL_HEIGHT, ATLAS, key.wall(t.wall, variant)).setOrigin(0).setDepth((y + 1) * TILE);
        }
      }
    }
    tex.refresh();
    this.add.image(0, 0, 'arena_floor').setOrigin(0).setDepth(FLOOR_DEPTH);
    for (const d of this.world.decos) {
      const cx = d.x * TILE;
      const bottom = Math.floor(d.y) * TILE + TILE;
      if (d.kind === 'lamp') {
        this.add.image(cx, bottom - 2, ATLAS, key.deco('lamp', 0)).setOrigin(0.5, 1).setDepth((d.y + ACTOR_FOOT) * TILE);
        this.staticLights.push({ x: d.x, y: d.y - 0.3, r: 4.6, a: 0.92, color: [170, 225, 255], glow: 0.1 });
      } else if (d.kind === 'crate') this.add.image(cx, bottom, ATLAS, key.deco('crate', 0)).setOrigin(0.5, 1).setDepth(bottom);
    }
  }

  private makeMarine(p: ArenaPlayer): MarineView {
    const sprite = this.add.image(p.x * TILE, (p.y + ACTOR_FOOT) * TILE, ATLAS, key.marineLayer('base', 'pistol', 's', 0)).setOrigin(0.5, 30 / 32);
    const team = this.add.image(sprite.x, sprite.y, ATLAS, key.marineLayer('team', 'pistol', 's', 0)).setOrigin(0.5, 30 / 32).setTint(teamOf(p.slot).tint);
    const label = this.add
      .text(0, 0, p.name, {
        fontFamily: 'Verdana, Tahoma, sans-serif',
        fontSize: '9px',
        fontStyle: 'bold',
        color: teamOf(p.slot).color,
        stroke: '#000000',
        strokeThickness: 2,
        resolution: 2,
      })
      .setOrigin(0.5, 1)
      .setDepth(NAME_DEPTH);
    const muzzle = this.add.image(0, 0, ATLAS, key.fx('muzzle', 0)).setVisible(false).setBlendMode(Phaser.BlendModes.ADD);
    return { sprite, team, label, muzzle };
  }

  // ---------- input ----------

  private setupInput(): void {
    const kb = this.input.keyboard!;
    kb.enabled = true;
    this.keys = kb.addKeys('W,A,S,D,UP,DOWN,LEFT,RIGHT,SPACE,ONE,TWO,THREE,FOUR,FIVE,Q,M,N,ESC') as Record<string, Phaser.Input.Keyboard.Key>;
    kb.addCapture('SPACE,UP,DOWN,LEFT,RIGHT');
    this.input.mouse?.disableContextMenu();
    this.input.on('pointerdown', (ptr: Phaser.Input.Pointer) => {
      if (ptr.leftButtonDown()) this.firing = true;
    });
    this.input.on('pointerup', () => (this.firing = false));
    this.input.on('gameout', () => (this.firing = false));
    this.input.on('wheel', (_p: unknown, _o: unknown, _dx: number, dy: number) => (this.wheel += Math.sign(dy)));
    this.keys.ONE.on('down', () => (this.slotQueued = 1));
    this.keys.TWO.on('down', () => (this.slotQueued = 2));
    this.keys.THREE.on('down', () => (this.slotQueued = 3));
    this.keys.FOUR.on('down', () => (this.slotQueued = 4));
    this.keys.FIVE.on('down', () => (this.slotQueued = 5));
    this.keys.Q.on('down', () => (this.wheel += 1));
    this.keys.M.on('down', () => this.deps.sfx.toggleMute());
    this.keys.N.on('down', () => this.deps.music.toggle());
    this.keys.ESC.on('down', () => this.openMenu());
    this.deps.hud.onWeaponTap = (slot) => {
      if (slot === 'next') this.wheel += 1;
      else this.slotQueued = slot;
    };
  }

  /** Keyboard and mouse, or the touch sticks: the left stick moves, the right stick aims and fires. On touch the aim follows the right stick, or the walking direction when it is released. */
  private readInput(): Input {
    const k = this.keys;
    const touch = this.deps.touch;
    const blocked = this.menuOpen || this.ended || touch.isBlocked;
    const sticks = touch.isEnabled ? touch.read() : null;
    const moveX = blocked ? 0 : (k.D.isDown || k.RIGHT.isDown ? 1 : 0) - (k.A.isDown || k.LEFT.isDown ? 1 : 0) || (sticks?.moveX ?? 0);
    const moveY = blocked ? 0 : (k.S.isDown || k.DOWN.isDown ? 1 : 0) - (k.W.isDown || k.UP.isDown ? 1 : 0) || (sticks?.moveY ?? 0);
    const me = this.world.players[this.local];
    let aimX: number;
    let aimY: number;
    if (sticks) {
      if (sticks.isAiming) this.touchAim = sticks.aimAngle;
      else if (moveX !== 0 || moveY !== 0) this.touchAim = Math.atan2(moveY, moveX);
      aimX = me.x + Math.cos(this.touchAim);
      aimY = me.y + Math.sin(this.touchAim);
    } else {
      const ptr = this.input.activePointer;
      const wp = this.cameras.main.getWorldPoint(ptr.x, ptr.y);
      aimX = wp.x / TILE;
      aimY = (wp.y + GUN_HEIGHT_PX) / TILE;
    }
    const ptr = this.input.activePointer;
    const input: Input = {
      ...IDLE_INPUT,
      moveX,
      moveY,
      aimX,
      aimY,
      fire: !blocked && ((!sticks && this.firing && ptr.leftButtonDown()) || k.SPACE.isDown || (sticks?.isFiring ?? false)),
      weaponSlot: this.slotQueued,
      cycleWeapon: Math.sign(this.wheel),
    };
    this.slotQueued = null;
    this.wheel = 0;
    return input;
  }

  // ---------- network ----------

  /** Each guest has its own message budget. A guest who floods loses only its own link. */
  private onClientMessage(slot: Slot, raw: string): void {
    const now = this.time.now / 1000;
    let rate = this.rates.get(slot);
    if (!rate || now - rate.window > RATE_WINDOW) {
      rate = { window: now, count: 0 };
      this.rates.set(slot, rate);
    }
    rate.count++;
    if (rate.count > RATE_HARD) {
      this.links.get(slot)?.close();
      return;
    }
    if (rate.count > RATE_SOFT) return;
    const guest = this.world.players[slot];
    if (!guest || guest.left) return;
    const msg = parseClientMessage(raw, guest);
    if (msg?.t !== 'input') return;
    this.inputAt[slot] = performance.now() / 1000;
    const prev = this.remoteInputs[slot] ?? IDLE_INPUT;
    this.remoteInputs[slot] = {
      ...msg.input,
      weaponSlot: msg.input.weaponSlot ?? prev.weaponSlot,
      cycleWeapon: msg.input.cycleWeapon || prev.cycleWeapon,
    };
  }

  private onHostMessage(raw: string): void {
    const msg = parseHostMessage(raw, this.world.items.length, this.world.players.length);
    if (msg?.t !== 'snap') return;
    this.world.applySnapshot(msg.snap);
    for (const e of msg.snap.events) this.handleEvent(e);
  }

  private guestLeft(slot: Slot): void {
    this.links.delete(slot);
    this.remoteInputs[slot] = IDLE_INPUT;
    this.world.removePlayer(slot);
  }

  private connectionLost(): void {
    if (this.ended) return;
    this.ended = true;
    this.deps.hud.setRespawn(null);
    this.deps.music.stop();
    this.deps.screens.notice('CONNECTION LOST', 'The host left or the link dropped.', 'Back to title', () => window.location.reload());
  }

  private closeLinks(): void {
    for (const link of this.links.values()) {
      link.onClose = () => undefined;
      link.close();
    }
    this.links.clear();
  }

  private closeMenu(): void {
    this.menuOpen = false;
    this.deps.screens.hide();
  }

  private openMenu(): void {
    if (this.ended || this.menuOpen) return;
    this.menuOpen = true;
    this.deps.screens.menu('MATCH', 'The match keeps running while this menu is open.', [
      { name: 'Keep playing', blurb: 'Back to the fight.', action: () => (this.menuOpen = false) },
      {
        name: 'Leave the match',
        blurb: this.role === 'host' ? 'Ends the match for every player.' : 'The other players play on without you.',
        action: () => {
          this.ended = true;
          this.closeLinks();
          window.location.reload();
        },
      },
    ]);
  }

  // ---------- frame ----------

  /** A guest whose input stops (a hidden tab, a stall) stands still instead of repeating its last keys. */
  private remoteInput(slot: Slot, now: number): Input {
    const input = this.remoteInputs[slot] ?? IDLE_INPUT;
    return now - (this.inputAt[slot] ?? 0) > INPUT_STALE ? { ...IDLE_INPUT, aimX: input.aimX, aimY: input.aimY } : input;
  }

  /** One host step: run the match and send snapshots. A hidden host skips the sounds and sprites, but keeps the log. */
  private hostStep(dt: number, own: Input, visible: boolean): void {
    const now = performance.now() / 1000;
    this.sendTimer += dt;
    this.world.update(
      dt,
      this.world.players.map((p) => (p.slot === this.local ? own : this.remoteInput(p.slot, now))),
    );
    this.remoteInputs = this.remoteInputs.map((input) => ({ ...input, weaponSlot: null, cycleWeapon: 0 }));
    const events = this.world.drainEvents();
    for (const e of events) if (visible || e.type === 'message') this.handleEvent(e);
    this.pending.push(...events);
    if (this.sendTimer >= SNAPSHOT_EVERY) {
      this.sendTimer = 0;
      const batch = this.pending.slice(-MAX_PENDING_EVENTS);
      this.pending = [];
      const message = encode({ t: 'snap', snap: this.world.snapshot(batch) });
      for (const link of this.links.values()) link.send(message);
    }
  }

  /** While the host's tab is hidden, a worker tick keeps the match running for the guests. The host's Marine stands still. */
  private runHidden(hidden: boolean): void {
    if (this.role !== 'host') return;
    if (!hidden) {
      this.ticker?.postMessage(0);
      return;
    }
    if (!this.ticker) {
      this.ticker = new Worker(new URL('./ticker.worker.ts', import.meta.url), { type: 'module' });
      this.ticker.onmessage = () => this.hiddenTick();
    }
    this.lastTick = performance.now();
    this.ticker.postMessage(BACKGROUND_TICK_MS);
  }

  private hiddenTick(): void {
    if (!document.hidden) return;
    const now = performance.now();
    const dt = Math.min((now - this.lastTick) / 1000, 0.1);
    this.lastTick = now;
    const me = this.world.players[this.local];
    this.hostStep(dt, { ...IDLE_INPUT, aimX: me.x + Math.cos(me.angle), aimY: me.y + Math.sin(me.angle) }, false);
  }

  update(_time: number, deltaMs: number): void {
    const dt = Math.min(deltaMs / 1000, 0.1);
    if (this.deps.touch.takePause()) {
      if (this.menuOpen) this.closeMenu();
      else this.openMenu();
    }
    const own = this.readInput();
    if (this.role === 'host') {
      if (!document.hidden) this.hostStep(dt, own, true);
    } else {
      this.sendTimer += dt;
      this.outgoing = {
        ...own,
        weaponSlot: own.weaponSlot ?? this.outgoing.weaponSlot,
        cycleWeapon: own.cycleWeapon || this.outgoing.cycleWeapon,
      };
      if (this.sendTimer >= INPUT_EVERY) {
        this.sendTimer = 0;
        this.links.get(HOST_SLOT)?.send(encode({ t: 'input', input: this.outgoing }));
        this.outgoing = IDLE_INPUT;
      }
    }

    this.syncViews();
    this.updateFx(dt);
    this.drawOverlay();
    this.deps.hud.update(this.hudView(), dt);
    this.updateScore();
    if (this.world.status === 'over' && !this.ended) this.showResult();
  }

  private hudView(): HudView {
    const w = this.world;
    const p = w.players[this.local];
    return {
      player: p,
      status: p.alive ? 'playing' : 'dead',
      time: w.time,
      grid: w.grid,
      revealedRooms: w.revealedRooms,
      isRevealedAt: () => true,
      hiddenCloset: () => null,
    };
  }

  private updateScore(): void {
    const players = this.world.players;
    this.deps.hud.setTitle(scoreLine(players));
    this.deps.hud.setScore(players.map((p) => ({ name: p.name, frags: p.frags, color: p.left ? LEFT_COLOR : teamOf(p.slot).color })));
    const me = this.world.players[this.local];
    this.deps.hud.setRespawn(!me.alive && !this.ended && this.world.status !== 'over' ? Math.max(1, Math.ceil(me.respawn)) : null);
  }

  private showResult(): void {
    this.ended = true;
    this.deps.hud.setRespawn(null);
    this.deps.music.stop();
    const winner = this.world.winner === null ? null : this.world.players[this.world.winner];
    const title = winner ? `${winner.name.toUpperCase()} WINS` : 'MATCH OVER';
    this.deps.screens.notice(title, scoreLine(this.world.players), 'Back to title', () => {
      this.closeLinks();
      window.location.reload();
    });
  }

  private handleEvent(e: ArenaEvent): void {
    const me = this.world.players[this.local];
    switch (e.type) {
      case 'sound': {
        const d = dist(me.x, me.y, e.x, e.y);
        this.deps.sfx.play(e.sound, Math.max(0, 1 - d / 20), (e.x - me.x) / 12);
        break;
      }
      case 'tracer':
        this.tracers.push({ x1: e.x1, y1: e.y1, x2: e.x2, y2: e.y2, age: 0, slot: e.slot });
        break;
      case 'effect': {
        const sprite = this.add.image(e.x * TILE, e.y * TILE - (e.effect === 'blood' ? 10 : 6), ATLAS, key.fx(e.effect, 0)).setDepth(e.y * TILE + 20);
        if (e.effect === 'explosion') sprite.setBlendMode(Phaser.BlendModes.ADD);
        this.fx.push({ sprite, name: e.effect, age: 0 });
        break;
      }
      case 'message':
        if (e.slot === null || e.slot === this.local) this.deps.hud.message(e.text, e.slot === null ? 'info' : 'pickup', this.world.time);
        break;
      case 'damage':
        break;
    }
  }

  private syncViews(): void {
    const w = this.world;
    w.players.forEach((p, i) => {
      const v = this.views[i];
      if (p.left) {
        for (const part of [v.sprite, v.team, v.label, v.muzzle]) part.setVisible(false);
        return;
      }
      if (!p.alive) {
        v.sprite.setFrame(key.marineCorpseLayer('base')).setOrigin(0.5, 0.7).setDepth(CORPSE_DEPTH + p.y).setTint(0xffffff);
        v.team
          .setFrame(key.marineCorpseLayer('team'))
          .setOrigin(0.5, 0.7)
          .setPosition(v.sprite.x, v.sprite.y)
          .setDepth(CORPSE_DEPTH + p.y + LAYER_GAP)
          .setTint(teamOf(p.slot).tint);
        v.label.setVisible(false);
        v.muzzle.setVisible(false);
        return;
      }
      const frame = p.attackTime > 0 ? 3 : !p.moving ? 0 : Math.floor(p.walkTime / 0.16) % 2 === 0 ? 1 : 2;
      const hurt = p.hurtTime > 0.2;
      const depth = (p.y + ACTOR_FOOT) * TILE;
      v.sprite
        .setFrame(key.marineLayer('base', p.weapon, p.dir, frame))
        .setOrigin(0.5, 30 / 32)
        .setPosition(p.x * TILE, depth)
        .setDepth(depth)
        .setTint(hurt ? HURT_TINT : 0xffffff);
      v.team
        .setFrame(key.marineLayer('team', p.weapon, p.dir, frame))
        .setOrigin(0.5, 30 / 32)
        .setPosition(p.x * TILE, depth)
        .setDepth(depth + LAYER_GAP)
        .setTint(hurt ? multiplyColor(teamOf(p.slot).tint, HURT_TINT) : teamOf(p.slot).tint);
      v.label.setVisible(true).setPosition(p.x * TILE, (p.y + ACTOR_FOOT) * TILE - 31);
      if (p.flash > 0) {
        v.muzzle
          .setVisible(true)
          .setPosition((p.x + Math.cos(p.angle) * 0.62) * TILE, (p.y + Math.sin(p.angle) * 0.62) * TILE - GUN_HEIGHT_PX)
          .setDepth((p.y + ACTOR_FOOT) * TILE + (p.dir === 'n' ? -1 : 1));
      } else v.muzzle.setVisible(false);
    });
    w.items.forEach((it, i) => this.itemViews[i].setVisible(it.respawn === 0));
    const live = new Set<number>();
    for (const g of w.grenades) {
      live.add(g.id);
      let img = this.grenadeViews.get(g.id);
      if (!img) {
        img = this.add.image(0, 0, ATLAS, key.fx('grenade', 0));
        this.grenadeViews.set(g.id, img);
      }
      img
        .setFrame(key.fx('grenade', Math.floor(w.time / 0.08) % 2))
        .setPosition(g.x * TILE, g.y * TILE - 12)
        .setDepth(g.y * TILE + 12);
    }
    for (const [id, img] of this.grenadeViews) {
      if (live.has(id)) continue;
      img.destroy();
      this.grenadeViews.delete(id);
    }
  }

  private updateFx(dt: number): void {
    for (const f of this.fx) {
      f.age += dt;
      const frame = Math.floor(f.age / FX_TIME[f.name]);
      if (frame >= FX_FRAMES[f.name]) f.sprite.destroy();
      else f.sprite.setFrame(key.fx(f.name, frame));
    }
    this.fx = this.fx.filter((f) => f.sprite.active);
    for (const t of this.tracers) t.age += dt;
    this.tracers = this.tracers.filter((t) => t.age < 0.06);
  }

  private drawOverlay(): void {
    const g = this.gfx;
    g.clear();
    for (const t of this.tracers) {
      g.lineStyle(1, t.slot === this.local ? OWN_TRACER : Phaser.Display.Color.HexStringToColor(teamOf(t.slot).color).color, 0.8 - t.age * 10);
      g.lineBetween(t.x1 * TILE, t.y1 * TILE - GUN_HEIGHT_PX, t.x2 * TILE, t.y2 * TILE - GUN_HEIGHT_PX);
    }
    const me = this.world.players[this.local];
    const lights: Light[] = [{ x: me.x, y: me.y, r: me.flash > 0 ? 7.5 : 5.2, a: 0.95, color: [255, 220, 160], glow: me.flash > 0 ? 0.25 : 0 }];
    for (const other of this.world.others(me)) {
      if (other.alive) lights.push({ x: other.x, y: other.y, r: other.flash > 0 ? 6 : 3, a: 0.8, color: [255, 220, 160], glow: other.flash > 0 ? 0.25 : 0 });
    }
    for (const f of this.fx) {
      if (f.name === 'explosion') lights.push({ x: f.sprite.x / TILE, y: f.sprite.y / TILE, r: 6, a: 1, color: [255, 150, 50], glow: 0.6 * (1 - f.age / 0.36) });
    }
    lights.push(...this.staticLights);
    this.lighting.render(this.cameras.main.worldView, lights, this.world.time);
  }
}
