// Pure room logic: no I/O, so it is testable and the WebSocket route stays thin.
export const DECK = ["0", "1", "2", "3", "5", "8", "13", "21", "34", "55", "110", "?", "coffee"] as const;
export type Card = (typeof DECK)[number];
export const HIDDEN: readonly Card[] = ["0", "34", "55", "110"]; // fanned out from "?" in the hand
export const REACTIONS = ["👍", "👎", "😂", "🤔", "😮", "🎉", "☕", "🔥"] as const;
export type Reaction = (typeof REACTIONS)[number];
import { AWAY_GRACE_MS, IDLE_MS, MAX_PLAYERS, MAX_ROUNDS, MAX_ROOM_BYTES, MAX_SPECTATORS, SILENT_KICK_MS, SLOW_MS, TTL_MS } from "./limits.ts";
export { MAX_PLAYERS, MAX_ROUNDS, MAX_SPECTATORS };

export type Player = { id: string; name: string; vote: Card | null; hover: Card | null; seq?: number; voteSeq?: number; rseq?: number; rt?: { n: number; at: number }; cid?: string; seen?: number; away?: number; lag?: boolean };
/** Network status others see. away = socket closed, seat kept for AWAY_GRACE_MS. slow = no sign of life for SLOW_MS on an open socket, or the player reports a slow round trip. */
export type Net = "ok" | "slow" | "away";
export const net = (p: Player, now = Date.now()): Net => (p.away ? "away" : p.lag || now - (p.seen ?? now) >= SLOW_MS ? "slow" : "ok");
export type Phase = "waiting" | "voting" | "revealed";
/** name null = anonymous. */
export type Spectator = { id: string; name: string | null };
/** Result of a finished round: the majority value(s) (several when tied), empty when nobody voted a card. */
export type Done = { round: number; majority: Card[] };
export type Room = { players: Player[]; dealer: string | null; phase: Phase; round: number; history?: Done[]; spectators?: Spectator[]; created?: number; active?: number; revealAgree?: boolean };

export const newRoom = (now = Date.now()): Room => ({ players: [], dealer: null, phase: "waiting", round: 1, created: now, active: now });

/** Hard age limits: 7 days from creation, 2 days without any client message/join/leave. Rooms stored before these fields existed count from now. */
export const roomExpiry = (room: Room, now = Date.now()): "ttl" | "idle" | null =>
  now - (room.created ?? now) >= TTL_MS ? "ttl" : now - (room.active ?? now) >= IDLE_MS ? "idle" : null;
/** Persisted value size guard. */
export const fits = (room: Room) => JSON.stringify(room).length <= MAX_ROOM_BYTES;

// Trim, drop control chars, 1-24 chars. Clients render it as text only.
export function cleanName(raw: string): string | null {
  const s = [...raw.replace(/[\p{Cc}\p{Cf}]/gu, "").trim()].slice(0, 24).join("").trim();
  return s || null;
}

/** cid is the client's secret seat key (never sent to anyone): a socket that presents it inside the grace takes its seat back. */
export function join(room: Room, id: string, name: string, cid?: string, now = Date.now()): boolean {
  if (room.players.some((p) => p.id === id)) return true;
  if (room.players.length >= MAX_PLAYERS) return false;
  room.players.push({ id, name, vote: null, hover: null, cid, seen: now }); // seen from the start: a player who joins and goes silent must still turn slow
  room.dealer ??= id;
  return true;
}

/** Returns the seat held for this cid (away or not), back online. */
export function rejoin(room: Room, cid: string, now = Date.now()): Player | undefined {
  const p = room.players.find((p) => p.cid === cid);
  if (p) { delete p.away; p.seen = now; p.lag = false; }
  return p;
}
/** Socket closed without Leave: the seat and vote stay. */
export function markAway(room: Room, id: string, now = Date.now()): boolean {
  const p = room.players.find((p) => p.id === id);
  if (p) p.away = now;
  return !!p;
}
/** Heartbeat or any message from a player; lag = the player's own report of a slow round trip (only a ping carries it). */
export function seen(room: Room, id: string, now: number, lag?: boolean) {
  const p = room.players.find((p) => p.id === id);
  if (p) { p.seen = now; p.lag = !!lag; } // any message clears a slow report; only a ping can set it
}
/** Open-socket players with no message at all for SILENT_KICK_MS: marked away now (the caller closes their sockets). Returns them. */
export const expireSilent = (room: Room, now = Date.now()): Player[] =>
  room.players.filter((p) => !p.away && now - (p.seen ?? now) >= SILENT_KICK_MS).map((p) => { p.away = now; return p; });
