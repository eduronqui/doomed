import { MAX_PLAYERS, MIN_PLAYERS } from '../sim/players';

export const ROOM_CODE_LENGTH = 6;
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
export const SIGNAL_MESSAGE_MAX = 16 * 1024;
export const SIGNALS_PER_SOCKET_MAX = 200;
export const GUEST_ID_MAX = 9999;
export const ROOM_LIFETIME_MS = 5 * 60 * 1000;
export const ROOM_ACTIONS_PER_WINDOW = 20;
export const RATE_WINDOW_MS = 10 * 60 * 1000;
const SDP_MAX = 12 * 1024;
const CANDIDATE_MAX = 512;
const MID_MAX = 32;
const CODE_PATTERN = new RegExp(`^[${ROOM_CODE_ALPHABET}]{${ROOM_CODE_LENGTH}}$`);

export type SignalRole = 'host' | 'guest';
export type SignalError = 'not-found' | 'full' | 'bad-request' | 'too-many' | 'unreachable';

export type SignalData =
  | { kind: 'offer' | 'answer'; sdp: string }
  | { kind: 'ice'; candidate: string; sdpMid: string | null; sdpMLineIndex: number | null };

/** The host names the guest a signal is for with `to`. A guest never sets `to`: it can only talk to the host. */
export type ClientSignal = { t: 'signal'; data: SignalData; to?: number };

export interface IceServer {
  urls: string[];
  username?: string;
  credential?: string;
}

export type ServerSignal =
  | { t: 'hosted'; code: string }
  | { t: 'joined'; iceServers: IceServer[] }
  | { t: 'peer'; iceServers: IceServer[]; guest: number }
  | { t: 'signal'; data: SignalData; from?: number }
  | { t: 'left'; guest?: number }
  | { t: 'error'; reason: SignalError };

const ERRORS: ReadonlySet<string> = new Set<SignalError>(['not-found', 'full', 'bad-request', 'too-many', 'unreachable']);

export function randomCode(randomIndex: (n: number) => number): string {
  let code = '';
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) code += ROOM_CODE_ALPHABET[randomIndex(ROOM_CODE_ALPHABET.length)];
  return code;
}

export function cleanCode(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 32) return null;
  const code = raw.toUpperCase().replace(/[\s-]/g, '');
  return CODE_PATTERN.test(code) ? code : null;
}

export function admit(role: SignalRole, present: readonly SignalRole[], maxPlayers = MIN_PLAYERS): 'ok' | 'taken' | 'not-found' | 'full' {
  if (role === 'host') return present.includes('host') ? 'taken' : 'ok';
  if (!present.includes('host')) return 'not-found';
  return present.filter((r) => r === 'guest').length >= maxPlayers - 1 ? 'full' : 'ok';
}

export function takeAction(times: readonly number[], now: number): { allowed: boolean; times: number[] } {
  const recent = times.filter((t) => now - t < RATE_WINDOW_MS);
  if (recent.length >= ROOM_ACTIONS_PER_WINDOW) return { allowed: false, times: recent };
  return { allowed: true, times: [...recent, now] };
}

export const FLAGS_PATH = '/api/flags';

export interface Flags {
  versus: boolean;
  maxPlayers: number;
}

/** Deny by default. A dashboard var of type JSON gives `true`; one of type Text gives the string "true". Anything else, a typo or a missing var keeps versus off. */
export function versusEnabled(value: unknown): boolean {
  return value === true || value === 'true';
}

/** The live player limit. It can never go above `MAX_PLAYERS`, the most the code supports. A missing or invalid value gives `MIN_PLAYERS`. */
export function playerLimit(value: unknown): number {
  const n = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < MIN_PLAYERS) return MIN_PLAYERS;
  return Math.min(n, MAX_PLAYERS);
}

export function parseFlags(raw: unknown): Flags {
  const fields = raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return { versus: fields.versus === true, maxPlayers: playerLimit(fields.maxPlayers) };
}

/** A room gives each guest an id from a counter and never reuses one, so a late signal can never reach a newer guest. */
export function isGuestId(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= GUEST_ID_MAX;
}

export function signalLimit(role: SignalRole): number {
  return role === 'host' ? SIGNALS_PER_SOCKET_MAX * (MAX_PLAYERS - 1) : SIGNALS_PER_SOCKET_MAX;
}

export type Route = { to: 'host'; from: number } | { to: 'guest'; guest: number };

/** Where the room sends a signal. The host must name a guest; a guest that names anyone is refused. */
export function route(sender: { role: SignalRole; guest: number | null }, signal: ClientSignal): Route | null {
  if (sender.role === 'host') return signal.to === undefined ? null : { to: 'guest', guest: signal.to };
  if (signal.to !== undefined || sender.guest === null) return null;
  return { to: 'host', from: sender.guest };
}

