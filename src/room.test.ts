// Run: node src/room.test.ts
import assert from "node:assert/strict";
import { cleanName, deal, groupRows, hover, join, leave, newRoom, reveal, view, vote } from "./room.ts";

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

// voteSeq: a re-vote bumps it so others replay the face-down card; it never carries the value
const seq0 = view(r, "c").players.find((p) => p.id === "b")!.voteSeq;
assert.ok(vote(r, "b", "5"));
assert.equal(view(r, "c").players.find((p) => p.id === "b")!.voteSeq, seq0 + 1, "re-vote bumps voteSeq");
assert.ok(vote(r, "b", "5") && vote(r, "b", "3") && vote(r, "b", "5"));
assert.ok(view(r, "c").players.every((p) => typeof p.voteSeq === "number") && !/"vote":"/.test(JSON.stringify(view(r, "c"))), "voteSeq is a bare number, no value");

// hover after voting is still accepted and still value-less
const hv = hover(r, "b", "21")!;
assert.ok(hv.on && !/21/.test(JSON.stringify(hv)), "hover works after voting");
assert.equal(hover(r, "b", null)!.on, false);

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
assert.ok(hover(r, "b", "3") === null, "no hover after reveal");
// live re-vote after reveal: accepted, value broadcast, stats follow, voteSeq bumps
const sq = view(r, "a").players.find((p) => p.id === "b")!.voteSeq;
assert.ok(vote(r, "b", "8"));
const v2 = view(r, "a");
assert.deepEqual(v2.players.map((p) => p.vote), ["8", "8", "5"], "re-vote visible live");
assert.equal(v2.players.find((p) => p.id === "b")!.voteSeq, sq + 1);
assert.equal(v2.stats!.average, 7);
assert.ok(vote(r, "b", "5") && r.phase === "revealed");
assert.ok(!deal(r, "b"), "non-dealer cannot deal");
assert.ok(deal(r, "a") && r.phase === "voting" && r.round === 2 && r.players.every((p) => !p.vote), "deal clears votes, next round");
assert.ok(vote(r, "b", "3") && reveal(r, "a") && r.phase === "revealed");
assert.ok(deal(r, "a") && r.round === 3);
leave(r, "a");
assert.equal(r.dealer, "b", "dealer handoff");

// groupRows: majority, ties, outliers, consensus, neutral ?/coffee
const g = (...v: (string | null)[]) => groupRows(v.map((vote, i) => ({ id: "p" + i, vote: vote as never })));
const flags = (x: ReturnType<typeof g>) => x.rows.map((r) => r.card + (r.majority ? "M" : "") + (r.outlier ? "O" : ""));
assert.deepEqual(flags(g("5", "5", "8", "13", "3")), ["3", "5M", "8", "13O"], "13 is two steps from 5; 3 and 8 are one");
assert.deepEqual(flags(g("5", "5", "8", "8", "21")), ["5M", "8M", "21O"], "ties: all tied are majority");
assert.deepEqual(flags(g("3", "3", "?", "coffee", "0")), ["0O", "3M", "?", "coffee"], "?/coffee neutral, 0 is two steps from 3");
assert.deepEqual(flags(g("?", "?", "1", "21")), ["1", "21", "?M"], "no numeric majority: no outliers");
assert.deepEqual(g("8", "8", null).rows.map((r) => r.ids.length), [2], "non-voters are not rows");
assert.ok(g("8", "8").consensus && !g("8").consensus && !g("8", "5").consensus && !g("?", "?", "?").rows[0].outlier);
assert.deepEqual(g("1", "1", "13").rows[0].ids, ["p0", "p1"]);

for (let i = 0; i < 30; i++) join(r, "x" + i, "P");
assert.equal(r.players.length, 20, "player cap");
console.log("room.test ok");
