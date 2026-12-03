import { afterEach, describe, expect, it, vi } from 'vitest';
import { AUDIO_GESTURES, Sfx, wakeAudioOnGesture } from '../src/render/sfx';

class FakeContext {
  static made = 0;
  state = 'suspended';
  sampleRate = 8;
  destination = {};
  resumes = 0;
  constructor() {
    FakeContext.made++;
  }
  resume(): Promise<void> {
    this.resumes++;
    this.state = 'running';
    return Promise.resolve();
  }
  createGain() {
    return { gain: { value: 0 }, connect: (n: unknown) => n };
  }
  createDynamicsCompressor() {
    return { connect: (n: unknown) => n };
  }
  createBuffer(_c: number, len: number) {
    return { getChannelData: () => new Float32Array(len) };
  }
}

const fakeTarget = () => {
  const handlers = new Map<string, () => void>();
  return { handlers, addEventListener: (type: string, fn: () => void) => handlers.set(type, fn) };
};

describe('audio wake', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('listens for the events that browsers accept as a gesture, and not for pointerdown', () => {
    const target = fakeTarget();
    wakeAudioOnGesture(target as unknown as EventTarget, { wake: () => undefined });
    expect([...target.handlers.keys()]).toEqual([...AUDIO_GESTURES]);
    expect(target.handlers.has('pointerdown')).toBe(false);
  });

  it('resumes a suspended context on the next gesture, and does nothing while it runs', () => {
    vi.stubGlobal('window', { localStorage: { getItem: () => null, setItem: () => undefined } });
    const session = { type: 'auto' };
    vi.stubGlobal('navigator', { audioSession: session });
    vi.stubGlobal('AudioContext', FakeContext);
    const sfx = new Sfx();
    const target = fakeTarget();
    wakeAudioOnGesture(target as unknown as EventTarget, sfx);

    target.handlers.get('touchend')!();
    const ctx = sfx.audio!.ctx as unknown as FakeContext;
    expect(ctx.resumes).toBe(1);
    expect(session.type).toBe('playback');

    target.handlers.get('click')!();
    expect(ctx.resumes).toBe(1);

    ctx.state = 'interrupted';
    target.handlers.get('pointerup')!();
    expect(ctx.resumes).toBe(2);
    expect(FakeContext.made).toBe(1);
  });
});
