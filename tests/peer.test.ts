import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DROP_GRACE_MS, GuestRoom, HostRoom, PeerLink } from '../src/net/peer';
import { encodeSignal, type ServerSignal } from '../src/net/signal';

class FakeChannel extends EventTarget {
  readyState = 'connecting';
  send(): void {}
  close(): void {
    this.readyState = 'closed';
  }
  open(): void {
    this.readyState = 'open';
    this.dispatchEvent(new Event('open'));
  }
}

class FakePeerConnection extends EventTarget {
  static all: FakePeerConnection[] = [];
  connectionState = 'new';
  localDescription: { sdp: string } | null = null;
  readonly channel = new FakeChannel();
  readonly remote: string[] = [];
  constructor() {
    super();
    FakePeerConnection.all.push(this);
  }
  createDataChannel(): FakeChannel {
    return this.channel;
  }
  setConfiguration(): void {}
  async createOffer(): Promise<{ type: string; sdp: string }> {
    return { type: 'offer', sdp: 'offer-sdp' };
  }
  async createAnswer(): Promise<{ type: string; sdp: string }> {
    return { type: 'answer', sdp: 'answer-sdp' };
  }
  async setLocalDescription(d: { sdp: string }): Promise<void> {
    this.localDescription = d;
  }
  async setRemoteDescription(d: { sdp: string }): Promise<void> {
    this.remote.push(d.sdp);
  }
  async addIceCandidate(): Promise<void> {}
  close(): void {}
  setState(state: string): void {
    this.connectionState = state;
    this.dispatchEvent(new Event('connectionstatechange'));
  }
}

class FakeWebSocket extends EventTarget {
  static readonly OPEN = 1;
  static last: FakeWebSocket;
  readyState = 1;
  readonly sent: unknown[] = [];
  constructor(readonly url: string) {
    super();
    FakeWebSocket.last = this;
  }
  send(data: string): void {
    this.sent.push(JSON.parse(data));
  }
  close(): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.dispatchEvent(new Event('close'));
  }
  serve(message: ServerSignal): void {
    this.dispatchEvent(new MessageEvent('message', { data: encodeSignal(message) }));
  }
}

const LOCATION = { protocol: 'https:', host: 'example.test' };
const flush = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(0);
};
const quiet = <T extends { code?: Promise<unknown>; joined?: Promise<unknown> }>(room: T): T => {
  room.code?.catch(() => undefined);
  room.joined?.catch(() => undefined);
  return room;
};
const giveChannel = (pc: FakePeerConnection): void => {
  pc.dispatchEvent(Object.assign(new Event('datachannel'), { channel: pc.channel }));
  pc.channel.open();
};

