import { z } from "zod";
import { env } from "void/env";
import { defineRoom } from "void/ws";
import { same } from "../../src/same";
import { Registry } from "../../durable-objects/registry";
import { clear, cleanName, connected, deal, DECK, expireAway, expireSilent, fits, fix, hover, join, leave, markAway, MAX_ROUNDS, net, newRoom, react, REACTIONS, rejoin, reveal, roomEnds, roomExpiry, seen, unwatch, view, vote, watch, type Player, type Room } from "../../src/room";
import { AWAY_GRACE_MS, MAX_BUCKETS, MAX_SOCKETS, TOUCH_MS } from "../../src/limits";

const Card = z.enum(DECK);
const Client = z.discriminatedUnion("type", [
  z.object({ type: z.literal("join"), name: z.string().max(100), cid: z.string().regex(/^[A-Za-z0-9-]{16,64}$/).optional() }), // cid: secret seat key kept by the client so a reconnect gets its seat back
  z.object({ type: z.literal("ping"), slow: z.boolean().optional() }), // heartbeat; slow = the client measured a round trip over SLOW_RTT_MS
  z.object({ type: z.literal("hover"), card: Card.nullable() }),
  z.object({ type: z.literal("vote"), card: Card }),
  z.object({ type: z.literal("reveal") }),
  z.object({ type: z.literal("deal") }),
  z.object({ type: z.literal("leave") }),
  z.object({ type: z.literal("watch"), name: z.string().max(100).optional() }), // spectator: sees the room, takes no part; no name = anonymous
  z.object({ type: z.literal("clear") }),
  z.object({ type: z.literal("react"), emoji: z.enum(REACTIONS) }),
]);
// Server messages are built by `view()`, which only includes vote values after reveal.
const Server = z.union([
  z.looseObject({ type: z.literal("state") }),
  z.object({ type: z.literal("pong") }),
  z.object({ type: z.literal("hover"), playerId: z.string(), on: z.boolean(), seq: z.number() }),
  z.object({ type: z.literal("react"), playerId: z.string(), emoji: z.enum(REACTIONS), seq: z.number() }),
  z.object({ type: z.literal("closed"), reason: z.enum(["pitboss", "idle", "ttl", "tables", "empty"]) }),
  z.object({ type: z.literal("note"), kind: z.enum(["join", "leave", "dealer"]), name: z.string() }),
  z.object({ type: z.literal("error"), code: z.enum(["full", "rejoin", "name", "noroom", "rounds"]) }),
]);

// Room state lives in this Durable Object (cached here, mirrored in its storage so it
// survives hibernation) and is deleted when the last player leaves.
const rooms = new Map<string, Room>();
// shortcut: per-connection limiter is in memory, resets on hibernation; fine for abuse damping.
const buckets = new Map<string, { tokens: number; at: number; hoverAt: number }>();

function allow(connId: string, hover: boolean) {
  const now = Date.now();
  if (buckets.size >= MAX_BUCKETS && !buckets.has(connId)) buckets.delete(buckets.keys().next().value!); // oldest out
  const b = buckets.get(connId) ?? { tokens: 30, at: now, hoverAt: 0 };
  buckets.set(connId, b);
  b.tokens = Math.min(30, b.tokens + ((now - b.at) / 1000) * 20); // 20 msgs/s, burst 30
  b.at = now;
  if (hover) {
    if (now - b.hoverAt < 95) return false; // ~10 hover updates/s
    b.hoverAt = now;
  }
  if (b.tokens < 1) return false;
  b.tokens--;
  return true;
}

// Tells the registry (pit boss list) about this room. Best effort: a registry hiccup must not break the game.
const touched = new Map<string, number>(); // last time activity was persisted/reported (throttle)
const report = (code: string, room: Room) =>
  (room.players.length ? Registry.get("all").set(code, { players: room.players.length, spectators: room.spectators?.length ?? 0, phase: room.phase, round: room.round }) : Registry.get("all").remove(code)).catch(() => {});

