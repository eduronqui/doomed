export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 4;

export const TEAMS = [
  { id: 'green', tint: 0x6fa056, color: '#30d030' },
  { id: 'blue', tint: 0x5c83cb, color: '#4a9aff' },
  { id: 'orange', tint: 0xc47a32, color: '#ff9a3a' },
  { id: 'purple', tint: 0x9468c4, color: '#c690ff' },
] as const;

export type Team = (typeof TEAMS)[number];
export type TeamId = Team['id'];
export type Slot = number;

export const HOST_SLOT: Slot = 0;

export function isSlot(value: unknown, count: number = MAX_PLAYERS): value is Slot {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < count;
}

export function teamOf(slot: Slot): Team {
  const team = TEAMS[slot];
  if (!team) throw new Error(`No team color for player slot ${slot}`);
  return team;
}
