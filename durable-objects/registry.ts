import { defineDurableState } from "void/durable";

export type RoomInfo = { players: number; spectators: number; phase: string; round: number; at: number };
const STALE = 12 * 3600_000; // a room object that vanished without telling us drops off the list
const WINDOW = 60_000, MAX_TRIES = 5;

// One global registry of live rooms (room objects report here) plus the pit boss login attempt limiter.
export const Registry = defineDurableState({
  initialState: { rooms: {} as Record<string, RoomInfo>, tries: {} as Record<string, number[]> },
  methods: {
    set(c, code: string, info: Omit<RoomInfo, "at">) {
      c.state.rooms[code] = { ...info, at: Date.now() };
    },
    remove(c, code: string) {
      delete c.state.rooms[code];
    },
    list(c) {
      const now = Date.now();
      return Object.entries(c.state.rooms).filter(([, r]) => now - r.at < STALE).map(([code, r]) => ({ code, ...r })).sort((a, b) => a.code.localeCompare(b.code));
    },
    /** Counts a password attempt for this key; false once 5 were made in the last minute. */
    attempt(c, key: string) {
      const now = Date.now();
      for (const [k, t] of Object.entries(c.state.tries)) if (!t.some((x) => now - x < WINDOW)) delete c.state.tries[k];
      const t = (c.state.tries[key] ?? []).filter((x) => now - x < WINDOW);
      if (t.length >= MAX_TRIES) return false;
      c.state.tries[key] = [...t, now];
      return true;
    },
  },
});

export default Registry;