beforeEach(() => {
  vi.useFakeTimers();
  FakePeerConnection.all = [];
  const win = Object.assign(new EventTarget(), {
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
    clearTimeout: (id: number) => clearTimeout(id),
  });
  vi.stubGlobal('window', win);
  vi.stubGlobal('RTCPeerConnection', FakePeerConnection);
  vi.stubGlobal('WebSocket', FakeWebSocket);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function openLink(): { link: PeerLink; pc: FakePeerConnection; onClose: ReturnType<typeof vi.fn> } {
  const link = new PeerLink('host', () => undefined);
  const pc = FakePeerConnection.all.at(-1)!;
  const onClose = vi.fn();
  link.onClose = onClose;
  pc.setState('connected');
  pc.channel.open();
  return { link, pc, onClose };
}

describe('PeerLink after the match starts', () => {
  it('closes when the page is hidden, so the other player sees the channel close', () => {
    const { onClose } = openLink();
    window.dispatchEvent(new Event('pagehide'));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('closes when the connection fails', () => {
    const { pc, onClose } = openLink();
    pc.setState('failed');
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('closes when the connection stays disconnected for the grace time', () => {
    const { pc, onClose } = openLink();
    pc.setState('disconnected');
    vi.advanceTimersByTime(DROP_GRACE_MS - 1);
    expect(onClose).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('stays open when the connection recovers in the grace time', () => {
    const { pc, onClose } = openLink();
    pc.setState('disconnected');
    vi.advanceTimersByTime(DROP_GRACE_MS / 2);
    pc.setState('connected');
    vi.advanceTimersByTime(DROP_GRACE_MS * 2);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('stops listening for page hide after it closes', () => {
    const { link, onClose } = openLink();
    link.close();
    window.dispatchEvent(new Event('pagehide'));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('ignores a failure reason once it is open', () => {
    const { link, onClose } = openLink();
    link.fail('late');
    expect(onClose).not.toHaveBeenCalled();
    expect(link.isOpen).toBe(true);
  });
});

describe('HostRoom', () => {
  it('gives the room code, then one link per guest that signals only to that guest', async () => {
    const room = quiet(new HostRoom(LOCATION));
    const ws = FakeWebSocket.last;
    expect(ws.url).toBe('wss://example.test/signal/host');
    ws.serve({ t: 'hosted', code: 'KMTQRB' });
    await expect(room.code).resolves.toBe('KMTQRB');
    const guests: number[] = [];
    room.onGuest = (guest) => guests.push(guest);
    ws.serve({ t: 'peer', iceServers: [], guest: 1 });
    ws.serve({ t: 'peer', iceServers: [], guest: 2 });
    await flush();
    expect(guests).toEqual([1, 2]);
    expect(ws.sent).toEqual([
      { t: 'signal', data: { kind: 'offer', sdp: 'offer-sdp' }, to: 1 },
      { t: 'signal', data: { kind: 'offer', sdp: 'offer-sdp' }, to: 2 },
    ]);
  });

  it('passes a guest signal only to the link of that guest', async () => {
    const room = quiet(new HostRoom(LOCATION));
    const ws = FakeWebSocket.last;
    room.onGuest = () => undefined;
    ws.serve({ t: 'peer', iceServers: [], guest: 1 });
    ws.serve({ t: 'peer', iceServers: [], guest: 2 });
    ws.serve({ t: 'signal', data: { kind: 'answer', sdp: 'from-two' }, from: 2 });
    ws.serve({ t: 'signal', data: { kind: 'answer', sdp: 'nobody' } });
    await flush();
    const [one, two] = FakePeerConnection.all;
    expect(one.remote).toEqual([]);
    expect(two.remote).toEqual(['from-two']);
  });

  it('fails a guest that leaves before its link opens, and keeps an open one', () => {
    const room = quiet(new HostRoom(LOCATION));
    const ws = FakeWebSocket.last;
    const fails: string[] = [];
    const links: PeerLink[] = [];
    room.onGuest = (_guest, link) => {
      link.onFail = (m) => fails.push(m);
      links.push(link);
    };
    ws.serve({ t: 'peer', iceServers: [], guest: 1 });
    ws.serve({ t: 'peer', iceServers: [], guest: 2 });
    FakePeerConnection.all[0].channel.open();
    ws.serve({ t: 'left', guest: 1 });
    ws.serve({ t: 'left', guest: 2 });
    expect(links[0].isOpen).toBe(true);
    expect(fails).toEqual(['The player left before the match started.']);
  });

  it('stops joins: closes the socket and the links that are not open, keeps the open ones', () => {
    const room = quiet(new HostRoom(LOCATION));
    const ws = FakeWebSocket.last;
    const links: PeerLink[] = [];
    room.onGuest = (_guest, link) => links.push(link);
    ws.serve({ t: 'peer', iceServers: [], guest: 1 });
    ws.serve({ t: 'peer', iceServers: [], guest: 2 });
    FakePeerConnection.all[0].channel.open();
    room.stopJoins();
    expect(ws.readyState).toBe(3);
    expect(room.isOpen).toBe(false);
    expect(links.map((l) => l.isOpen)).toEqual([true, false]);
  });

  it('rejects the code when the server refuses', async () => {
    const room = quiet(new HostRoom(LOCATION));
    FakeWebSocket.last.serve({ t: 'error', reason: 'too-many' });
    await expect(room.code).rejects.toThrow('Too many tries');
  });
});

describe('GuestRoom', () => {
  it('joins, then signals to the host without naming anyone', async () => {
    const room = quiet(new GuestRoom('KMTQRB', LOCATION));
    const ws = FakeWebSocket.last;
    expect(ws.url).toBe('wss://example.test/signal/join?code=KMTQRB');
    ws.serve({ t: 'joined', iceServers: [] });
    await expect(room.joined).resolves.toBeUndefined();
    ws.serve({ t: 'signal', data: { kind: 'offer', sdp: 'offer-sdp' } });
    await flush();
    expect(ws.sent).toEqual([{ t: 'signal', data: { kind: 'answer', sdp: 'answer-sdp' } }]);
  });

  it('rejects when the room is full or missing', async () => {
    const room = quiet(new GuestRoom('KMTQRB', LOCATION));
    FakeWebSocket.last.serve({ t: 'error', reason: 'full' });
    await expect(room.joined).rejects.toThrow('Room is full.');
  });

  it('fails the link when the host leaves before it opens, and ignores it after', async () => {
    const early = quiet(new GuestRoom('KMTQRB', LOCATION));
    const fails: string[] = [];
    early.link.onFail = (m) => fails.push(m);
    FakeWebSocket.last.serve({ t: 'joined', iceServers: [] });
    await early.joined;
    FakeWebSocket.last.serve({ t: 'left' });
    expect(fails).toEqual(['The host left.']);

    const late = quiet(new GuestRoom('KMTQRB', LOCATION));
    const ws = FakeWebSocket.last;
    ws.serve({ t: 'joined', iceServers: [] });
    await late.joined;
    giveChannel(FakePeerConnection.all.at(-1)!);
    ws.serve({ t: 'left' });
    expect(late.link.isOpen).toBe(true);
  });

  it('closes the socket when the link closes', () => {
    const room = quiet(new GuestRoom('KMTQRB', LOCATION));
    const ws = FakeWebSocket.last;
    room.link.close();
    expect(ws.readyState).toBe(3);
  });
});