function parseObject(raw: unknown): Record<string, unknown> | null {
  if (typeof raw !== 'string' || raw.length > SIGNAL_MESSAGE_MAX) return null;
  try {
    const value: unknown = JSON.parse(raw);
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function parseData(raw: unknown): SignalData | null {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const d = raw as Record<string, unknown>;
  if (d.kind === 'offer' || d.kind === 'answer') {
    return typeof d.sdp === 'string' && d.sdp.length > 0 && d.sdp.length <= SDP_MAX ? { kind: d.kind, sdp: d.sdp } : null;
  }
  if (d.kind !== 'ice' || typeof d.candidate !== 'string' || d.candidate.length > CANDIDATE_MAX) return null;
  const sdpMid = d.sdpMid === null || d.sdpMid === undefined ? null : typeof d.sdpMid === 'string' && d.sdpMid.length <= MID_MAX ? d.sdpMid : undefined;
  const index = d.sdpMLineIndex;
  const sdpMLineIndex = index === null || index === undefined ? null : typeof index === 'number' && Number.isInteger(index) && index >= 0 && index < 16 ? index : undefined;
  if (sdpMid === undefined || sdpMLineIndex === undefined) return null;
  return { kind: 'ice', candidate: d.candidate, sdpMid, sdpMLineIndex };
}

export function parseClientSignal(raw: unknown): ClientSignal | null {
  const m = parseObject(raw);
  if (m?.t !== 'signal') return null;
  const data = parseData(m.data);
  if (!data) return null;
  if (m.to === undefined) return { t: 'signal', data };
  return isGuestId(m.to) ? { t: 'signal', data, to: m.to } : null;
}

export function parseServerSignal(raw: unknown): ServerSignal | null {
  const m = parseObject(raw);
  if (!m) return null;
  switch (m.t) {
    case 'hosted': {
      const code = cleanCode(m.code);
      return code ? { t: 'hosted', code } : null;
    }
    case 'joined':
      return { t: m.t, iceServers: parseIceServers(m.iceServers ?? []) ?? [] };
    case 'peer':
      return isGuestId(m.guest) ? { t: m.t, iceServers: parseIceServers(m.iceServers ?? []) ?? [], guest: m.guest } : null;
    case 'left':
      if (m.guest === undefined) return { t: m.t };
      return isGuestId(m.guest) ? { t: m.t, guest: m.guest } : null;
    case 'signal': {
      const data = parseData(m.data);
      if (!data) return null;
      if (m.from === undefined) return { t: 'signal', data };
      return isGuestId(m.from) ? { t: 'signal', data, from: m.from } : null;
    }
    case 'error':
      return typeof m.reason === 'string' && ERRORS.has(m.reason) ? { t: 'error', reason: m.reason as SignalError } : null;
    default:
      return null;
  }
}

const ICE_URL = /^(stun|turn|turns):[A-Za-z0-9.\-:?=&_]+$/;
const ICE_SERVERS_MAX = 4;
const ICE_URLS_MAX = 8;
const ICE_TEXT_MAX = 256;
export const TURN_TTL_SECONDS = 30 * 60;

function iceText(value: unknown): string | undefined | null {
  if (value === undefined) return undefined;
  return typeof value === 'string' && value.length <= ICE_TEXT_MAX ? value : null;
}

export function parseIceServers(raw: unknown): IceServer[] | null {
  const list = Array.isArray(raw) ? raw : raw !== null && typeof raw === 'object' ? [raw] : null;
  if (!list || list.length > ICE_SERVERS_MAX) return null;
  const out: IceServer[] = [];
  for (const item of list) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) return null;
    const entry = item as Record<string, unknown>;
    const urls = typeof entry.urls === 'string' ? [entry.urls] : entry.urls;
    if (!Array.isArray(urls) || urls.length === 0 || urls.length > ICE_URLS_MAX) return null;
    if (!urls.every((u) => typeof u === 'string' && u.length <= ICE_TEXT_MAX && ICE_URL.test(u))) return null;
    const username = iceText(entry.username);
    const credential = iceText(entry.credential);
    if (username === null || credential === null) return null;
    out.push({ urls: urls as string[], ...(username !== undefined && { username }), ...(credential !== undefined && { credential }) });
  }
  return out;
}

export function encodeSignal(message: ClientSignal | ServerSignal): string {
  return JSON.stringify(message);
}

export function isAllowedOrigin(origin: string | null, requestUrl: string): boolean {
  if (!origin) return false;
  try {
    const from = new URL(origin);
    const to = new URL(requestUrl);
    if (from.host === to.host) return true;
    return (from.hostname === 'localhost' || from.hostname === '127.0.0.1') && (to.hostname === 'localhost' || to.hostname === '127.0.0.1');
  } catch {
    return false;
  }
}

export const SIGNAL_ERROR_TEXT: Record<SignalError, string> = {
  'not-found': 'Room not found. Check the code.',
  full: 'Room is full.',
  'bad-request': 'The server did not accept the request.',
  'too-many': 'Too many tries. Wait a few minutes and try again.',
  unreachable: 'Could not reach the server.',
};
