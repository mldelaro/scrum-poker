import { z } from "zod";
import { env } from "void/env";
import { defineWebSocket } from "void/ws";
import { Registry } from "../durable-objects/registry";

const Client = z.discriminatedUnion("type", [
  z.object({ type: z.literal("auth"), password: z.string().max(100) }),
  z.object({ type: z.literal("list") }),
]);
const Server = z.union([
  z.object({ type: z.literal("auth"), ok: z.boolean(), error: z.enum(["wrong", "limit"]).optional() }),
  z.object({ type: z.literal("rooms"), rooms: z.array(z.object({ code: z.string(), players: z.number(), spectators: z.number(), phase: z.string(), round: z.number() })) }),
]);

// Constant-time compare of SHA-256 digests (equal length, no early exit).
async function same(a: string, b: string) {
  const d = async (s: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  const [x, y] = await Promise.all([d(a), d(b)]);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

// Read-only: the pit boss can only list rooms. The password is the PIT_BOSS_PASSWORD secret and is never sent anywhere.
export default defineWebSocket({
  messages: { client: Client, server: Server },
  onConnect(ctx) {
    ctx.socket.setState({ ok: false, ip: ctx.request.headers.get("cf-connecting-ip") ?? "local" });
  },
  async onMessage(ctx, msg) {
    const st = ctx.socket.state as { ok: boolean; ip: string };
    if (msg.type === "auth") {
      if (!(await Registry.get("all").attempt(st.ip))) return ctx.socket.send({ type: "auth", ok: false, error: "limit" });
      st.ok = await same(msg.password, String(env.PIT_BOSS_PASSWORD));
      ctx.socket.setState(st);
      return ctx.socket.send({ type: "auth", ok: st.ok, ...(st.ok ? {} : { error: "wrong" as const }) });
    }
    if (st.ok) await ctx.socket.send({ type: "rooms", rooms: await Registry.get("all").list() });
  },
});