// A seat is keyed by the player id, not the socket id: a reconnect with the same cid gets a new socket on the old seat.
const pid = (c: { id: string; state?: unknown }) => (c.state as { pid?: string } | undefined)?.pid ?? c.id;
// Last broadcast net status per room: a status change (slow/ok) is pushed when a heartbeat notices it. shortcut: in memory, a hibernated room re-sends once.
const netSig = new Map<string, string>();
const sig = (room: Room, now: number) => room.players.map((p) => net(p, now)[0]).join("");

// Announces the new state to everyone connected.
const push = async (ctx: Hook, room: Room, now = Date.now()) => {
  netSig.set(ctx.id, sig(room, now));
  await Promise.all([...ctx.room.getConnections()].map((c) => c.send(view(room, pid(c), now))));
};

// Tail of every removal (Leave, away, grace expiry): persist, tell the rest, hand off the dealer, end an empty room.
async function settle(ctx: Hook, room: Room, gone: Player[], before: string | null, explicit: boolean) {
  const rest = [...ctx.room.getConnections()];
  const end = roomEnds(room, explicit);
  if (end === "delete") {
    rooms.delete(ctx.id);
    touched.delete(ctx.id);
    netSig.delete(ctx.id);
    await ctx.storage.deleteAll();
    await report(ctx.params.code!, room);
    await Promise.all(rest.map((c) => c.send({ type: "closed", reason: "empty" }).catch(() => {}))); // only spectators can be left: they go home
    return void (await Promise.all(rest.map((c) => { buckets.delete(c.id); return c.close(1000, "ended"); })));
  }
  rooms.set(ctx.id, room);
  await ctx.storage.put("room", room);
  if (!room.players.length || !connected(room)) await Registry.get("all").empty(ctx.params.code!).catch(() => {}); // only away seats left: the sweep expires them after the grace
  else void report(ctx.params.code!, room);
  for (const g of gone) await Promise.all(rest.map((c) => c.send({ type: "note", kind: "leave", name: g.name })));
  const d = room.players.find((p) => p.id === room.dealer);
  if (room.dealer !== before && d) await Promise.all(rest.map((c) => c.send({ type: "note", kind: "dealer", name: d.name })));
  await push(ctx, room);
}

// Drops players whose away grace ran out. True when something changed.
async function reap(ctx: Hook, room: Room, now: number) {
  const before = room.dealer;
  const gone = expireAway(room, now), quiet = expireSilent(room, now);
  for (const c of ctx.room.getConnections()) if (quiet.some((p) => p.id === pid(c))) await c.close(1000, "silent"); // onClose then keeps the seat as away (the 20s grace runs from here)
  if (!gone.length && !quiet.length) return false;
  await settle(ctx, room, gone, before, true); // nobody left at all: the room ends now
  return true;
}

// Leave button: removes the seat now. Socket close: the player stays as "away" (seat and vote kept) until the grace runs out. Spectators are removed either way.
async function drop(ctx: Hook, conn: { id: string; state?: unknown }, explicit = false) {
  buckets.delete(conn.id);
  const room = rooms.get(ctx.id) ?? (await ctx.storage.get<Room>("room"));
  if (!room) return;
  const id = pid(conn);
  if (!explicit && [...ctx.room.getConnections()].some((c) => c.id !== conn.id && pid(c) === id)) return; // the seat already reconnected on another socket
  const now = Date.now();
  const before = room.dealer;
  let gone: Player[] = [];
  if (!explicit && markAway(room, id, now)) { /* seat kept */ }
  else {
    const g = leave(room, id);
    if (g) gone = [g];
    else if (!unwatch(room, id)) return;
  }
  room.active = now; // leaving counts as activity
  await settle(ctx, room, gone, before, explicit);
}

