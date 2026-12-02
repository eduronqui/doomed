import { describe, expect, it } from 'vitest';
import { MAX_PLAYERS, MIN_PLAYERS } from '../src/sim/players';
import { DEFAULT_NAME, NAME_MAX, encode, isValidName, parseClientMessage, parseHostMessage, sanitizeName, uniqueName } from '../src/net/protocol';

describe('player names', () => {
  it('trims, strips markup and control characters and keeps 12 characters', () => {
    expect(sanitizeName('  Edu  ')).toBe('Edu');
    expect(sanitizeName('<b>Bob</b>\u0007')).toBe('bBobb');
    expect([...sanitizeName('Abcdefghijklmnopq')]).toHaveLength(NAME_MAX);
    expect(sanitizeName('Zoë 1')).toBe('Zoë 1');
  });

  it('falls back to a default name', () => {
    expect(sanitizeName('')).toBe(DEFAULT_NAME);
    expect(sanitizeName('<<>>')).toBe(DEFAULT_NAME);
    expect(sanitizeName(42)).toBe(DEFAULT_NAME);
  });

  it('requires a name with at least one letter or digit before hosting or joining', () => {
    expect(isValidName('Edu')).toBe(true);
    expect(isValidName(' 7 ')).toBe(true);
    expect(isValidName('Zoë')).toBe(true);
    expect(isValidName('')).toBe(false);
    expect(isValidName('   ')).toBe(false);
    expect(isValidName('<<>>')).toBe(false);
    expect(isValidName('-_.!?')).toBe(false);
    expect(isValidName(42)).toBe(false);
  });
});

describe('client messages', () => {
  const origin = { x: 5, y: 5 };

  it('rejects non-JSON, oversized and unknown messages', () => {
    expect(parseClientMessage('not json', origin)).toBeNull();
    expect(parseClientMessage('x'.repeat(600), origin)).toBeNull();
    expect(parseClientMessage(encode({ t: 'start', names: ['a', 'b'], slot: 1, fragLimit: 10 }), origin)).toBeNull();
    expect(parseClientMessage('{"t":"input","input":{"aimX":"a","aimY":1}}', origin)).toBeNull();
    expect(parseClientMessage('{"__proto__":{"t":"hello"}}', origin)).toBeNull();
  });

  it('clamps input values to safe ranges', () => {
    const raw = JSON.stringify({ t: 'input', input: { moveX: 7, moveY: -1, aimX: 1e9, aimY: 5, fire: 'yes', use: true, weaponSlot: 9, cycleWeapon: 1 } });
    const msg = parseClientMessage(raw, origin);
    expect(msg).toEqual({ t: 'input', input: { moveX: 0, moveY: -1, aimX: 45, aimY: 5, fire: false, use: true, weaponSlot: null, cycleWeapon: 1 } });
  });

  it('cleans the name in a hello', () => {
    expect(parseClientMessage(JSON.stringify({ t: 'hello', name: '<img src=x>' }), origin)).toEqual({ t: 'hello', name: 'img srcx' });
  });
});

