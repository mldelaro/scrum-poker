// Run: node src/room.test.ts
import assert from "node:assert/strict";
import { clear, cleanName, deal, DECK, groupRows, hover, inferno, fix, join, leave, MAX_SPECTATORS, newRoom, react, rename, reveal, stats, unwatch, view, vote, watch } from "./room.ts";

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
assert.deepEqual(flags(g("3", "3", "?", "coffee", "0")), ["0O", "3M", "?"], "? neutral, coffee left out, 0 is two steps from 3");
assert.deepEqual(flags(g("?", "?", "1", "21")), ["1", "21", "?M"], "no numeric majority: no outliers");
assert.deepEqual(g("8", "8", null).rows.map((r) => r.ids.length), [2], "non-voters are not rows");
assert.ok(g("8", "8").consensus && !g("8").consensus && !g("8", "5").consensus && !g("?", "?", "?").rows[0].outlier);
assert.deepEqual(g("1", "1", "13").rows[0].ids, ["p0", "p1"]);

// tied label: only when 2+ rows share the top count
const tied = (x: ReturnType<typeof g>) => x.rows.filter((r) => r.tied).map((r) => r.card);
assert.deepEqual(tied(g("5", "5", "8", "3")), [], "single majority is not tied");
assert.deepEqual(tied(g("5", "5", "8", "8", "21")), ["5", "8"], "tie of 2");
assert.deepEqual(tied(g("3", "3", "5", "5", "8", "8", "13")), ["3", "5", "8"], "tie of 3");
assert.ok(g("5", "5", "8", "8").rows.every((r) => r.majority), "tied rows stay majority for outliers");

// hidden cards: 34/55/110 sit between 21 and ?, outliers use the full deck order
assert.deepEqual(DECK.slice(7, 12), ["21", "34", "55", "110", "?"]);
assert.deepEqual(flags(g("21", "21", "55", "110")), ["21M", "55O", "110O"]);
assert.deepEqual(flags(g("21", "21", "34")), ["21M", "34"]);

// inferno: two or more 110s
assert.ok(inferno(["110", "5", "110"]) && !inferno(["110", "5", null]) && !inferno([]));

const t0 = 1_000_000;
// spectators: watch only (never vote/hover/deal/clear), never in players[] or dealer, optional name, capped
const w = newRoom();
assert.ok(!watch(w, "s0"), "an empty room cannot be watched");
join(w, "a", "Ann"); join(w, "b", "Bo");
assert.ok(watch(w, "s0", "  Sam\u0007 ") && watch(w, "s0") && w.spectators!.length === 1);
assert.equal(w.spectators![0].name, "Sam", "spectator name is cleaned like a player's");
assert.ok(watch(w, "anon") && watch(w, "blank", "  ") && w.spectators!.slice(1).every((s) => s.name === null), "no name or blank = anonymous");
deal(w, "a");
assert.ok(!vote(w, "s0", "5") && !hover(w, "s0", "5") && !deal(w, "s0") && !clear(w, "s0") && !reveal(w, "s0"), "spectator cannot vote/hover/deal/clear/reveal");
assert.ok(w.dealer === "a" && w.players.length === 2 && !w.players.some((p) => p.vote));
assert.ok(react(w, "s0", "🎉", t0)?.playerId === "s0" && !react(w, "ghost", "🎉", t0), "spectator can react, strangers cannot");
assert.deepEqual([1, 2, 3].map(() => !!react(w, "s0", "🔥", t0)), [true, true, false], "spectators share the react limiter");
leave(w, "a");
assert.equal(w.dealer, "b", "spectator never becomes dealer");
assert.deepEqual(view(w, "b").spectators.map((s) => s.name), ["Sam", null, null]);
assert.ok(!JSON.stringify(view(w, "b")).includes("rseq"), "no limiter internals in the view");
assert.ok(unwatch(w, "s0") && view(w, "b").spectators.length === 2 && !unwatch(w, "s0"));
for (let i = 0; i < MAX_SPECTATORS + 5; i++) watch(w, "w" + i);
assert.equal(w.spectators!.length, MAX_SPECTATORS, "spectator cap");
const old = { ...newRoom(), spectators: ["x"] as never };
fix(old);
assert.deepEqual(old.spectators, [{ id: "x", name: null }], "old stored spectators (bare ids) are upgraded");

