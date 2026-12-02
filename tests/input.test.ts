import { describe, expect, it } from 'vitest';
import { ControlMixer, type RawControls } from '../src/render/input';

const NO_STICKS = { moveX: 0, moveY: 0, isAiming: false, aimAngle: 0, isFiring: false, isUsing: false };
const at = (over: Partial<RawControls> = {}): RawControls => ({ keyX: 0, keyY: 0, sticks: NO_STICKS, pointer: { x: 100, y: 100 }, mouseFire: false, fireKey: false, ...over });

describe('ControlMixer', () => {
  it('aims at the mouse pointer at first', () => {
    const m = new ControlMixer();
    expect(m.mix(at())).toEqual({ moveX: 0, moveY: 0, fire: false, aimAngle: null });
  });

  it('moves with the keys or the move stick, and the keys win', () => {
    const m = new ControlMixer();
    expect(m.mix(at({ sticks: { ...NO_STICKS, moveX: 0.5, moveY: -0.5 } }))).toMatchObject({ moveX: 0.5, moveY: -0.5 });
    expect(m.mix(at({ keyX: -1, sticks: { ...NO_STICKS, moveX: 0.5 } }))).toMatchObject({ moveX: -1 });
  });

  it('aims in the walking direction once the player moves by keys and the mouse stays still', () => {
    const m = new ControlMixer();
    m.mix(at());
    expect(m.mix(at({ keyY: 1 })).aimAngle).toBeCloseTo(Math.PI / 2);
    expect(m.mix(at()).aimAngle).toBeCloseTo(Math.PI / 2);
  });

  it('gives the aim back to the mouse when the pointer moves or the mouse fires', () => {
    const m = new ControlMixer();
    m.mix(at());
    m.mix(at({ keyX: 1 }));
    expect(m.mix(at({ keyX: 1, pointer: { x: 120, y: 100 } })).aimAngle).toBeNull();
    m.mix(at({ keyY: 1, pointer: { x: 120, y: 100 } }));
    expect(m.mix(at({ keyY: 1, pointer: { x: 120, y: 100 }, mouseFire: true })).aimAngle).toBeNull();
  });

  it('aims with the aim stick while it is held, and keeps that angle after it is released', () => {
    const m = new ControlMixer();
    m.mix(at());
    expect(m.mix(at({ pointer: { x: 120, y: 100 }, sticks: { ...NO_STICKS, isAiming: true, aimAngle: 1 } })).aimAngle).toBe(1);
    expect(m.mix(at({ pointer: { x: 120, y: 100 } })).aimAngle).toBe(1);
  });

  it('fires from the mouse, the fire key or the aim stick', () => {
    const m = new ControlMixer();
    expect(m.mix(at({ mouseFire: true })).fire).toBe(true);
    expect(m.mix(at({ fireKey: true })).fire).toBe(true);
    expect(m.mix(at({ sticks: { ...NO_STICKS, isFiring: true } })).fire).toBe(true);
    expect(m.mix(at()).fire).toBe(false);
  });

  it('starts again with the mouse aim after a reset', () => {
    const m = new ControlMixer();
    m.mix(at());
    m.mix(at({ keyX: 1 }));
    m.reset();
    expect(m.mix(at()).aimAngle).toBeNull();
  });
});
