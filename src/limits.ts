// Every hard limit in one place. All stored state is bounded by these (count, size, age).
const H = 3600_000, D = 24 * H;
export const MAX_ROOMS = 30; // live rooms, enforced atomically in the registry at room creation
export const MAX_PLAYERS = 20; // one room object broadcasts full state to every socket on each change; 20 matches the table layout
export const MAX_SPECTATORS = 30;
export const MAX_SOCKETS = 60; // players + spectators + pending (not yet joined) per room
export const MAX_ROUNDS = 200; // rounds per room; history is at most this many entries
export const MAX_ROOM_BYTES = 32_768; // persisted room JSON (20 players + 30 spectators is ~12 KB)
export const TTL_MS = 7 * D; // every stored record: hard max age from creation
export const IDLE_MS = 2 * D; // a room with no client message/join/leave this long is deleted
export const RESERVE_MS = 10 * 60_000; // a reserved room that never got a player frees its slot after this
export const AWAY_GRACE_MS = 20_000; // a player whose socket closed without Leave keeps seat and vote this long (marked away); the registry sweep waits this long before deleting an all-away room
export const SILENT_KICK_MS = 30_000; // an open socket that sent nothing at all (pings included) this long is closed by the server and treated as away (then the AWAY_GRACE_MS clock runs)
export const SLOW_MS = 10_000; // no message (pings included) from an open socket for this long = slow: the only way others' seats grey besides a closed socket
export const PING_MS = 2000; // client heartbeat; 0.5 msg/s sits far under the 20 msg/s per-connection limit in routes/room/[code].ws.ts, so that limit needs no change
export const LINK_SLOW_MS = 4000; // a client with no pong for this long marks its own link slow (full-page veil)
export const SLOW_RTT_MS = 1500; // a client whose own ping round trip exceeds this reports itself slow
export const SWEEP_MS = H; // registry alarm cadence while anything is stored
export const TOUCH_MS = 60_000; // persist/report room activity at most this often
export const MAX_REGISTRY_ROOMS = 2 * MAX_ROOMS; // entries kept (live + expired awaiting sweep); oldest evicted beyond this
export const MAX_TRY_KEYS = 200; // pit boss attempt records (one per client IP), oldest evicted
export const MAX_TRIES = 5; // pit boss password attempts per window per IP
export const TRY_WINDOW_MS = 60_000;
export const MAX_KEY_LEN = 64; // longest stored IP/key string
export const MAX_BUCKETS = 200; // in-memory per-connection rate limiters
