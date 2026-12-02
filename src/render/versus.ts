import type Phaser from 'phaser';
import { PeerLink, type Link } from '../net/peer';
import { guestHandshake, hostHandshake } from '../net/handshake';
import type { Role } from './ArenaScene';
import type { GameDeps } from './GameScene';

export function openVersus(scene: Phaser.Scene, deps: GameDeps): void {
  deps.sfx.unlock();
  const kb = scene.input.keyboard!;
  kb.enabled = false;
  kb.disableGlobalCapture();
  let link: PeerLink | null = null;
  const start = (l: Link, role: Role, names: string[]): void => {
    kb.enabled = true;
    kb.enableGlobalCapture();
    deps.screens.hide();
    deps.music.stop();
    scene.scene.start('arena', { deps, link: l, role, names });
  };
  deps.screens.versus({
    host: (name, onFail) => {
      link?.close();
      const made = PeerLink.host(window.location);
      link = made.link;
      made.link.onFail = onFail;
      hostHandshake(made.link, name, (names) => start(made.link, 'host', names));
      return made.code;
    },
    join: (name, code, onFail) => {
      link?.close();
      const made = PeerLink.join(code, window.location);
      link = made.link;
      made.link.onFail = onFail;
      guestHandshake(made.link, name, (names) => start(made.link, 'guest', names));
      return made.joined;
    },
    back: () => {
      link?.close();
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
