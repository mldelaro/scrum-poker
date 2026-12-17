// Run: node src/room.test.ts
import assert from "node:assert/strict";
import { cleanName, deal, hover, join, leave, newRoom, reset, reveal, view, vote } from "./room.ts";

assert.equal(cleanName("  \u0007Al\u200bice  "), "Alice");
assert.equal(cleanName("  \n "), null);
assert.equal(cleanName("x".repeat(40))!.length, 24);

const r = newRoom();
join(r, "a", "Ann");
join(r, "b", "Bo");
join(r, "c", "Cy");
assert.equal(r.dealer, "a");
assert.equal(r.phase, "waiting");
assert.ok(!vote(r, "b", "5") && hover(r, "b", "5") === null, "no votes or hover while waiting");
assert.ok(!reveal(r, "a"), "cannot reveal before deal");
assert.ok(!deal(r, "b") && r.phase === "waiting", "only dealer deals");
assert.ok(deal(r, "a") && r.phase === "voting" && !deal(r, "a"), "dealer deals once");
join(r, "late", "Late"); // mid-round join is allowed
assert.equal(r.phase, "voting");
leave(r, "late");
assert.ok(vote(r, "b", "5") && vote(r, "c", "5") && vote(r, "a", "8"));

// hover: others only learn that it moved; no card value or index anywhere in the message or the state
const h1 = hover(r, "b", "13")!;
assert.deepEqual(Object.keys(h1).sort(), ["on", "playerId", "seq", "type"]);
assert.ok(h1.on && !/13/.test(JSON.stringify(h1)));
assert.equal(hover(r, "b", "13"), null, "no change, no message");
const h2 = hover(r, "b", "8")!;
assert.ok(h2.on && h2.seq === h1.seq + 1, "card-to-card change emits a new seq");
assert.equal(hover(r, "b", null)!.on, false);
assert.ok(!JSON.stringify(view(r, "c")).includes('"hover"'), "state has no hover");

// blindness: no vote value anywhere in the pre-reveal payload
assert.ok(!/"vote":"/.test(JSON.stringify(view(r, "b"))));
assert.ok(view(r, "b").players.every((p) => p.voted && p.vote === null));

assert.ok(!reveal(r, "b"), "only dealer reveals");
assert.ok(reveal(r, "a"));
const v = view(r, "a");
assert.deepEqual(v.players.map((p) => p.vote), ["8", "5", "5"]);
assert.equal(v.stats!.average, 6);
assert.equal(v.stats!.consensus, null);
assert.ok(!vote(r, "b", "3") && hover(r, "b", "3") === null, "no voting after reveal");
assert.ok(!deal(r, "b"), "non-dealer cannot deal");
assert.ok(deal(r, "a") && r.phase === "voting" && r.round === 2 && r.players.every((p) => !p.vote), "deal clears votes, next round");
assert.ok(vote(r, "b", "3") && reveal(r, "a") && r.phase === "revealed");
assert.ok(reset(r, "a") && r.phase === "waiting" && r.round === 3, "reset returns to waiting");
assert.ok(deal(r, "a") && reset(r, "a"));

assert.ok(!reset(r, "b"));
leave(r, "a");
assert.equal(r.dealer, "b", "dealer handoff");
assert.ok(reset(r, "b"));
assert.ok(r.players.every((p) => p.vote === null) && r.phase === "waiting" && r.round === 5);

for (let i = 0; i < 30; i++) join(r, "x" + i, "P");
assert.equal(r.players.length, 20, "player cap");
console.log("room.test ok");
