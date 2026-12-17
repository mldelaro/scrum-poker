import { z } from "zod";
import { env } from "void/env";
import { defineWebSocket } from "void/ws";
import { Registry } from "../durable-objects/registry";
import { same } from "../src/same";

const Client = z.discriminatedUnion("type", [
  z.object({ type: z.literal("auth"), password: z.string().max(100) }),
  z.object({ type: z.literal("list") }),
  z.object({ type: z.literal("delete"), code: z.string().regex(/^[A-Z0-9]{5}$/) }),
]);
const Server = z.union([
  z.object({ type: z.literal("auth"), ok: z.boolean(), error: z.enum(["wrong", "limit"]).optional() }),
  z.object({ type: z.literal("deleted"), code: z.string(), ok: z.boolean() }),
  z.object({ type: z.literal("rooms"), rooms: z.array(z.object({ code: z.string(), players: z.number(), spectators: z.number(), phase: z.string(), round: z.number() })) }),
]);

// After auth the pit boss can list rooms and delete one. Delete reaches the room object through its Durable Object binding
// (env.RoomCodeWs, instance "code=CODE"): an internal POST to the room route's onRequest, which closes everyone and wipes the room. The password is the PIT_BOSS_PASSWORD secret and is never sent anywhere.
export default defineWebSocket({
  messages: { client: Client, server: Server },
  onConnect(ctx) {
    ctx.socket.setState({ ok: false, t: [] as number[], ip: ctx.request.headers.get("cf-connecting-ip") ?? "local" });
  },
  async onMessage(ctx, msg) {
    const st = ctx.socket.state as { ok: boolean; ip: string; t: number[] };
    const now = Date.now(); // every message: at most 20 per 10s per socket (the page polls once per 3s)
    st.t = st.t.filter((x) => now - x < 10_000);
    if (st.t.length >= 20) return;
    st.t.push(now);
    ctx.socket.setState(st);
    if (msg.type === "auth") {
      if (!(await Registry.get("all").attempt(st.ip))) return ctx.socket.send({ type: "auth", ok: false, error: "limit" });
      st.ok = await same(msg.password, String(env.PIT_BOSS_PASSWORD));
      ctx.socket.setState(st);
      return ctx.socket.send({ type: "auth", ok: st.ok, ...(st.ok ? {} : { error: "wrong" as const }) });
    }
    if (!st.ok) return; // unauthenticated list/delete: ignored
    if (msg.type === "delete") {
      const ns = (ctx.env as unknown as { RoomCodeWs: DurableObjectNamespace }).RoomCodeWs;
      const res = await ns.get(ns.idFromName(`code=${msg.code}`)).fetch(`https://void.local/room/${msg.code}`, { method: "POST", headers: { "x-pitboss": String(env.PIT_BOSS_PASSWORD) } }).catch(() => null);
      await Registry.get("all").remove(msg.code);
      return ctx.socket.send({ type: "deleted", code: msg.code, ok: !!res?.ok });
    }
    await ctx.socket.send({ type: "rooms", rooms: await Registry.get("all").list() });
  },
});
