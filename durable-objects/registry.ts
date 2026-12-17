import { defineDurableState } from "void/durable";
import { env } from "void/env";
import { SWEEP_MS } from "../src/limits";
import { attempt, expiry, pruneTries, reserve, type RoomInfo, type Rooms } from "../src/registry";

export type { RoomInfo };

// One global registry of live rooms (room objects report here), the 30-room cap, and the pit boss login attempt limiter.
// Everything in it expires: an alarm sweeps hourly while anything is stored, killing rooms that hit the 7-day or 2-day idle limit
// (room objects have no alarm hook in Void, so the registry is the sweeper) and pruning attempt records.
type State = { rooms: Rooms; tries: Record<string, number[]> };
type Ctx = { state: State; storage: { getAlarm(): Promise<number | null> }; setAlarm(t: number): Promise<void>; deleteAlarm(): Promise<void> };

// Keeps one alarm pending while any record exists; nothing stored means no alarm.
async function arm(c: Ctx) {
  if (!Object.keys(c.state.rooms).length && !Object.keys(c.state.tries).length) return c.deleteAlarm();
  if ((await c.storage.getAlarm()) === null) await c.setAlarm(Date.now() + SWEEP_MS);
}

export const Registry = defineDurableState({
  initialState: { rooms: {}, tries: {} } as State,
  methods: {
    /** Atomic: takes a slot for a new room, or refreshes an existing one. False = all tables are full. */
    async reserve(c, code: string) {
      const ok = reserve(c.state.rooms, code, Date.now());
      if (ok) await arm(c as unknown as Ctx);
      return ok;
    },
    async set(c, code: string, info: Omit<RoomInfo, "at" | "created">) {
      const ok = reserve(c.state.rooms, code, Date.now(), undefined, info);
      if (ok) await arm(c as unknown as Ctx);
      return ok;
    },
    remove(c, code: string) {
      delete c.state.rooms[code];
    },
    list(c) {
      const now = Date.now();
      return Object.entries(c.state.rooms).filter(([, r]) => !expiry(r.created, r.at, r.players, now)).map(([code, r]) => ({ code, players: r.players, spectators: r.spectators, phase: r.phase, round: r.round })).sort((a, b) => a.code.localeCompare(b.code));
    },
    /** Counts a password attempt for this key; false once 5 were made in the last minute. */
    async attempt(c, key: string) {
      const ok = attempt(c.state.tries, key, Date.now());
      await arm(c as unknown as Ctx);
      return ok;
    },
  },
  async alarm(c) {
    const now = Date.now();
    const ns = (c.env as unknown as { RoomCodeWs: DurableObjectNamespace }).RoomCodeWs;
    for (const [code, r] of Object.entries(c.state.rooms)) {
      const why = expiry(r.created, r.at, r.players, now);
      if (!why) continue;
      // The room re-checks its own record before deleting. If the call fails, the entry stays and is retried next sweep.
      const res = await ns.get(ns.idFromName(`code=${code}`)).fetch(`https://void.local/room/${code}`, { method: "POST", headers: { "x-pitboss": String(env.PIT_BOSS_PASSWORD), "x-reason": why } }).catch(() => null);
      if (res?.ok) delete c.state.rooms[code];
    }
    pruneTries(c.state.tries, now);
    await arm(c as unknown as Ctx);
  },
});

export default Registry;
