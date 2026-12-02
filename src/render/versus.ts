import type Phaser from 'phaser';
import { GuestRoom, HostRoom, type Link } from '../net/peer';
import { guestHandshake, hostHandshake } from '../net/handshake';
import type { Role } from './ArenaScene';
import type { GameDeps } from './GameScene';

export function openVersus(scene: Phaser.Scene, deps: GameDeps): void {
  deps.sfx.unlock();
  const kb = scene.input.keyboard!;
  kb.enabled = false;
  kb.disableGlobalCapture();
  let room: HostRoom | GuestRoom | null = null;
  const start = (l: Link, role: Role, names: string[]): void => {
    kb.enabled = true;
    kb.enableGlobalCapture();
    deps.screens.hide();
    deps.music.stop();
    scene.scene.start('arena', { deps, link: l, role, names });
  };
  deps.screens.versus({
    host: (name) => {
      room?.close();
      const host = new HostRoom(window.location);
      room = host;
      let taken = false;
      host.onGuest = (_guest, link) => {
        if (taken) return link.close();
        taken = true;
        link.onClose = () => (taken = false);
        hostHandshake(link, name, (names) => {
          host.stopJoins();
          start(link, 'host', names);
        });
      };
      return host.code;
    },
    join: (name, code, onFail) => {
      room?.close();
      const guest = new GuestRoom(code, window.location);
      room = guest;
      guest.link.onFail = onFail;
      guestHandshake(guest.link, name, (names) => start(guest.link, 'guest', names));
      return guest.joined;
    },
    back: () => {
      room?.close();
      kb.enabled = true;
      kb.enableGlobalCapture();
      scene.scene.restart({ deps });
    },
  });
}

export function startLocalVersus(scene: Phaser.Scene, deps: GameDeps, link: Link, role: 'host' | 'join'): void {
  const go = (names: string[]): void => {
    scene.scene.start('arena', { deps, link, role: role === 'host' ? 'host' : 'guest', names });
  };
  if (role === 'host') hostHandshake(link, 'Host', go);
  else guestHandshake(link, 'Guest', go);
}