type Hook = Parameters<NonNullable<Parameters<typeof defineRoom>[0]["onClose"]>>[0];
// Deletes the room completely: tells everyone why, closes their sockets (except `keep`), wipes storage and the registry entry.
// sweep = called by the registry alarm: the registry drops the entry itself (calling back into it while its alarm runs would deadlock).
async function wipe(ctx: Hook, reason: "pitboss" | "idle" | "ttl" | "empty", keep?: string, sweep = false) {
  rooms.delete(ctx.id);
  touched.delete(ctx.id);
  netSig.delete(ctx.id);
  await ctx.storage.deleteAll();
  const all = [...ctx.room.getConnections()].filter((c) => c.id !== keep);
  await Promise.all(all.map((c) => c.send({ type: "closed", reason }).catch(() => {})));
  await Promise.all(all.map((c) => { buckets.delete(c.id); return c.close(1000, "closed"); }));
  if (!sweep) await Registry.get("all").remove(ctx.params.code!).catch(() => {});
}

export default defineRoom({
  messages: { client: Client, server: Server },
  onBeforeConnect(ctx) {
    if (!/^[A-Z0-9]{5}$/.test(ctx.params.code ?? "")) return new Response("Bad room code", { status: 404 });
    if ([...ctx.room.getConnections()].length >= MAX_SOCKETS) return new Response("Room is full", { status: 429 });
  },
  async onMessage(ctx, msg) {
    const { connection: me, room: hub } = ctx;
    const id = pid(me);
    if (!allow(me.id, msg.type === "hover")) return;
    let room = rooms.get(ctx.id) ?? (await ctx.storage.get<Room>("room"));
    const now = Date.now();
    const dead = room && roomExpiry(room, now); // age is checked on every message too, not only by the registry sweep
    if (dead) {
      await wipe(ctx, dead, me.id);
      room = undefined;
    }
    if (msg.type === "ping") { // heartbeat: not activity (an open idle tab must not keep a room alive), never creates a room
      await me.send({ type: "pong" });
      if (!room) return;
      rooms.set(ctx.id, room);
      seen(room, id, now, msg.slow);
      if (!(await reap(ctx, room, now)) && netSig.get(ctx.id) !== sig(room, now)) await push(ctx, room, now);
      return;
    }
    if (msg.type === "watch" && !room?.players.length) { // never creates a room
      await me.send({ type: "error", code: "noroom" });
      return me.close(1008, "noroom");
    }
    room ??= newRoom();
    fix(room); // rooms stored by older versions
    rooms.set(ctx.id, room);
    room.active = now; // any client message counts as activity; persisted at most once a minute
    seen(room, id, now); // before the reap: a sender is never "silent"
    if (await reap(ctx, room, now) && !room.players.length) { room = newRoom(now); rooms.set(ctx.id, room); } // grace-expired away seats go before this message is handled; nobody left: a fresh room
    if (netSig.has(ctx.id) && netSig.get(ctx.id) !== sig(room, now)) await push(ctx, room, now); // a message from a slow player: ok again, tell the room now
    if (now - (touched.get(ctx.id) ?? 0) >= TOUCH_MS && room.players.length) {
      touched.set(ctx.id, now);
      await ctx.storage.put("room", room);
      void report(ctx.params.code!, room);
    }

    const sendAll = () => push(ctx, room);
    const save = async () => {
      if (!fits(room)) throw new Error("room too large"); // unreachable with the player/spectator caps; hard guard
      touched.set(ctx.id, now);
      await ctx.storage.put("room", room);
    };

    if (msg.type === "join") {
      const back = msg.cid ? rejoin(room, msg.cid, now) : undefined; // same client inside the grace: its seat, vote and role come back
      if (back) {
        me.setState({ pid: back.id });
        await save();
        void report(ctx.params.code!, room);
        return void (await sendAll());
      }
      const name = cleanName(msg.name);
      if (!name) return me.send({ type: "error", code: "name" });
      if (!room.players.length && !(await Registry.get("all").reserve(ctx.params.code!).catch(() => false))) { // new room: take one of the 30 slots first
        rooms.delete(ctx.id);
        await me.send({ type: "error", code: "full" });
        await me.send({ type: "closed", reason: "tables" });
        return me.close(1008, "full");
      }
      if (!join(room, me.id, name, msg.cid, now)) {
        await me.send({ type: "error", code: "full" });
        return me.close(1008, "full");
      }
      await save();
      void report(ctx.params.code!, room);
      await hub.broadcast({ type: "note", kind: "join", name }, [me.id]);
      return void (await sendAll());
    }

    if (msg.type === "watch") {
      if (!watch(room, me.id, msg.name)) {
        await me.send({ type: "error", code: "full" });
        return me.close(1008, "full");
      }
      await save();
      void report(ctx.params.code!, room);
      return void (await sendAll());
    }

    if (msg.type === "leave") {
      await drop(ctx, me, true);
      return me.close(1000, "left");
    }

    const player = room.players.find((p) => p.id === id);
    const spectator = room.spectators?.some((s) => s.id === id);
    if (!player && !spectator) return me.send({ type: "error", code: "rejoin" });

    if (!player) return; // spectators watch only: no votes, hovers or reactions

    if (msg.type === "react") {
      const r = react(room, id, msg.emoji);
      if (r) await hub.broadcast(r);
      return;
    }

    if (msg.type === "hover") {
      const h = hover(room, id, msg.card); // not persisted: cosmetic only. Others learn that it moved, never which card.
      if (h) await hub.broadcast(h, [me.id]);
      return;
    }
    // A pick/clear ends hover at the source (the picked card unmounts, so no pointerleave ever arrives): others drop the marker now.
    const ends = msg.type === "vote" || msg.type === "clear" ? (msg.type === "vote" ? [id] : room.players.map((p) => p.id)).flatMap((id) => hover(room, id, null) ?? []) : [];
    const ok = msg.type === "clear" ? clear(room, id) : msg.type === "vote" ? vote(room, id, msg.card) : msg.type === "reveal" ? reveal(room, id) : deal(room, id);
    if (!ok && msg.type === "deal" && room.dealer === id && room.phase === "revealed" && room.round >= MAX_ROUNDS) return me.send({ type: "error", code: "rounds" });
    if (ok) {
      await save();
      await Promise.all(ends.map((h) => hub.broadcast(h, h.playerId === id ? [me.id] : [])));
      if (msg.type !== "vote") void report(ctx.params.code!, room);
      await sendAll();
    }
  },
  // Pit boss delete: only the pitboss route calls this, internally, with the password. Public HTTP always carries cf-connecting-ip and is refused.
  async onRequest(ctx) {
    const { request } = ctx;
    if (request.method !== "POST" || request.headers.get("cf-connecting-ip") || !(await same(request.headers.get("x-pitboss") ?? "", String(env.PIT_BOSS_PASSWORD)))) return new Response("Not found", { status: 404 });
    const why = request.headers.get("x-reason");
    if (why === "empty") { // registry sweep after the grace: delete when no player is left (away seats past their grace don't count; spectators never keep a room) or no socket is connected (ghosts)
      const room = rooms.get(ctx.id) ?? (await ctx.storage.get<Room>("room")), now = Date.now();
      const noPlayers = !room || room.players.every((p) => p.away && now - p.away >= AWAY_GRACE_MS);
      if (!noPlayers && [...ctx.room.getConnections()].length) return new Response("alive", { status: 409 });
      await wipe(ctx, "empty", undefined, true);
      return new Response("closed", { status: 200 });
    }
    if (why === "idle" || why === "ttl") { // registry sweep: only delete what is really expired by the room's own record
      const room = rooms.get(ctx.id) ?? (await ctx.storage.get<Room>("room"));
      if (room && !roomExpiry(room)) return new Response("alive", { status: 409 });
      await wipe(ctx, why, undefined, true);
      return new Response("closed", { status: 200 });
    }
    await wipe(ctx, "pitboss");
    return new Response("closed", { status: 200 });
  },
  async onClose(ctx) {
    await drop(ctx, ctx.connection);
  },
});
