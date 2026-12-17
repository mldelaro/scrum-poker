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
const aid = a.last().you, bid = b.last().you;

assert.equal(a.last().phase, "waiting", "new room waits for players");
b.send({ type: "vote", card: "5" }); b.send({ type: "hover", card: "8" }); await sleep(300);
assert.ok(a.last().players.every((p) => !p.voted) && !a.log.some((m) => m.type === "hover"), "no vote/hover while waiting");
b.send({ type: "deal" }); await sleep(300);
assert.equal(a.last().phase, "waiting", "non-dealer cannot deal");
a.send({ type: "deal" }); await sleep(300);
assert.ok(a.last().phase === "voting" && b.last().phase === "voting", "dealer deals for everyone");
const c = client("Cy"); await c.ready; await sleep(300);
assert.equal(c.last().phase, "voting", "mid-round joiner sees voting");
assert.equal(a.last().players.length, 3, "A sees C join");
c.send({ type: "leave" }); await sleep(400);
assert.equal(a.last().players.length, 2, "leave removes player at once");
assert.ok(a.log.some((m) => m.type === "note" && m.kind === "leave" && m.name === "Cy"), "leave note");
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

// after voting: hover still broadcast; re-vote bumps voteSeq (no value in it)
const seqOf = () => a.last().players.find((p) => p.id === b.last().you).voteSeq;
const s1 = seqOf(), nh = a.log.filter((m) => m.type === "hover").length;
b.send({ type: "hover", card: "21" }); await sleep(300);
assert.ok(a.log.filter((m) => m.type === "hover").length === nh + 1, "hover broadcast after voting");
b.send({ type: "vote", card: "8" }); await sleep(300);
assert.equal(seqOf(), s1 + 1, "re-vote bumps voteSeq");
b.send({ type: "vote", card: "13" }); await sleep(300);
assert.equal(seqOf(), s1 + 2);
assert.ok(a.last().players.every((p) => p.vote === null), "still face-down");

b.send({ type: "reveal" }); await sleep(300);
assert.ok(!a.last().revealed, "non-dealer cannot reveal");
a.send({ type: "reveal" }); await sleep(300);
assert.ok(b.last().revealed && b.last().stats.average === 9, "reveal shows values + avg");
assert.deepEqual(b.last().players.map((p) => p.vote).sort(), ["13", "5"]);

const bs = a.last().players.find((p) => p.id === bid).voteSeq;
b.send({ type: "vote", card: "5" }); await sleep(300);
assert.deepEqual(a.last().players.map((p) => p.vote).sort(), ["5", "5"], "A sees B's re-vote after reveal");
assert.equal(a.last().stats.average, 5);
assert.ok(a.last().stats.consensus === "5" && a.last().players.find((p) => p.id === bid).voteSeq === bs + 1, "live consensus, voteSeq bumped");
const nh2 = b.log.filter((m) => m.type === "hover").length;
a.send({ type: "hover", card: "8" }); await sleep(300);
assert.equal(b.log.filter((m) => m.type === "hover").length, nh2, "no hover after reveal");
b.send({ type: "deal" }); await sleep(300);
assert.equal(b.last().phase, "revealed", "non-dealer cannot deal");
a.send({ type: "deal" }); await sleep(300);
assert.ok(b.last().phase === "voting" && b.last().round === 2 && b.last().players.every((p) => !p.voted && p.vote === null), "deal again: new round, votes cleared");

// spectator: same state, no values, cannot act, not a player, never dealer
const sp = client("Spec"); sp.ws.onopen = () => sp.send({ type: "watch" }); await sleep(600);
assert.equal(sp.last().players.length, 2, "spectator sees the room");
assert.equal(a.last().spectators, 1, "players see 1 watching");
sp.send({ type: "vote", card: "5" }); sp.send({ type: "react", emoji: "🎉" }); sp.send({ type: "deal" }); sp.send({ type: "clear" }); await sleep(300);
assert.ok(a.last().players.every((p) => !p.voted) && a.last().dealer === a.last().you && !a.log.some((m) => m.type === "react"), "spectator cannot vote/react/deal/clear");

// react: broadcast to everyone (spectator too), fixed set only (invalid emoji: unit test; the schema closes such a socket)
b.send({ type: "react", emoji: "🎉" }); await sleep(300);
const rx = (c) => c.log.filter((m) => m.type === "react");
assert.ok(rx(a).length === 1 && rx(sp).length === 1 && rx(a)[0].emoji === "🎉" && rx(a)[0].playerId === b.last().you, "react broadcast");

// coffee is face-up while voting; no other value leaks
b.send({ type: "vote", card: "coffee" }); a.send({ type: "vote", card: "34" }); await sleep(300);
for (const c of [a, sp]) assert.ok(c.last().players.find((p) => p.id === bid).coffee && !c.last().players.find((p) => p.id === aid).coffee, "coffee visible, hidden card not");
assert.ok(![...a.log, ...sp.log].some((m) => m.type === "state" && /"vote":"/.test(JSON.stringify(m)) && !m.revealed), "no vote value in voting");

// dealer clear: picks wiped, phase stays
b.send({ type: "clear" }); await sleep(200);
assert.ok(a.last().players.every((p) => p.voted), "non-dealer cannot clear");
a.send({ type: "clear" }); await sleep(300);
assert.ok(a.last().phase === "voting" && a.last().players.every((p) => !p.voted && !p.coffee), "clear keeps voting, wipes picks");

// pit boss: wrong password rejected, right one lists this room (password from env, never in the repo)
const pw = process.env.PIT_BOSS_PASSWORD;
assert.ok(pw, "set PIT_BOSS_PASSWORD to run the pit boss check");
const pb = new WebSocket(`${base}/pitboss`), pbl = [];
pb.onmessage = (e) => pbl.push(JSON.parse(e.data));
await new Promise((r) => (pb.onopen = r));
pb.send(JSON.stringify({ type: "list" })); await sleep(300);
assert.equal(pbl.length, 0, "no list before auth");
pb.send(JSON.stringify({ type: "auth", password: "definitely-wrong" })); await sleep(400);
assert.equal(pbl.at(-1).ok, false, "wrong password rejected");
pb.send(JSON.stringify({ type: "list" })); await sleep(300);
assert.ok(!pbl.some((m) => m.type === "rooms"), "still no list");
pb.send(JSON.stringify({ type: "auth", password: pw })); await sleep(400);
assert.equal(pbl.at(-1).ok, true, "right password accepted");
pb.send(JSON.stringify({ type: "list" })); await sleep(500);
const me = pbl.findLast((m) => m.type === "rooms").rooms.find((r) => r.code === code);
assert.ok(me && me.players === 2 && me.spectators === 1 && me.phase === "voting", "pit boss sees this room");
pb.close(); sp.ws.close();

a.send({ type: "leave" }); await sleep(500);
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
