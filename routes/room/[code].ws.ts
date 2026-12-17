import { z } from "zod";
import { defineRoom } from "void/ws";
import { cleanName, deal, DECK, hover, join, leave, MAX_PLAYERS, newRoom, reset, reveal, view, vote, type Room } from "../../src/room";

const Card = z.enum(DECK);
const Client = z.discriminatedUnion("type", [
  z.object({ type: z.literal("join"), name: z.string().max(100) }),
  z.object({ type: z.literal("hover"), card: Card.nullable() }),
  z.object({ type: z.literal("vote"), card: Card }),
  z.object({ type: z.literal("reveal") }),
  z.object({ type: z.literal("deal") }),
  z.object({ type: z.literal("leave") }),
  z.object({ type: z.literal("reset") }),
]);
// Server messages are built by `view()`, which only includes vote values after reveal.
const Server = z.union([
  z.looseObject({ type: z.literal("state") }),
  z.object({ type: z.literal("hover"), playerId: z.string(), on: z.boolean(), seq: z.number() }),
  z.object({ type: z.literal("note"), kind: z.enum(["join", "leave", "dealer"]), name: z.string() }),
  z.object({ type: z.literal("error"), code: z.enum(["full", "rejoin", "name"]) }),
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

// Removes a player now (Leave button or socket close), hands off dealer, tells the rest. Safe to call twice.
async function drop(ctx: Parameters<NonNullable<Parameters<typeof defineRoom>[0]["onClose"]>>[0], id: string) {
  buckets.delete(id);
  const room = rooms.get(ctx.id) ?? (await ctx.storage.get<Room>("room"));
  if (!room) return;
  const before = room.dealer;
  const gone = leave(room, id);
  if (!gone) return;
  const rest = [...ctx.room.getConnections()].filter((c) => c.id !== id);
  if (!room.players.length) {
    rooms.delete(ctx.id);
    return void (await ctx.storage.deleteAll());
  }
  rooms.set(ctx.id, room);
  await ctx.storage.put("room", room);
  await Promise.all(rest.map((c) => c.send({ type: "note", kind: "leave", name: gone.name })));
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
    if ([...ctx.room.getConnections()].length >= MAX_PLAYERS * 2) return new Response("Room is full", { status: 429 });
  },
  async onMessage(ctx, msg) {
    const { connection: me, room: hub } = ctx;
    if (!allow(me.id, msg.type === "hover")) return;
    let room = rooms.get(ctx.id) ?? (await ctx.storage.get<Room>("room"));
    room ??= newRoom();
    room.phase ??= "waiting"; // rooms stored before phases existed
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
      await hub.broadcast({ type: "note", kind: "join", name }, [me.id]);
      return void (await sendAll());
    }

    if (msg.type === "leave") {
      await drop(ctx, me.id);
      return me.close(1000, "left");
    }

    const player = room.players.find((p) => p.id === me.id);
    if (!player) return me.send({ type: "error", code: "rejoin" });

    if (msg.type === "hover") {
      const h = hover(room, me.id, msg.card); // not persisted: cosmetic only. Others learn that it moved, never which card.
      if (h) await hub.broadcast(h, [me.id]);
      return;
    }
    const ok = msg.type === "vote" ? vote(room, me.id, msg.card) : msg.type === "reveal" ? reveal(room, me.id) : msg.type === "deal" ? deal(room, me.id) : reset(room, me.id);
    if (ok) {
      await save();
      await sendAll();
    }
  },
  async onClose(ctx) {
    await drop(ctx, ctx.connection.id);
  },
});
