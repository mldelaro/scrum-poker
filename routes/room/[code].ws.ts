import { z } from "zod";
import { env } from "void/env";
import { defineRoom } from "void/ws";
import { same } from "../../src/same";
import { Registry } from "../../durable-objects/registry";
import { clear, cleanName, deal, DECK, fix, hover, join, leave, MAX_PLAYERS, MAX_SPECTATORS, newRoom, react, REACTIONS, rename, reveal, unwatch, view, vote, watch, type Room } from "../../src/room";

const Card = z.enum(DECK);
const Client = z.discriminatedUnion("type", [
  z.object({ type: z.literal("join"), name: z.string().max(100) }),
  z.object({ type: z.literal("hover"), card: Card.nullable() }),
  z.object({ type: z.literal("vote"), card: Card }),
  z.object({ type: z.literal("reveal") }),
  z.object({ type: z.literal("deal") }),
  z.object({ type: z.literal("leave") }),
  z.object({ type: z.literal("watch"), name: z.string().max(100).optional() }), // spectator: sees the room, takes no part; no name = anonymous
  z.object({ type: z.literal("rename"), name: z.string().max(100) }),
  z.object({ type: z.literal("clear") }),
  z.object({ type: z.literal("react"), emoji: z.enum(REACTIONS) }),
]);
// Server messages are built by `view()`, which only includes vote values after reveal.
const Server = z.union([
  z.looseObject({ type: z.literal("state") }),
  z.object({ type: z.literal("hover"), playerId: z.string(), on: z.boolean(), seq: z.number() }),
  z.object({ type: z.literal("react"), playerId: z.string(), emoji: z.enum(REACTIONS), seq: z.number() }),
  z.object({ type: z.literal("closed"), reason: z.literal("pitboss") }),
  z.object({ type: z.literal("note"), kind: z.enum(["join", "leave", "dealer"]), name: z.string() }),
  z.object({ type: z.literal("error"), code: z.enum(["full", "rejoin", "name", "noroom", "slow"]) }),
]);

// Room state lives in this Durable Object (cached here, mirrored in its storage so it
// survives hibernation) and is deleted when the last player leaves.
const rooms = new Map<string, Room>();
// shortcut: per-connection limiter is in memory, resets on hibernation; fine for abuse damping.
const buckets = new Map<string, { tokens: number; at: number; hoverAt: number }>();

function allow(connId: string, hover: boolean) {
  const now = Date.now();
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
const report = (code: string, room: Room) =>
  (room.players.length ? Registry.get("all").set(code, { players: room.players.length, spectators: room.spectators?.length ?? 0, phase: room.phase, round: room.round }) : Registry.get("all").remove(code)).catch(() => {});

// Removes a player or spectator now (Leave button or socket close), hands off dealer, tells the rest. Safe to call twice.
async function drop(ctx: Parameters<NonNullable<Parameters<typeof defineRoom>[0]["onClose"]>>[0], id: string) {
  buckets.delete(id);
  const room = rooms.get(ctx.id) ?? (await ctx.storage.get<Room>("room"));
  if (!room) return;
  const before = room.dealer;
  const gone = leave(room, id);
  if (!gone && !unwatch(room, id)) return;
  const rest = [...ctx.room.getConnections()].filter((c) => c.id !== id);
  if (!room.players.length) {
    rooms.delete(ctx.id);
    await ctx.storage.deleteAll();
    await report(ctx.params.code!, room);
    return void (await Promise.all(rest.map((c) => c.close(1000, "ended")))); // only spectators can be left
  }
  rooms.set(ctx.id, room);
  await ctx.storage.put("room", room);
  void report(ctx.params.code!, room);
  if (gone) await Promise.all(rest.map((c) => c.send({ type: "note", kind: "leave", name: gone.name })));
  if (room.dealer !== before) {
    const d = room.players.find((p) => p.id === room.dealer)!;
    await Promise.all(rest.map((c) => c.send({ type: "note", kind: "dealer", name: d.name })));
  }
  await Promise.all(rest.map((c) => c.send(view(room, c.id))));
}

export default defineRoom({
  messages: { client: Client, server: Server },
  onBeforeConnect(ctx) {
    if (!/^[A-Z0-9]{5}$/.test(ctx.params.code ?? "")) return new Response("Bad room code", { status: 404 });
    if ([...ctx.room.getConnections()].length >= MAX_PLAYERS + MAX_SPECTATORS + 10) return new Response("Room is full", { status: 429 });
  },
  async onMessage(ctx, msg) {
    const { connection: me, room: hub } = ctx;
    if (!allow(me.id, msg.type === "hover")) return;
    let room = rooms.get(ctx.id) ?? (await ctx.storage.get<Room>("room"));
    if (msg.type === "watch" && !room?.players.length) { // never creates a room
      await me.send({ type: "error", code: "noroom" });
      return me.close(1008, "noroom");
    }
    room ??= newRoom();
    fix(room); // rooms stored by older versions
    rooms.set(ctx.id, room);

    const sendAll = () => Promise.all([...hub.getConnections()].map((c) => c.send(view(room, c.id))));
    const save = () => ctx.storage.put("room", room);

    if (msg.type === "join") {
      const name = cleanName(msg.name);
      if (!name) return me.send({ type: "error", code: "name" });
      if (!join(room, me.id, name)) {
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
      await drop(ctx, me.id);
      return me.close(1000, "left");
    }

    const player = room.players.find((p) => p.id === me.id);
    const spectator = room.spectators?.some((s) => s.id === me.id);
    if (!player && !spectator) return me.send({ type: "error", code: "rejoin" });

    if (msg.type === "rename") {
      const r = rename(room, me.id, msg.name);
      if (r === "ok") {
        await save();
        return void (await sendAll());
      }
      return me.send({ type: "error", code: r === "slow" ? "slow" : "name" });
    }
    if (msg.type === "react") { // players and spectators
      const r = react(room, me.id, msg.emoji);
      if (r) await hub.broadcast(r);
      return;
    }
    if (!player) return; // spectators can do nothing else

    if (msg.type === "hover") {
      const h = hover(room, me.id, msg.card); // not persisted: cosmetic only. Others learn that it moved, never which card.
      if (h) await hub.broadcast(h, [me.id]);
      return;
    }
    const ok = msg.type === "clear" ? clear(room, me.id) : msg.type === "vote" ? vote(room, me.id, msg.card) : msg.type === "reveal" ? reveal(room, me.id) : deal(room, me.id);
    if (ok) {
      await save();
      if (msg.type !== "vote") void report(ctx.params.code!, room);
      await sendAll();
    }
  },
  // Pit boss delete: only the pitboss route calls this, internally, with the password. Public HTTP always carries cf-connecting-ip and is refused.
  async onRequest(ctx) {
    const { request } = ctx;
    if (request.method !== "POST" || request.headers.get("cf-connecting-ip") || !(await same(request.headers.get("x-pitboss") ?? "", String(env.PIT_BOSS_PASSWORD)))) return new Response("Not found", { status: 404 });
    rooms.delete(ctx.id);
    await ctx.storage.deleteAll();
    const all = [...ctx.room.getConnections()];
    await Promise.all(all.map((c) => c.send({ type: "closed", reason: "pitboss" }).catch(() => {})));
    await Promise.all(all.map((c) => { buckets.delete(c.id); return c.close(1000, "closed"); }));
    await Registry.get("all").remove(ctx.params.code!).catch(() => {});
    return new Response("closed", { status: 200 });
  },
  async onClose(ctx) {
    await drop(ctx, ctx.connection.id);
  },
});
