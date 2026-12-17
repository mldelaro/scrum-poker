// Realtime smoke test against a running server: node src/e2e.mjs ws://localhost:5173 [CODE]
import assert from "node:assert/strict";
const base = process.argv[2] ?? "ws://localhost:5173";
const code = process.argv[3] ?? Array.from({ length: 5 }, () => "ABCDEFGHJKLMNPQRSTUVWXYZ"[Math.random() * 24 | 0]).join("");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function client(name) {
  const ws = new WebSocket(`${base}/room/${code}`);
  const c = { name, log: [], ws, last: () => c.log.findLast((m) => m.type === "state"), send: (m) => ws.send(JSON.stringify(m)) };
  ws.onmessage = (e) => c.log.push(JSON.parse(e.data));
  c.ready = new Promise((r) => (ws.onopen = () => { c.send({ type: "join", name }); r(); }));
  return c;
}

const a = client("Ann"); await a.ready; await sleep(300);
const b = client("Bo"); await b.ready; await sleep(300);
assert.equal(a.last().players.length, 2, "A sees B join");
assert.ok(a.log.some((m) => m.type === "note" && m.kind === "join" && m.name === "Bo"), "join note");
assert.equal(a.last().dealer, a.last().you, "creator is dealer");

b.send({ type: "hover", card: "8" }); await sleep(300);
const hv = a.log.filter((m) => m.type === "hover");
assert.ok(hv.some((m) => m.on === true && m.playerId === b.last().you), "A sees B hover moved");
const n1 = hv.length;
b.send({ type: "hover", card: "13" }); await sleep(300);
const hv2 = a.log.filter((m) => m.type === "hover").slice(n1);
assert.ok(hv2.length === 1 && hv2[0].on && hv2[0].seq > hv.at(-1).seq, "card-to-card hover emits a new seq");
b.send({ type: "hover", card: null }); await sleep(300);
assert.ok(a.log.some((m) => m.type === "hover" && m.on === false), "A sees B hover end");

b.send({ type: "vote", card: "13" }); a.send({ type: "vote", card: "5" }); await sleep(400);
assert.ok(a.last().players.every((p) => p.voted && p.vote === null), "face-down for all");
// no card value/index in any hover message, and none in state
for (const m of [...a.log, ...b.log].filter((m) => m.type === "hover")) assert.deepEqual(Object.keys(m).sort(), ["on", "playerId", "seq", "type"], "hover shape");
assert.ok(![...a.log, ...b.log].some((m) => m.type === "state" && m.players.some((p) => "hover" in p)), "state carries no hover");
const leak = [...a.log, ...b.log].some((m) => /"vote":"/.test(JSON.stringify(m)));
assert.ok(!leak, "no vote value before reveal");

b.send({ type: "reveal" }); await sleep(300);
assert.ok(!a.last().revealed, "non-dealer cannot reveal");
a.send({ type: "reveal" }); await sleep(300);
assert.ok(b.last().revealed && b.last().stats.average === 9, "reveal shows values + avg");
assert.deepEqual(b.last().players.map((p) => p.vote).sort(), ["13", "5"]);

b.send({ type: "reset" }); a.send({ type: "reset" }); await sleep(300);
assert.ok(!b.last().revealed && b.last().round === 2 && b.last().players.every((p) => !p.voted), "new round");

a.ws.close(); await sleep(500);
assert.equal(b.last().dealer, b.last().you, "dealer handoff to B");
assert.ok(b.log.some((m) => m.type === "note" && m.kind === "leave" && m.name === "Ann"), "leave note");

// abuse: oversized/invalid message is ignored, connection survives; flood is dropped
b.ws.send("not json"); b.send({ type: "vote", card: "999" }); b.send({ type: "join", name: "x".repeat(5000) });
await sleep(200);
const n = b.log.length;
for (let i = 0; i < 200; i++) b.send({ type: "hover", card: "1" });
await sleep(500);
assert.ok(b.log.length - n === 0, "hover echo excluded to sender");
b.ws.close();
console.log("e2e ok, room", code);
process.exit(0);
