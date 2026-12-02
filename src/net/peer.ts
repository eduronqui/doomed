import {
  SIGNAL_ERROR_TEXT,
  encodeSignal,
  parseServerSignal,
  type ClientSignal,
  type IceServer,
  type ServerSignal,
  type SignalData,
  type SignalRole,
} from './signal';

const ICE_SERVERS: RTCIceServer[] = [{ urls: 'stun:stun.cloudflare.com:3478' }];
const CONNECT_TIMEOUT_MS = 20000;
export const DROP_GRACE_MS = 4000;
const NO_CONNECTION = 'Could not connect to the other player. A strict network can block direct connections.';
const HOST_LEFT = 'The host left.';
const GUEST_LEFT = 'The player left before the match started.';

export interface Link {
  onMessage: (data: string) => void;
  onOpen: () => void;
  onClose: () => void;
  send(data: string): void;
  close(): void;
}

export function signalUrl(role: SignalRole, code: string | null, location: { protocol: string; host: string }): string {
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
  return role === 'host' ? `${scheme}://${location.host}/signal/host` : `${scheme}://${location.host}/signal/join?code=${code}`;
}

/** One WebRTC data channel to one other player. The signaling socket lives in HostRoom or GuestRoom. */
export class PeerLink implements Link {
  onMessage: (data: string) => void = () => undefined;
  onOpen: () => void = () => undefined;
  onClose: () => void = () => undefined;
  onFail: (message: string) => void = () => undefined;
  private readonly pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
  private channel: RTCDataChannel | null = null;
  private closed = false;
  private opened = false;
  private queue: Promise<void> = Promise.resolve();
  private timer: number | undefined;
  private dropTimer: number | undefined;
  private readonly onPageHide = (): void => this.close();

  constructor(
    private readonly role: SignalRole,
    private readonly signal: (data: SignalData) => void,
    private readonly cleanup: () => void = () => undefined,
  ) {
    this.pc.addEventListener('connectionstatechange', () => this.onConnectionState());
    this.pc.addEventListener('icecandidate', (e) => {
      const c = e.candidate;
      if (c?.candidate) this.signal({ kind: 'ice', candidate: c.candidate, sdpMid: c.sdpMid, sdpMLineIndex: c.sdpMLineIndex });
    });
    window.addEventListener('pagehide', this.onPageHide);
    if (role === 'host') this.attach(this.pc.createDataChannel('game', { ordered: true }));
    else this.pc.addEventListener('datachannel', (e) => this.attach(e.channel));
  }

  get isOpen(): boolean {
    return this.opened && !this.closed;
  }

  /** Called when the room has introduced the two players. The host sends the offer; both start the connect timeout. */
  begin(servers: IceServer[]): void {
    if (this.closed) return;
    if (servers.length > 0) this.pc.setConfiguration({ iceServers: [...ICE_SERVERS, ...servers] });
    this.timer = window.setTimeout(() => this.fail(NO_CONNECTION), CONNECT_TIMEOUT_MS);
    if (this.role === 'host') {
      this.run(async () => {
        await this.pc.setLocalDescription(await this.pc.createOffer());
        this.signal({ kind: 'offer', sdp: this.pc.localDescription!.sdp });
      });
    }
  }

  receive(data: SignalData): void {
    this.run(() => this.handleSignal(data));
  }

  send(data: string): void {
    if (this.channel?.readyState === 'open') this.channel.send(data);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    window.clearTimeout(this.timer);
    window.clearTimeout(this.dropTimer);
    window.removeEventListener('pagehide', this.onPageHide);
    this.channel?.close();
    this.pc.close();
    this.cleanup();
    this.onClose();
  }

  /** Ends a link that has not opened yet, with a reason for the player. An open link ignores it. */
  fail(message: string): void {
    if (this.closed || this.opened) return;
    this.onFail(message);
    this.close();
  }

  private run(step: () => Promise<void>): void {
    this.queue = this.queue.then(() => (this.closed ? undefined : step())).catch(() => this.fail(NO_CONNECTION));
  }

  private onConnectionState(): void {
    const state = this.pc.connectionState;
    if (!this.opened) {
      if (state === 'failed') this.fail(NO_CONNECTION);
      return;
    }
    window.clearTimeout(this.dropTimer);
    if (state === 'failed' || state === 'closed') this.close();
    else if (state === 'disconnected') this.dropTimer = window.setTimeout(() => this.close(), DROP_GRACE_MS);
  }

  private async handleSignal(data: SignalData): Promise<void> {
    if (data.kind === 'offer' && this.role === 'guest') {
      await this.pc.setRemoteDescription({ type: 'offer', sdp: data.sdp });
      await this.pc.setLocalDescription(await this.pc.createAnswer());
      this.signal({ kind: 'answer', sdp: this.pc.localDescription!.sdp });
    } else if (data.kind === 'answer' && this.role === 'host') {
      await this.pc.setRemoteDescription({ type: 'answer', sdp: data.sdp });
    } else if (data.kind === 'ice') {
      await this.pc.addIceCandidate({ candidate: data.candidate, sdpMid: data.sdpMid, sdpMLineIndex: data.sdpMLineIndex }).catch(() => undefined);
    }
  }

