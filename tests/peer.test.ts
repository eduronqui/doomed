import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DROP_GRACE_MS, PeerLink } from '../src/net/peer';

class FakeChannel extends EventTarget {
  readyState = 'connecting';
  send(): void {}
  close(): void {
    this.readyState = 'closed';
  }
}

class FakePeerConnection extends EventTarget {
  static last: FakePeerConnection;
  connectionState = 'new';
  readonly channel = new FakeChannel();
  constructor() {
    super();
    FakePeerConnection.last = this;
  }
  createDataChannel(): FakeChannel {
    return this.channel;
  }
  setConfiguration(): void {}
  close(): void {}
  setState(state: string): void {
    this.connectionState = state;
    this.dispatchEvent(new Event('connectionstatechange'));
  }
}

class FakeWebSocket extends EventTarget {
  static readonly OPEN = 1;
  readyState = 1;
  send(): void {}
  close(): void {
    this.readyState = 3;
  }
}

function openLink(): { link: PeerLink; pc: FakePeerConnection; onClose: ReturnType<typeof vi.fn> } {
  const { link, code } = PeerLink.host({ protocol: 'https:', host: 'example.test' });
  code.catch(() => undefined);
  const pc = FakePeerConnection.last;
  const onClose = vi.fn();
  link.onClose = onClose;
  pc.setState('connected');
  pc.channel.readyState = 'open';
  pc.channel.dispatchEvent(new Event('open'));
  return { link, pc, onClose };
}

describe('PeerLink after the match starts', () => {
  beforeEach(() => {
    vi.useFakeTimers();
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
});