/** Removes players whose grace ran out (dealer handoff as for a Leave). Returns them. */
export const expireAway = (room: Room, now = Date.now()): Player[] =>
  room.players.filter((p) => p.away && now - p.away >= AWAY_GRACE_MS).flatMap((p) => leave(room, p.id) ?? []);
/** True while at least one player has a live socket. */
export const connected = (room: Room) => room.players.some((p) => !p.away);

/** Removes the player; the next player becomes dealer if the dealer left (a connected one if there is one). Returns the leaver. */
export function leave(room: Room, id: string): Player | undefined {
  const i = room.players.findIndex((p) => p.id === id);
  if (i < 0) return;
  const [gone] = room.players.splice(i, 1);
  if (room.dealer === id) room.dealer = (room.players.find((p) => !p.away) ?? room.players[0])?.id ?? null;
  return gone;
}

/** What to do once someone has been removed. Rule: players left -> keep. No players: spectators present -> delete now (they are closed);
 * nobody at all -> delete now after an explicit Leave, else keep for AWAY_GRACE_MS (socket closed: refresh or network drop) and let the registry sweep delete it. */
export const roomEnds = (room: Room, explicit: boolean): "keep" | "delete" | "grace" =>
  room.players.length ? "keep" : room.spectators?.length || explicit ? "delete" : "grace";

/** Rooms stored by older versions: spectators were bare ids. */
export function fix(room: Room) {
  room.phase ??= "waiting";
  room.created ??= Date.now();
  room.active ??= Date.now();
  room.spectators = (room.spectators ?? []).map((s) => (typeof s === "string" ? { id: s, name: null } : s));
}

/** Spectators are watchers only: not in players[], never dealer. A room must have players to be watched. Empty/missing name = anonymous. */
export function watch(room: Room, id: string, name?: string | null): boolean {
  room.spectators ??= [];
  if (room.spectators.some((s) => s.id === id)) return true;
  if (!room.players.length || room.spectators.length >= MAX_SPECTATORS) return false;
  room.spectators.push({ id, name: name ? cleanName(name) : null });
  return true;
}
export function unwatch(room: Room, id: string): boolean {
  const i = room.spectators?.findIndex((s) => s.id === id) ?? -1;
  if (i < 0) return false;
  room.spectators!.splice(i, 1);
  return true;
}

/** Players and dealer only (spectators cannot react), any phase. Fixed emoji set, 1/s refill with burst 3. Returns the broadcast message or null. */
export function react(room: Room, id: string, emoji: Reaction, now = Date.now()) {
  const p = room.players.find((p) => p.id === id);
  if (!p || !REACTIONS.includes(emoji)) return null;
  const rt = p.rt ?? { n: 3, at: now };
  rt.n = Math.min(3, rt.n + (now - rt.at) / 1000);
  rt.at = now;
  p.rt = rt;
  if (rt.n < 1) return null;
  rt.n--;
  return { type: "react" as const, playerId: id, emoji, seq: (p.rseq = (p.rseq ?? 0) + 1) };
}

/** Dealer wipes every pick while voting (a revealed round is over). */
export function clear(room: Room, id: string): boolean {
  if (room.dealer !== id || room.phase !== "voting") return false;
  for (const p of room.players) {
    if (p.vote) p.voteSeq = (p.voteSeq ?? 0) + 1;
    p.vote = p.hover = null;
  }
  delete room.revealAgree;
  return true;
}

/** The hand, one entry per deck slot: the played card lives on the seat or in its row, never in two places, and its slot stays as a gap (null). */
export const handCards = (vote: Card | null): (Card | null)[] => DECK.map((c) => (c === vote ? null : c));

/** True when two or more players show a 110 (the whole table catches fire). */
export const inferno = (votes: (Card | null)[]) => votes.filter((v) => v === "110").length >= 2;

export function vote(room: Room, id: string, card: Card): boolean {
  const p = room.players.find((p) => p.id === id);
  if (!p || room.phase === "waiting") return false; // after reveal votes are public, so players may still change their card
  p.vote = card;
  p.voteSeq = (p.voteSeq ?? 0) + 1; // every vote (even the same card) bumps it, so clients replay the face-down card; it never carries the value
  return true;
}

