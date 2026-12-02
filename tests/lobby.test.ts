import { describe, expect, it } from 'vitest';
import { HostLobby, joinLobby, type LobbyView } from '../src/net/lobby';
import type { Link } from '../src/net/peer';
import { encode, parseHostMessage } from '../src/net/protocol';

class FakeLink implements Link {
  onMessage: (data: string) => void = () => undefined;
  onOpen: () => void = () => undefined;
  onClose: () => void = () => undefined;
  readonly sent: string[] = [];
  closed = false;
  send(data: string): void {
    this.sent.push(data);
  }
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.onClose();
  }
  hello(name: string): void {
    this.onMessage(encode({ t: 'hello', name }));
  }
  last(): ReturnType<typeof parseHostMessage> {
    return parseHostMessage(this.sent.at(-1), 0, 0);
  }
}

describe('HostLobby', () => {
  it('lists the host, then each guest after its hello, and tells every guest', () => {
    const lobby = new HostLobby('Host', 4);
    const views: LobbyView[] = [];
    lobby.onChange = (v) => views.push(v);
    const [a, b] = [new FakeLink(), new FakeLink()];
    lobby.add(a);
    lobby.add(b);
    expect(lobby.view.names).toEqual(['Host']);
    expect(lobby.canStart).toBe(false);
    a.hello('Ana');
    b.hello('Bo');
    expect(lobby.view).toEqual({ names: ['Host', 'Ana', 'Bo'], fragLimit: 10 });
    expect(views).toHaveLength(2);
    expect(a.last()).toEqual({ t: 'lobby', names: ['Host', 'Ana', 'Bo'], fragLimit: 10 });
    expect(lobby.canStart).toBe(true);
  });

  it('numbers a taken name and ignores a second hello', () => {
    const lobby = new HostLobby('Edu', 4);
    const a = new FakeLink();
    lobby.add(a);
    a.hello('Edu');
    a.hello('Other');
    expect(lobby.view.names).toEqual(['Edu', 'Edu 2']);
  });

  it('closes a guest over the player limit', () => {
    const lobby = new HostLobby('Host', 2);
    const [a, b] = [new FakeLink(), new FakeLink()];
    lobby.add(a);
    lobby.add(b);
    a.hello('Ana');
    b.hello('Bo');
    expect(b.closed).toBe(true);
    expect(lobby.view.names).toEqual(['Host', 'Ana']);
    expect(lobby.isFull).toBe(true);
  });

  it('removes a guest who leaves before the start', () => {
    const lobby = new HostLobby('Host', 4);
    const a = new FakeLink();
    lobby.add(a);
    a.hello('Ana');
    a.close();
    expect(lobby.view.names).toEqual(['Host']);
    expect(lobby.canStart).toBe(false);
  });

  it('sends the frag limit to the guests', () => {
    const lobby = new HostLobby('Host', 4);
    const a = new FakeLink();
    lobby.add(a);
    a.hello('Ana');
    lobby.fragLimit = 4;
    expect(a.last()).toEqual({ t: 'lobby', names: ['Host', 'Ana'], fragLimit: 4 });
  });

  it('starts with the slots in join order, tells each guest its slot, and only once', () => {
    const lobby = new HostLobby('Host', 4);
    const [a, b, c] = [new FakeLink(), new FakeLink(), new FakeLink()];
    for (const l of [a, b, c]) lobby.add(l);
    b.hello('Bo');
    a.hello('Ana');
    lobby.fragLimit = 6;
    const match = lobby.start();
    expect(match?.names).toEqual(['Host', 'Bo', 'Ana']);
    expect([...match!.links.entries()]).toEqual([
      [1, b],
      [2, a],
    ]);
    expect(b.last()).toEqual({ t: 'start', names: ['Host', 'Bo', 'Ana'], slot: 1, fragLimit: 6 });
    expect(a.last()).toEqual({ t: 'start', names: ['Host', 'Bo', 'Ana'], slot: 2, fragLimit: 6 });
    expect(lobby.start()).toBeNull();
    c.hello('Late');
    expect(lobby.view.names).toEqual(['Host', 'Bo', 'Ana']);
  });

  it('does not start alone', () => {
    expect(new HostLobby('Host', 4).start()).toBeNull();
  });
});

describe('joinLobby', () => {
  it('says hello when the link opens, follows the lobby and starts with its slot', () => {
    const link = new FakeLink();
    const views: LobbyView[] = [];
    const starts: unknown[] = [];
    joinLobby(link, '<i>Bo</i>', (v) => views.push(v), (s) => starts.push(s));
    link.onOpen();
    expect(JSON.parse(link.sent[0])).toEqual({ t: 'hello', name: 'iBoi' });
    link.onMessage(encode({ t: 'lobby', names: ['Host', 'iBoi'], fragLimit: 8 }));
    link.onMessage(encode({ t: 'start', names: ['Host', 'iBoi'], slot: 1, fragLimit: 8 }));
    link.onMessage(encode({ t: 'start', names: ['Host', 'iBoi'], slot: 1, fragLimit: 8 }));
    expect(views).toEqual([{ names: ['Host', 'iBoi'], fragLimit: 8 }]);
    expect(starts).toEqual([{ names: ['Host', 'iBoi'], slot: 1, fragLimit: 8 }]);
  });

  it('ignores a start with a bad slot', () => {
    const link = new FakeLink();
    const starts: unknown[] = [];
    joinLobby(link, 'Bo', () => undefined, (s) => starts.push(s));
    link.onMessage(JSON.stringify({ t: 'start', names: ['Host', 'Bo'], slot: 0, fragLimit: 8 }));
    expect(starts).toEqual([]);
  });
});
