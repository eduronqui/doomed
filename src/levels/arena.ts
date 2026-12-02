import { parseLevel, type LevelData } from '../sim/level';
import { ARENA_MAP } from './arena.map';
import { CROSS_MAP } from './cross.map';
import { LEVEL3_MUSIC } from './level3.music';
import { LEVEL7_MUSIC } from './level7.music';

export interface ArenaDef {
  title: string;
  darkness: number;
  music: typeof LEVEL3_MUSIC;
  load: () => LevelData;
}

export const ARENA: ArenaDef = {
  title: 'Arena: The Pit',
  darkness: 0.55,
  music: LEVEL3_MUSIC,
  load: () => parseLevel('The Pit', ARENA_MAP),
};

export const CROSS: ArenaDef = {
  title: 'Arena: The Cross',
  darkness: 0.55,
  music: LEVEL7_MUSIC,
  load: () => parseLevel('The Cross', CROSS_MAP),
};

/** The Pit is built for a duel. With 3 or 4 players the match moves to The Cross, which has more room and the grenade launcher. */
export function arenaFor(players: number): ArenaDef {
  return players >= 3 ? CROSS : ARENA;
}
