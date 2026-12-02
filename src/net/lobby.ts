import { FRAG_LIMIT, type FragLimit } from '../sim/arena';
import { HOST_SLOT, MIN_PLAYERS, type Slot } from '../sim/players';
import type { Link } from './peer';
import { encode, parseClientMessage, parseHostMessage, sanitizeName, uniqueName } from './protocol';

/** Longer than the 20-second connect timeout, so only a guest that connects but never sends its name hits it. */
export const HELLO_TIMEOUT_MS = 30000;

export interface LobbyView {
  names: string[];
  fragLimit: FragLimit;
}

export interface MatchStart {
  names: string[];
  fragLimit: FragLimit;
  links: Map<Slot, Link>;
}

interface Joined {
  name: string;
  link: Link;
}

/**
 * The host's lobby. A guest counts only after its link is open and it has sent its name.
 * Until then it is connecting, and Start waits for it, so nobody is left out of a match.
 * The host decides the order, the names and the frag limit; guests only see them.
 */
export class HostLobby {
  onChange: (view: LobbyView) => void = () => undefined;
  private readonly guests: Joined[] = [];
  private readonly pending = new Map<Link, ReturnType<typeof setTimeout>>();
  private limit: FragLimit = FRAG_LIMIT;
  private started = false;

  constructor(
    private readonly hostName: string,
    private readonly maxPlayers: number,
  ) {}

  get view(): LobbyView {
    return { names: [sanitizeName(this.hostName), ...this.guests.map((g) => g.name)], fragLimit: this.limit };
  }

  get canStart(): boolean {
    return !this.started && this.pending.size === 0 && this.guests.length + 1 >= MIN_PLAYERS;
  }

  get connecting(): number {
    return this.pending.size;
  }

  get isFull(): boolean {
    return this.guests.length + 1 >= this.maxPlayers;
  }

  set fragLimit(limit: FragLimit) {
    this.limit = limit;
    this.changed();
  }

  add(link: Link): void {
    if (this.started) return link.close();
    let named = false;
    this.pending.set(
      link,
      setTimeout(() => link.close(), HELLO_TIMEOUT_MS),
    );
    link.onMessage = (raw) => {
      if (named || this.started) return;
      const msg = parseClientMessage(raw, { x: 0, y: 0 });
      if (msg?.t !== 'hello') return;
      named = true;
      this.settle(link);
      if (this.isFull) return link.close();
      this.guests.push({ name: uniqueName(msg.name, this.view.names), link });
      this.changed();
    };
    link.onClose = () => {
      if (this.started) return;
      this.settle(link);
      const i = this.guests.findIndex((g) => g.link === link);
      if (i >= 0) this.guests.splice(i, 1);
      this.changed();
    };
    this.changed();
  }

  private settle(link: Link): void {
    clearTimeout(this.pending.get(link));
    this.pending.delete(link);
  }

  /** Fixes the slots in join order, tells each guest its slot, and hands the links to the match. */
  start(): MatchStart | null {
    if (!this.canStart) return null;
    this.started = true;
    const names = this.view.names;
    const links = new Map<Slot, Link>();
    this.guests.forEach((g, i) => {
      const slot = HOST_SLOT + 1 + i;
      g.link.onMessage = () => undefined;
      g.link.onClose = () => undefined;
      g.link.send(encode({ t: 'start', names, slot, fragLimit: this.limit }));
      links.set(slot, g.link);
    });
    return { names, fragLimit: this.limit, links };
  }

  close(): void {
    for (const link of [...this.pending.keys(), ...this.guests.map((g) => g.link)]) link.close();
  }

  private changed(): void {
    const view = this.view;
    const message = encode({ t: 'lobby', ...view });
    for (const g of this.guests) g.link.send(message);
    this.onChange(view);
  }
}

/** The guest's side: send the name when the link opens, follow the lobby, and start on the host's word. */
export function joinLobby(link: Link, name: string, onLobby: (view: LobbyView) => void, onStart: (start: { names: string[]; slot: Slot; fragLimit: FragLimit }) => void): void {
  link.onOpen = () => link.send(encode({ t: 'hello', name: sanitizeName(name) }));
  link.onMessage = (raw) => {
    const msg = parseHostMessage(raw, 0, 0);
    if (msg?.t === 'lobby') onLobby({ names: msg.names, fragLimit: msg.fragLimit });
    else if (msg?.t === 'start') {
      link.onMessage = () => undefined;
      onStart({ names: msg.names, slot: msg.slot, fragLimit: msg.fragLimit });
    }
  };
}