describe('host messages', () => {
  const player = { x: 1, y: 1, angle: 0, health: 100, armor: 0, bullets: 40, shells: 0, grenades: 0, weapons: ['knife', 'pistol'], weapon: 'pistol', alive: true, respawn: 0, frags: 0, left: false, moving: false, walkTime: 0, attackTime: 0, hurtTime: 0, flash: 0 };
  const snap = (over: Record<string, unknown> = {}): string =>
    JSON.stringify({ t: 'snap', snap: { time: 1, status: 'playing', winner: null, players: [player, player], items: [true], grenades: [], events: [], ...over } });

  it('accepts a valid snapshot', () => {
    expect(parseHostMessage(snap(), 1, 2)?.t).toBe('snap');
  });

  it('rejects a wrong item count, bad players or too many events', () => {
    expect(parseHostMessage(snap({ items: [true, false] }), 1, 2)).toBeNull();
    expect(parseHostMessage(snap({ players: [player] }), 1, 2)).toBeNull();
    expect(parseHostMessage(snap({ players: [{ ...player, weapon: 'bfg' }, player] }), 1, 2)).toBeNull();
    expect(parseHostMessage(snap({ players: [{ ...player, left: 'yes' }, player] }), 1, 2)).toBeNull();
    expect(parseHostMessage(snap({ players: [{ ...player, grenades: 'many' }, player] }), 1, 2)).toBeNull();
    expect(parseHostMessage(snap({ players: [{ ...player, left: undefined }, player] }), 1, 2)).toBeNull();
    expect(parseHostMessage(snap({ events: Array.from({ length: 201 }, () => ({ type: 'effect', effect: 'puff', x: 1, y: 1 })) }), 1, 2)).toBeNull();
  });

  it('accepts grenades in flight only as a short list of numbers', () => {
    expect(parseHostMessage(snap({ grenades: [{ id: 1, x: 2.5, y: 3.5, extra: 'x' }] }), 1, 2)).toMatchObject({ snap: { grenades: [{ id: 1, x: 2.5, y: 3.5 }] } });
    expect(parseHostMessage(snap({ grenades: undefined }), 1, 2)).toBeNull();
    expect(parseHostMessage(snap({ grenades: [{ id: 1.5, x: 1, y: 1 }] }), 1, 2)).toBeNull();
    expect(parseHostMessage(snap({ grenades: [{ id: 1, x: 'a', y: 1 }] }), 1, 2)).toBeNull();
    expect(parseHostMessage(snap({ grenades: Array.from({ length: 33 }, (_, id) => ({ id, x: 1, y: 1 })) }), 1, 2)).toBeNull();
  });

  it('accepts explosions and the launcher sounds, and weapon slot 5', () => {
    const events = [
      { type: 'effect', effect: 'explosion', x: 1, y: 1 },
      { type: 'sound', sound: 'launcher', x: 1, y: 1 },
      { type: 'sound', sound: 'explode', x: 1, y: 1 },
    ];
    const msg = parseHostMessage(snap({ events }), 1, 2);
    expect(msg?.t === 'snap' && msg.snap.events).toHaveLength(3);
    const input = parseClientMessage(JSON.stringify({ t: 'input', input: { aimX: 0, aimY: 0, weaponSlot: 5 } }), { x: 0, y: 0 });
    expect(input?.t === 'input' && input.input.weaponSlot).toBe(5);
  });

  it('drops unknown events and cleans message text', () => {
    const events = [
      { type: 'sound', sound: 'nuke', x: 1, y: 1 },
      { type: 'message', slot: null, text: 'hi\u0000‮there' },
      { type: 'script', code: 'alert(1)' },
    ];
    const msg = parseHostMessage(snap({ events }), 1, 2);
    expect(msg?.t === 'snap' && msg.snap.events).toEqual([{ type: 'message', slot: null, text: 'hithere' }]);
  });

  it('checks slots and player counts against the match size', () => {
    const tracer = (slot: number) => ({ type: 'tracer', x1: 1, y1: 1, x2: 2, y2: 2, slot });
    const msg = parseHostMessage(snap({ events: [tracer(1), tracer(2), tracer(-1), tracer(0.5)] }), 1, 2);
    expect(msg?.t === 'snap' && msg.snap.events.map((e) => (e.type === 'tracer' ? e.slot : null))).toEqual([1]);
    expect(parseHostMessage(snap({ winner: 2 }), 1, 2)).toBeNull();
    expect(parseHostMessage(snap({ players: [player, player, player] }), 1, 2)).toBeNull();
    expect(parseHostMessage(snap({ players: [player, player, player], winner: 2 }), 1, 3)?.t).toBe('snap');
  });

  it(`accepts a start message with ${MIN_PLAYERS} to ${MAX_PLAYERS} names only`, () => {
    const start = (names: unknown[]) => parseHostMessage(JSON.stringify({ t: 'start', names, slot: 1, fragLimit: 10 }), 0, 0);
    expect(start(['A', 'B'])).toEqual({ t: 'start', names: ['A', 'B'], slot: 1, fragLimit: 10 });
    expect(start(['A'])).toBeNull();
    expect(start(Array.from({ length: MAX_PLAYERS + 1 }, (_, i) => `P${i}`))).toBeNull();
  });

  it('accepts a start message only with a guest slot inside the match and an allowed frag limit', () => {
    const start = (over: Record<string, unknown>) => parseHostMessage(JSON.stringify({ t: 'start', names: ['A', 'B'], slot: 1, fragLimit: 6, ...over }), 0, 0);
    expect(start({})?.t).toBe('start');
    for (const slot of [0, 2, -1, 1.5, '1', null]) expect(start({ slot })).toBeNull();
    for (const fragLimit of [0, 3, 12, '10', null]) expect(start({ fragLimit })).toBeNull();
  });

  it('accepts a lobby message with 1 to the maximum names and an allowed frag limit', () => {
    const lobby = (names: unknown[], fragLimit: unknown = 4) => parseHostMessage(JSON.stringify({ t: 'lobby', names, fragLimit }), 0, 0);
    expect(lobby(['Host'])).toEqual({ t: 'lobby', names: ['Host'], fragLimit: 4 });
    expect(lobby(['<b>Host</b>', ''])).toEqual({ t: 'lobby', names: ['bHostb', DEFAULT_NAME], fragLimit: 4 });
    expect(lobby([])).toBeNull();
    expect(lobby(Array.from({ length: MAX_PLAYERS + 1 }, (_, i) => `P${i}`))).toBeNull();
    expect(lobby(['Host'], 5)).toBeNull();
  });
});

describe('unique names', () => {
  it('keeps a free name, and numbers a taken one inside the length limit', () => {
    expect(uniqueName('Edu', ['Ana'])).toBe('Edu');
    expect(uniqueName('Edu', ['edu'])).toBe('Edu 2');
    expect(uniqueName('Edu', ['Edu', 'Edu 2'])).toBe('Edu 3');
    const long = 'A'.repeat(NAME_MAX);
    const renamed = uniqueName(long, [long]);
    expect([...renamed].length).toBeLessThanOrEqual(NAME_MAX);
    expect(renamed.endsWith(' 2')).toBe(true);
  });
});