// rename: cleaned like join, rejected if empty (player), 1 per 2s, spectator blank = anonymous
const n = newRoom();
join(n, "a", "Ann"); watch(n, "s", "Sam");
assert.equal(rename(n, "a", "  Bea\u200b  ", t0), "ok");
assert.equal(n.players[0].name, "Bea");
assert.equal(rename(n, "a", "Cy", t0 + 1999), "slow");
assert.equal(n.players[0].name, "Bea", "rate-limited rename changes nothing");
assert.equal(rename(n, "a", "   ", t0 + 5000), "name");
assert.equal(n.players[0].name, "Bea", "empty name rejected for a player");
assert.equal(rename(n, "a", "x".repeat(40), t0 + 5000), "ok");
assert.equal(n.players[0].name.length, 24);
assert.equal(rename(n, "s", "", t0), "ok");
assert.equal(n.spectators![0].name, null, "spectator can go anonymous");
assert.equal(rename(n, "s", "Sue", t0 + 2000), "ok");
assert.equal(view(n, "a").spectators[0].name, "Sue");
assert.equal(rename(n, "ghost", "x", t0), "none");

// delete (pit boss) wipes a room: the route resets state to nothing; here the pure part is that a fresh room object is empty
assert.deepEqual(newRoom().players, []);

// coffee: face-up (flag only) while voting, never another value; left out of rows, stats and consensus after reveal
const c = newRoom();
join(c, "a", "Ann"); join(c, "b", "Bo"); join(c, "c", "Cy");
deal(c, "a");
vote(c, "a", "coffee"); vote(c, "b", "8"); vote(c, "c", "8");
const cv = view(c, "b");
assert.deepEqual(cv.players.map((p) => p.coffee), [true, false, false]);
assert.ok(!/"vote":"/.test(JSON.stringify(cv)) && !JSON.stringify(cv).includes("8"), "only coffee is exposed while voting");
reveal(c, "a");
assert.equal(stats(c).average, 8);
assert.equal(stats(c).consensus, "8", "coffee voter does not break consensus");
assert.ok(!groupRows(view(c, "a").players.map((p) => ({ id: p.id, vote: p.vote }))).rows.some((r) => r.card === "coffee"));

// clear: wipes picks, keeps the phase, dealer only
assert.ok(!clear(c, "b") && c.phase === "revealed");
const cs = c.players[1].voteSeq!;
assert.ok(clear(c, "a") && c.phase === "revealed" && c.players.every((p) => !p.vote) && c.players[1].voteSeq === cs + 1);
assert.equal(view(c, "a").stats!.average, null);
deal(c, "a");
vote(c, "b", "110");
assert.ok(clear(c, "a") && c.phase === "voting" && !view(c, "b").players.some((p) => p.voted));
assert.ok(vote(c, "b", "34") && vote(c, "b", "55") && vote(c, "b", "110"), "hidden cards accepted");

// react: fixed set, players only, burst 3 then 1/s
assert.equal(react(c, "a", "💩" as never, t0), null, "emoji outside the set is refused");
const seqs = [0, 1, 2, 3].map(() => react(c, "a", "🔥", t0)?.seq);
assert.deepEqual(seqs, [1, 2, 3, undefined], "burst of 3");
assert.equal(react(c, "a", "🔥", t0 + 1100)?.seq, 4, "refills 1 per second");
assert.ok(react(c, "b", "🎉", t0) && !react(c, "nobody", "🎉", t0));

for (let i = 0; i < 30; i++) join(r, "x" + i, "P");
assert.equal(r.players.length, 20, "player cap");
console.log("room.test ok");
