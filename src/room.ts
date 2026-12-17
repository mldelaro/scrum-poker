// Pure room logic: no I/O, so it is testable and the WebSocket route stays thin.
export const DECK = ["0", "1", "2", "3", "5", "8", "13", "21", "?", "coffee"] as const;
export type Card = (typeof DECK)[number];
export const MAX_PLAYERS = 20;

export type Player = { id: string; name: string; vote: Card | null; hover: Card | null; seq?: number };
export type Room = { players: Player[]; dealer: string | null; revealed: boolean; round: number };

export const newRoom = (): Room => ({ players: [], dealer: null, revealed: false, round: 1 });

// Trim, drop control chars, 1-24 chars. Clients render it as text only.
export function cleanName(raw: string): string | null {
  const s = [...raw.replace(/[\p{Cc}\p{Cf}]/gu, "").trim()].slice(0, 24).join("").trim();
  return s || null;
}

export function join(room: Room, id: string, name: string): boolean {
  if (room.players.some((p) => p.id === id)) return true;
  if (room.players.length >= MAX_PLAYERS) return false;
  room.players.push({ id, name, vote: null, hover: null });
  room.dealer ??= id;
  return true;
}

/** Removes the player; the next player becomes dealer if the dealer left. Returns the leaver. */
export function leave(room: Room, id: string): Player | undefined {
  const i = room.players.findIndex((p) => p.id === id);
  if (i < 0) return;
  const [gone] = room.players.splice(i, 1);
  if (room.dealer === id) room.dealer = room.players[0]?.id ?? null;
  return gone;
}

export function vote(room: Room, id: string, card: Card): boolean {
  const p = room.players.find((p) => p.id === id);
  if (!p || room.revealed) return false;
  p.vote = card;
  return true;
}

export function reveal(room: Room, id: string): boolean {
  if (room.dealer !== id || room.revealed || !room.players.some((p) => p.vote)) return false;
  room.revealed = true;
  return true;
}

export function reset(room: Room, id: string): boolean {
  if (room.dealer !== id) return false;
  room.revealed = false;
  room.round++;
  for (const p of room.players) p.vote = p.hover = null;
  return true;
}

/** Records a hover. Returns the only thing others may learn (hover moved or ended), never which card; null if nothing changed. */
export function hover(room: Room, id: string, card: Card | null) {
  const p = room.players.find((p) => p.id === id);
  if (!p || room.revealed || p.hover === card) return null;
  p.hover = card;
  return { type: "hover" as const, playerId: id, on: card !== null, seq: (p.seq = (p.seq ?? 0) + 1) };
}

/** Average of numeric votes, and whether every vote is the same card. */
export function stats(room: Room) {
  const votes = room.players.flatMap((p) => (p.vote ? [p.vote] : []));
  const nums = votes.map(Number).filter((n) => Number.isFinite(n) && votes.length);
  return {
    average: nums.length ? Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 10) / 10 : null,
    consensus: votes.length > 1 && votes.every((v) => v === votes[0]) ? votes[0] : null,
  };
}

/** What a client may see. A vote value only appears after reveal; before that, just `voted`. */
export function view(room: Room, you: string) {
  return {
    type: "state" as const,
    you,
    dealer: room.dealer,
    revealed: room.revealed,
    round: room.round,
    players: room.players.map((p) => ({
      id: p.id,
      name: p.name,
      voted: !!p.vote,
      vote: room.revealed ? p.vote : null,
    })),
    stats: room.revealed ? stats(room) : null,
  };
}