export function reveal(room: Room, id: string): boolean {
  if (room.dealer !== id || room.phase !== "voting" || !room.players.some((p) => p.vote)) return false;
  room.phase = "revealed";
  room.revealAgree = groupRows(room.players.map((p) => ({ id: p.id, vote: p.vote }))).consensus; // agreement BEFORE anyone moves; "?" counts as a value like a row
  return true;
}

/** Dealer starts a round: from waiting, or from revealed (next round, votes cleared). */
export function deal(room: Room, id: string): boolean {
  if (room.dealer !== id || room.phase === "voting" || (room.phase === "revealed" && room.round >= MAX_ROUNDS)) return false;
  if (room.phase === "revealed") {
    (room.history ??= []).push({ round: room.round, majority: groupRows(room.players.map((p) => ({ id: p.id, vote: p.vote }))).rows.filter((r) => r.majority).map((r) => r.card) }); // final votes: they may change after the reveal
    room.round++;
  }
  room.phase = "voting";
  delete room.revealAgree;
  for (const p of room.players) p.vote = p.hover = null;
  return true;
}

/** Records a hover. Returns the only thing others may learn (hover moved or ended), never which card; null if nothing changed. */
export function hover(room: Room, id: string, card: Card | null) {
  const p = room.players.find((p) => p.id === id);
  if (!p || room.phase !== "voting" || p.hover === card) return null;
  p.hover = card;
  return { type: "hover" as const, playerId: id, on: card !== null, seq: (p.seq = (p.seq ?? 0) + 1) };
}

/** Average of numeric votes, and whether every vote is the same card. */
export function stats(room: Room) {
  const votes = room.players.flatMap((p) => (p.vote && p.vote !== "coffee" ? [p.vote] : [])); // coffee voters are on a break
  const nums = votes.map(Number).filter((n) => Number.isFinite(n) && votes.length);
  return {
    average: nums.length ? Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 10) / 10 : null,
    consensus: votes.length > 1 && votes.every((v) => v === votes[0]) ? votes[0] : null,
  };
}

const isNum = (c: Card) => c !== "?" && c !== "coffee";
/**
 * One row per distinct vote (coffee voters left out), in deck order. Majority = largest row (ties: all tied). Outlier = numeric row more than
 * one deck step from every numeric majority row; "?" is never an outlier. Consensus = 2+ voters, one row.
 */
export function groupRows(allVotes: { id: string; vote: Card | null }[]) {
  const votes = allVotes.filter((v) => v.vote !== "coffee");
  const rows = DECK.flatMap((card) => {
    const ids = votes.filter((v) => v.vote === card).map((v) => v.id);
    return ids.length ? [{ card, ids }] : [];
  });
  const max = Math.max(0, ...rows.map((r) => r.ids.length));
  const anchors = rows.filter((r) => r.ids.length === max && isNum(r.card)).map((r) => DECK.indexOf(r.card));
  const tied = rows.filter((r) => r.ids.length === max).length > 1;
  return {
    rows: rows.map((r) => ({
      ...r,
      majority: r.ids.length === max,
      tied: tied && r.ids.length === max,
      outlier: isNum(r.card) && anchors.length > 0 && anchors.every((a) => Math.abs(a - DECK.indexOf(r.card)) > 1),
    })),
    consensus: rows.length === 1 && rows[0].ids.length > 1,
  };
}

/** What a client may see. A vote value only appears after reveal; before that, just `voted` (and `coffee`). */
export function view(room: Room, you: string, now = Date.now()) {
  return {
    type: "state" as const,
    you,
    dealer: room.dealer,
    phase: room.phase,
    revealed: room.phase === "revealed",
    revealAgree: room.phase === "revealed" && !!room.revealAgree, // everyone was on one row at the moment of the reveal
    round: room.round,
    history: room.history ?? [],
    spectators: (room.spectators ?? []).map((s) => ({ id: s.id, name: s.name })), // name null = anonymous
    players: room.players.map((p) => ({
      id: p.id,
      name: p.name,
      voted: !!p.vote,
      net: net(p, now),
      coffee: p.vote === "coffee", // the one value shown face-up during voting
      voteSeq: p.voteSeq ?? 0,
      vote: room.phase === "revealed" ? p.vote : null,
    })),
    stats: room.phase === "revealed" ? stats(room) : null,
  };
}
