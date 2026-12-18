// Pure registry logic (no I/O) so caps, TTL and eviction are unit-testable with fake time.
import { IDLE_MS, MAX_KEY_LEN, MAX_REGISTRY_ROOMS, MAX_ROOMS, MAX_TRIES, MAX_TRY_KEYS, AWAY_GRACE_MS, RESERVE_MS, TRY_WINDOW_MS, TTL_MS } from "./limits.ts";

export type RoomInfo = { players: number; spectators: number; phase: string; round: number; created: number; at: number; empty?: number };
export type Rooms = Record<string, RoomInfo>;
export type Why = "ttl" | "idle";
const PHASES = ["waiting", "voting", "revealed"];

/** Why a room (or its registry entry) is dead, or null. Reserved-but-empty entries (players 0) use the short reserve window. */
export function expiry(created: number, active: number, players: number, now: number): Why | null {
  if (now - created >= TTL_MS) return "ttl";
  if (now - active >= (players ? IDLE_MS : RESERVE_MS)) return "idle";
  return null;
}
const dead = (r: RoomInfo, now: number) => expiry(r.created, r.at, r.players, now);
export const liveCount = (rooms: Rooms, now: number, except?: string) => Object.entries(rooms).filter(([c, r]) => c !== except && !dead(r, now)).length;

const clamp = (n: number, max: number) => (Number.isFinite(n) ? Math.max(0, Math.min(max, Math.trunc(n))) : 0);

/** Creates or refreshes an entry. A new code is refused when `cap` live rooms exist (expired ones do not count). Runs inside one DO method, so it is atomic. */
export function reserve(rooms: Rooms, code: string, now: number, cap = MAX_ROOMS, info?: Partial<Pick<RoomInfo, "players" | "spectators" | "phase" | "round">>): boolean {
  if (!/^[A-Z0-9]{5}$/.test(code)) return false;
  const old = rooms[code];
  const fresh = !old || !!dead(old, now);
  if (fresh && liveCount(rooms, now, code) >= cap) return false;
  rooms[code] = {
    players: clamp(info?.players ?? (fresh ? 0 : old.players), 20),
    spectators: clamp(info?.spectators ?? (fresh ? 0 : old.spectators), 30),
    phase: PHASES.includes(info?.phase ?? "") ? info!.phase! : fresh ? "waiting" : old.phase,
    round: clamp(info?.round ?? (fresh ? 1 : old.round), 1_000_000),
    created: fresh ? now : old.created,
    at: now,
  };
  // oldest-first eviction beyond the entry cap (expired entries are the oldest in practice)
  const all = Object.entries(rooms);
  if (all.length > MAX_REGISTRY_ROOMS) for (const [c] of all.sort((a, b) => a[1].at - b[1].at).slice(0, all.length - MAX_REGISTRY_ROOMS)) if (c !== code) delete rooms[c];
  return true;
}

/** Records an attempt for key; false once MAX_TRIES were made in the window. Prunes old records and keeps at most MAX_TRY_KEYS keys. */
export function attempt(tries: Record<string, number[]>, rawKey: string, now: number): boolean {
  const key = rawKey.slice(0, MAX_KEY_LEN);
  pruneTries(tries, now);
  const t = tries[key] ?? [];
  if (t.length >= MAX_TRIES) return false;
  tries[key] = [...t, now];
  const keys = Object.keys(tries);
  if (keys.length > MAX_TRY_KEYS) for (const k of keys.sort((a, b) => tries[a].at(-1)! - tries[b].at(-1)!).slice(0, keys.length - MAX_TRY_KEYS)) delete tries[k];
  return true;
}
export function pruneTries(tries: Record<string, number[]>, now: number) {
  for (const [k, t] of Object.entries(tries)) {
    const keep = t.filter((x) => now - x < TRY_WINDOW_MS);
    if (keep.length) tries[k] = keep;
    else delete tries[k];
  }
}

/** Marks a room as left with nobody connected; it is deleted AWAY_GRACE_MS later unless someone rejoins (any reserve/set drops the mark). */
export function markEmpty(rooms: Rooms, code: string, now: number) {
  if (rooms[code]) rooms[code] = { ...rooms[code], players: 0, spectators: 0, empty: now };
}
/** The sweep asks a room to check itself when it was marked empty AWAY_GRACE_MS ago, or has been silent that long (catches sockets that died without a close event). */
export const probeDue = (r: RoomInfo, now: number) => now - (r.empty ?? r.at) >= AWAY_GRACE_MS;
