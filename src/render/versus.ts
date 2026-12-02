import type Phaser from 'phaser';
import { GuestRoom, HostRoom, type Link } from '../net/peer';
import { HostLobby, joinLobby } from '../net/lobby';
import { HOST_SLOT } from '../sim/players';
import type { LobbyEvents } from '../ui/screens';
import type { ArenaInit } from './ArenaScene';
import type { GameDeps } from './GameScene';

const HOST_LEFT = 'The host left.';

export function openVersus(scene: Phaser.Scene, deps: GameDeps): void {
  deps.sfx.unlock();
  const kb = scene.input.keyboard!;
  kb.enabled = false;
  kb.disableGlobalCapture();
  let host: { room: HostRoom; lobby: HostLobby } | null = null;
  let guest: GuestRoom | null = null;
  const leave = (): void => {
    host?.lobby.close();
    host?.room.close();
    guest?.close();
    host = null;
    guest = null;
  };
  const start = (init: Omit<ArenaInit, 'deps'>): void => {
    kb.enabled = true;
    kb.enableGlobalCapture();
    deps.screens.hide();
    deps.music.stop();
    scene.scene.start('arena', { deps, ...init } satisfies ArenaInit);
  };
  const maxPlayers = deps.flags.maxPlayers;
  deps.screens.versus({
    maxPlayers,
    host: (name, events: LobbyEvents) => {
      leave();
      const room = new HostRoom(window.location);
      const lobby = new HostLobby(name, maxPlayers);
      host = { room, lobby };
      lobby.onChange = (view) => events.onLobby(view, lobby.canStart, lobby.connecting);
      room.onGuest = (_guest, link) => (lobby.isFull ? link.close() : lobby.add(link));
      room.onRoomClosed = () => events.onRoomClosed();
      return room.code.then((code) => {
        events.onLobby(lobby.view, lobby.canStart, lobby.connecting);
        return code;
      });
    },
    setFragLimit: (limit) => {
      if (host) host.lobby.fragLimit = limit;
    },
    start: () => {
      if (!host) return;
      const match = host.lobby.start();
      if (!match) return;
      host.room.stopJoins();
      start({ role: 'host', names: match.names, local: HOST_SLOT, fragLimit: match.fragLimit, links: match.links });
    },
    join: (name, code, events: LobbyEvents) => {
      leave();
      const room = new GuestRoom(code, window.location);
      guest = room;
      room.link.onFail = events.onFail;
      joinLobby(
        room.link,
        name,
        (view) => events.onLobby(view, false, 0),
        (s) => start({ role: 'guest', names: s.names, local: s.slot, fragLimit: s.fragLimit, links: new Map([[HOST_SLOT, room.link]]) }),
      );
      return room.joined.then(() => {
        room.link.onClose = () => events.onFail(HOST_LEFT);
      });
    },
    back: () => {
      leave();
      kb.enabled = true;
      kb.enableGlobalCapture();
      scene.scene.restart({ deps });
    },
  });
}

/** Dev only: two tabs on one machine, through a BroadcastChannel. The match starts as soon as the guest says hello. */
export function startLocalVersus(scene: Phaser.Scene, deps: GameDeps, link: Link, role: 'host' | 'join'): void {
  if (role === 'join') {
    joinLobby(link, 'Guest', () => undefined, (s) => scene.scene.start('arena', { deps, role: 'guest', names: s.names, local: s.slot, fragLimit: s.fragLimit, links: new Map([[HOST_SLOT, link]]) } satisfies ArenaInit));
    return;
  }
  const lobby = new HostLobby('Host', 2);
  lobby.onChange = () => {
    const match = lobby.start();
    if (match) scene.scene.start('arena', { deps, role: 'host', names: match.names, local: HOST_SLOT, fragLimit: match.fragLimit, links: match.links } satisfies ArenaInit);
  };
  lobby.add(link);
}