  private attach(channel: RTCDataChannel): void {
    this.channel = channel;
    channel.addEventListener('open', () => {
      if (this.closed) return;
      this.opened = true;
      window.clearTimeout(this.timer);
      this.onOpen();
    });
    channel.addEventListener('close', () => this.close());
    channel.addEventListener('message', (e) => {
      if (typeof e.data === 'string') this.onMessage(e.data);
    });
  }
}

class SignalSocket {
  onMessage: (message: ServerSignal) => void = () => undefined;
  onEnd: () => void = () => undefined;
  private ended = false;
  private readonly ws: WebSocket;

  constructor(url: string) {
    this.ws = new WebSocket(url);
    this.ws.addEventListener('message', (e) => {
      const message = parseServerSignal(e.data);
      if (message) this.onMessage(message);
    });
    this.ws.addEventListener('error', () => this.end());
    this.ws.addEventListener('close', () => this.end());
  }

  send(message: ClientSignal): void {
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(encodeSignal(message));
  }

  close(): void {
    this.ws.close(1000);
    this.end();
  }

  private end(): void {
    if (this.ended) return;
    this.ended = true;
    this.onEnd();
  }
}

/** The host side of a room: one signaling socket and one PeerLink per guest. */
export class HostRoom {
  onGuest: (guest: number, link: PeerLink) => void = () => undefined;
  onRoomClosed: () => void = () => undefined;
  readonly code: Promise<string>;
  private readonly socket: SignalSocket;
  private readonly links = new Map<number, PeerLink>();
  private waiting: { resolve: (code: string) => void; reject: (error: Error) => void } | null = null;
  private open = true;

  constructor(location: { protocol: string; host: string }) {
    this.code = new Promise<string>((resolve, reject) => (this.waiting = { resolve, reject }));
    this.socket = new SignalSocket(signalUrl('host', null, location));
    this.socket.onMessage = (m) => this.handle(m);
    this.socket.onEnd = () => {
      this.open = false;
      this.waiting?.reject(new Error(SIGNAL_ERROR_TEXT.unreachable));
      this.waiting = null;
      for (const link of this.links.values()) link.fail(NO_CONNECTION);
      this.onRoomClosed();
    };
  }

  get isOpen(): boolean {
    return this.open;
  }

  /** Closes the room so nobody else can join. Links that are already open stay up. */
  stopJoins(): void {
    for (const link of this.links.values()) if (!link.isOpen) link.close();
    this.socket.close();
  }

  close(): void {
    this.stopJoins();
    for (const link of this.links.values()) link.close();
  }

  private handle(m: ServerSignal): void {
    switch (m.t) {
      case 'hosted':
        this.waiting?.resolve(m.code);
        this.waiting = null;
        return;
      case 'peer': {
        if (this.links.has(m.guest)) return;
        const guest = m.guest;
        const link = new PeerLink(
          'host',
          (data) => this.socket.send({ t: 'signal', data, to: guest }),
          () => this.links.delete(guest),
        );
        this.links.set(guest, link);
        this.onGuest(guest, link);
        link.begin(m.iceServers);
        return;
      }
      case 'signal':
        if (m.from !== undefined) this.links.get(m.from)?.receive(m.data);
        return;
      case 'left':
        if (m.guest !== undefined) this.links.get(m.guest)?.fail(GUEST_LEFT);
        return;
      case 'error':
        this.waiting?.reject(new Error(SIGNAL_ERROR_TEXT[m.reason]));
        this.waiting = null;
        return;
      case 'joined':
        return;
    }
  }
}

/** The guest side of a room: one signaling socket and one PeerLink to the host. */
export class GuestRoom {
  readonly link: PeerLink;
  readonly joined: Promise<void>;
  private readonly socket: SignalSocket;
  private waiting: { resolve: () => void; reject: (error: Error) => void } | null = null;

  constructor(code: string, location: { protocol: string; host: string }) {
    this.joined = new Promise<void>((resolve, reject) => (this.waiting = { resolve, reject }));
    this.socket = new SignalSocket(signalUrl('guest', code, location));
    this.link = new PeerLink(
      'guest',
      (data) => this.socket.send({ t: 'signal', data }),
      () => this.socket.close(),
    );
    this.socket.onMessage = (m) => this.handle(m);
    this.socket.onEnd = () => this.stop(SIGNAL_ERROR_TEXT.unreachable);
  }

  close(): void {
    this.link.close();
    this.socket.close();
  }

  private stop(message: string): void {
    const waiting = this.waiting;
    this.waiting = null;
    if (waiting) {
      waiting.reject(new Error(message));
      this.link.close();
    } else this.link.fail(message);
  }

  private handle(m: ServerSignal): void {
    switch (m.t) {
      case 'joined':
        this.waiting?.resolve();
        this.waiting = null;
        this.link.begin(m.iceServers);
        return;
      case 'signal':
        this.link.receive(m.data);
        return;
      case 'left':
        return this.stop(HOST_LEFT);
      case 'error':
        return this.stop(SIGNAL_ERROR_TEXT[m.reason]);
      case 'hosted':
      case 'peer':
        return;
    }
  }
}
