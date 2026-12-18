// Run: node src/room.test.ts
import assert from "node:assert/strict";
import { AWAY_GRACE_MS, MAX_PLAYERS, SILENT_KICK_MS, SLOW_MS, MAX_ROUNDS } from "./limits.ts";
import { markEmpty, probeDue, reserve, type Rooms } from "./registry.ts";
import { clear, fits, cleanName, deal, DECK, groupRows, handCards, HIDDEN, hover, inferno, fix, join, leave, MAX_SPECTATORS, newRoom, react, reveal, roomEnds, stats, unwatch, view, vote, watch , connected, expireAway, expireSilent, markAway, net, rejoin, seen } from "./room.ts";

assert.equal(cleanName("  \u0007Al\u200bice  "), "Alice");
assert.equal(cleanName("  \n "), null);
assert.equal(cleanName("x".repeat(40))!.length, 24);
assert.deepEqual(handCards(null), [...DECK], "no vote: full hand");
assert.deepEqual(handCards("5"), DECK.map((c) => (c === "5" ? null : c)), "vote leaves a gap in its own slot");
assert.equal(handCards("5").length, DECK.length, "slots never close");
assert.ok(handCards("55").includes(null) && !handCards("55").includes("55") && handCards("55").includes("34") && handCards("55").includes("?"), "hidden card leaves the fan only");
assert.ok(HIDDEN.includes("0") && DECK[0] === "0", "0 fans out behind ? but still sorts first");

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

// picking ends hover (the route calls hover(null) before vote): off now, and a later hover is on with a higher seq
const on1 = hover(r, "b", "21")!, off = hover(r, "b", null)!;
assert.ok(vote(r, "b", "5") && !off.on && off.seq > on1.seq, "pick ends hover with an off");
const on2 = hover(r, "b", "13")!;
assert.ok(on2.on && on2.seq > off.seq && hover(r, "b", null), "hover after pick is on with a higher seq");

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
assert.ok(!react(w, "s0", "🎉", t0) && !react(w, "ghost", "🎉", t0), "spectators and strangers cannot react");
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
assert.ok(!clear(c, "a") && c.phase === "revealed" && c.players.some((p) => p.vote), "clear is rejected once revealed");
deal(c, "a");
vote(c, "b", "110");
const cs = c.players[1].voteSeq!;
assert.ok(!clear(c, "b"), "only the dealer clears");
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

// --- hard limits: age, idle, size, registry cap/eviction (fake time) ---
{
  const { roomExpiry, fits, MAX_PLAYERS: MP } = await import("./room.ts");
  const { expiry, reserve, attempt, liveCount } = await import("./registry.ts");
  const L = await import("./limits.ts");
  const T0 = 1_000_000_000_000, DAY = 86_400_000;
  assert.equal(MP, 20); assert.equal(L.MAX_SPECTATORS, 30); assert.equal(L.MAX_SOCKETS, 60); assert.equal(L.MAX_ROOMS, 30);

  const rm = newRoom(T0);
  assert.equal(roomExpiry(rm, T0 + 2 * DAY - 1), null, "just under 2 days idle");
  assert.equal(roomExpiry(rm, T0 + 2 * DAY), "idle", "2 days idle");
  rm.active = T0 + DAY; // activity resets the idle clock
  assert.equal(roomExpiry(rm, T0 + 2.5 * DAY), null);
  rm.active = T0 + 6.9 * DAY; // busy room still dies at 7 days from creation
  assert.equal(roomExpiry(rm, T0 + 7 * DAY), "ttl");
  assert.equal(roomExpiry({ ...newRoom(), created: undefined, active: undefined }), null, "old rooms without stamps are not killed at once");
  const old = newRoom(); delete old.created; fix(old); assert.ok(old.created && old.active, "fix stamps old rooms");

  const big = newRoom(); join(big, "a", "A");
  assert.ok(fits(big)); for (let i = 0; i < 20; i++) join(big, "p" + i, "x".repeat(24)); for (let i = 0; i < 30; i++) watch(big, "s" + i, "y".repeat(24));
  assert.ok(big.players.length === 20 && big.spectators!.length === 30 && fits(big), "a full room fits the size bound");
  big.players[0].name = "z".repeat(40_000); assert.ok(!fits(big), "oversized value is detected");

  // registry: cap of 30, expired entries do not count, existing room refresh is always allowed
  const rooms: Record<string, any> = {};
  const code = (i: number) => String(10000 + i);
  for (let i = 0; i < 30; i++) assert.ok(reserve(rooms, code(i), T0 + i, 30), "room " + i);
  assert.ok(!reserve(rooms, code(30), T0 + 100, 30), "31st room refused");
  assert.equal(Object.keys(rooms).length, 30, "refused room leaves no entry");
  assert.ok(reserve(rooms, code(0), T0 + 200, 30, { players: 3 }), "existing room refresh allowed at the cap");
  assert.equal(rooms[code(0)].players, 3);
  assert.equal(rooms[code(0)].created, T0, "refresh keeps creation time");
  assert.ok(!reserve(rooms, "abc", T0, 30) && !reserve(rooms, "TOOLONG", T0, 30), "bad codes refused");
  // empty reservations free their slot after 10 minutes
  assert.equal(liveCount(rooms, T0 + L.RESERVE_MS + 1000), 1, "only the room with a player stays live");
  assert.ok(reserve(rooms, code(30), T0 + L.RESERVE_MS + 1000, 30), "stale reservations do not count");
  assert.equal(expiry(T0, T0, 2, T0 + 2 * DAY), "idle"); assert.equal(expiry(T0, T0 + 6 * DAY, 2, T0 + 7 * DAY), "ttl");
  assert.equal(expiry(T0, T0, 0, T0 + L.RESERVE_MS), "idle", "empty reservation uses the short window");
  // entry cap evicts the oldest
  const many: Record<string, any> = {};
  for (let i = 0; i < 70; i++) reserve(many, String(20000 + i), T0 + i, 1000);
  assert.equal(Object.keys(many).length, L.MAX_REGISTRY_ROOMS); assert.ok(!many["20000"] && many["20069"], "oldest evicted");

  // attempt records: 5/min, pruned after the window, key length and key count bounded
  const tries: Record<string, number[]> = {};
  for (let i = 0; i < 5; i++) assert.ok(attempt(tries, "ip", T0 + i));
  assert.ok(!attempt(tries, "ip", T0 + 10), "6th attempt refused");
  assert.ok(attempt(tries, "ip", T0 + L.TRY_WINDOW_MS + 100), "window passes");
  for (let i = 0; i < 300; i++) attempt(tries, "k" + i + "x".repeat(200), T0 + 1_000_000 + i);
  assert.ok(Object.keys(tries).length <= L.MAX_TRY_KEYS && Object.keys(tries).every((k) => k.length <= L.MAX_KEY_LEN), "attempt records bounded");
}

console.log("room.test ok");

// round history: recorded when the dealer deals the next round, from the final live votes
const h = newRoom(); join(h, "a", "A"); join(h, "b", "B"); join(h, "c", "C");
deal(h, "a"); vote(h, "a", "5"); vote(h, "b", "8"); vote(h, "c", "coffee"); reveal(h, "a"); vote(h, "b", "5");
assert.deepEqual(view(h, "a").history, [], "nothing recorded before the round ends");
deal(h, "a");
assert.deepEqual(h.history, [{ round: 1, majority: ["5"] }], "final votes after reveal, coffee excluded");
vote(h, "a", "3"); vote(h, "b", "5"); reveal(h, "a"); deal(h, "a");
assert.deepEqual(h.history!.at(-1), { round: 2, majority: ["3", "5"] }, "tie lists every tied value");
vote(h, "c", "coffee"); reveal(h, "a"); deal(h, "a");
assert.deepEqual(h.history!.at(-1), { round: 3, majority: [] }, "only coffee: no majority");
assert.equal(h.round, 4);
assert.ok(!deal(h, "a") && h.round === 4, "cannot deal while voting");
assert.equal(h.history!.length, 3, "an unrevealed round is not recorded");
assert.equal(view(h, "b").history.length, 3);
// 200-round cap, and a full room with a full history still fits the size guard
const full = newRoom();
for (let i = 0; i < 20; i++) join(full, "p" + "x".repeat(30) + i, "N".repeat(24));
for (let i = 0; i < 30; i++) watch(full, "s" + "y".repeat(30) + i, "S".repeat(24));
full.players.forEach((p) => { p.vote = "110"; p.voteSeq = 999999; p.seq = 999999; p.rseq = 999999; p.rt = { n: 3, at: Date.now() }; });
full.phase = "revealed";
const maj = ["0", "1", "2", "3", "5", "8", "13", "21", "34", "55", "110", "?"] as never; // worst case: every value tied
full.history = Array.from({ length: MAX_ROUNDS - 2 }, (_, i) => ({ round: i + 1, majority: maj }));
full.round = MAX_ROUNDS - 1;
full.dealer = full.players[0].id;
assert.ok(deal(full, full.dealer) && full.round === MAX_ROUNDS && full.history.length === MAX_ROUNDS - 1);
full.players.forEach((p) => (p.vote = "110")); full.phase = "revealed";
assert.ok(!deal(full, full.dealer) && full.round === MAX_ROUNDS && full.phase === "revealed", "round 201 is refused");
assert.ok(fits(full), `full room with full history fits ${JSON.stringify(full).length} bytes`);

// empty-room decision: players left keep; spectators only delete; nobody: Leave deletes now, a closed socket gets the grace
const er = newRoom(); join(er, "a", "A"); join(er, "b", "B"); watch(er, "s", "S");
leave(er, "a"); assert.equal(roomEnds(er, false), "keep", "a player remains");
leave(er, "b"); assert.equal(roomEnds(er, false), "delete", "spectators only: delete now");
unwatch(er, "s"); assert.equal(roomEnds(er, true), "delete", "explicit Leave: delete now");
assert.equal(roomEnds(er, false), "grace", "socket closed, nobody left: grace");
const rg: Rooms = {}; reserve(rg, "ABCDE", 1000, undefined, { players: 2 }); markEmpty(rg, "ABCDE", 2000);
assert.ok(rg.ABCDE.empty === 2000 && !probeDue(rg.ABCDE, 2000 + AWAY_GRACE_MS - 1) && probeDue(rg.ABCDE, 2000 + AWAY_GRACE_MS), "probe after the grace");
reserve(rg, "ABCDE", 3000); assert.equal(rg.ABCDE.empty, undefined, "a rejoin clears the mark");

// last player gone after the grace, spectators remain: the room ends (spectators never keep it alive)
const eg = newRoom(); join(eg, "a", "A"); watch(eg, "s", "S"); markAway(eg, "a", 1000);
assert.equal(roomEnds(eg, true), "keep", "away seat within the grace: not empty yet");
expireAway(eg, 1000 + AWAY_GRACE_MS); assert.equal(roomEnds(eg, true), "delete", "grace expired, spectator left: delete");

// revealAgree: everyone on one row at the moment of the reveal (no card and coffee excluded, "?" counts as a value)
const agree = (votes: (string | null)[], after?: () => void) => {
  const g = newRoom(); votes.forEach((_, i) => join(g, "p" + i, "P" + i)); deal(g, "p0");
  votes.forEach((v, i) => v && vote(g, "p" + i, v as never));
  assert.ok(reveal(g, "p0")); after?.(); return view(g, "p0").revealAgree;
};
assert.equal(agree(["5", "5", "5"]), true, "all same");
assert.equal(agree(["5", "5", "8"]), false, "one different");
assert.equal(agree(["5", "coffee", "5"]), true, "coffee excluded");
assert.equal(agree(["5", null, "5"]), true, "no card excluded");
assert.equal(agree(["5", null, "coffee"]), false, "only one voter");
assert.equal(agree(["?", "?"]), true, "? is a value like the rows");
const rv = newRoom(); join(rv, "a", "A"); join(rv, "b", "B"); deal(rv, "a"); vote(rv, "a", "5"); vote(rv, "b", "8"); reveal(rv, "a");
vote(rv, "b", "5"); assert.equal(view(rv, "a").revealAgree, false, "re-vote after the reveal does not change it");
deal(rv, "a"); assert.equal(view(rv, "a").revealAgree, false, "reset on deal and not exposed outside revealed");
vote(rv, "a", "5"); vote(rv, "b", "5"); reveal(rv, "a"); assert.equal(rv.revealAgree, true);
assert.equal(clear(rv, "a"), false, "clear only while voting"); deal(rv, "a"); vote(rv, "a", "5"); vote(rv, "b", "5"); clear(rv, "a"); assert.equal(rv.revealAgree, undefined, "reset on clear");

// drop-in/drop-out: away keeps seat and vote; rejoin by cid restores it; the grace ends the seat; slow vs ok by lastSeen
const T = 1_000_000;
const dr = newRoom(T); join(dr, "a", "A", "cid-a-0000000000000", T); join(dr, "b", "B", "cid-b-0000000000000", T); join(dr, "c", "C", undefined, T);
assert.equal(net(dr.players[0], T + SLOW_MS + 1), "slow", "a player who joined and never sends anything still turns slow");
dr.phase = "voting"; vote(dr, "a", "5"); vote(dr, "b", "8");
for (const id of ["a", "b", "c"]) seen(dr, id, T);
assert.deepEqual(view(dr, "c", T + 1000).players.map((p) => p.net), ["ok", "ok", "ok"]);
assert.equal(SLOW_MS, 10_000, "others grey after 10s of silence");
assert.equal(net(dr.players[0], T + 9_900), "ok", "9.9s of silence is still ok");
assert.equal(net(dr.players[0], T + SLOW_MS), "slow", "10s of silence: slow");
seen(dr, "a", T + SLOW_MS); assert.equal(net(dr.players[0], T + SLOW_MS + 1), "ok", "any message clears slow");
seen(dr, "a", T + 20_000, true); assert.equal(net(dr.players[0], T + 20_001), "slow", "own slow report");
seen(dr, "a", T + 21_000); assert.equal(net(dr.players[0], T + 21_001), "ok", "any later message (no slow flag) clears the self-report");
// away: dealer a loses the socket; seat, vote and dealer role stay; counts include it
markAway(dr, "a", T + 30_000);
assert.equal(dr.dealer, "a", "dealer stays during the grace");
const av = view(dr, "b", T + 30_001);
assert.ok(av.players[0].net === "away" && av.players[0].voted && av.players.length === 3, "away seat keeps its vote and counts in Y");
assert.equal(av.players.filter((p) => p.voted).length, 2, "X/Y: votes from away players still count");
assert.ok(!JSON.stringify(av).includes("cid-a"), "the seat key never leaves the server");
assert.deepEqual(expireAway(dr, T + 30_000 + AWAY_GRACE_MS - 1), [], "inside the grace nobody is dropped");
assert.ok(rejoin(dr, "cid-a-0000000000000", T + 40_000)?.id === "a" && dr.players[0].away === undefined && dr.dealer === "a" && dr.players[0].vote === "5", "rejoin inside the grace restores seat, vote and role");
assert.equal(rejoin(dr, "nope-nope-nope-nope", T), undefined);
// past the grace: dropped, dealer goes to a connected player
markAway(dr, "a", T + 50_000); markAway(dr, "b", T + 50_000);
const gone = expireAway(dr, T + 50_000 + AWAY_GRACE_MS);
assert.deepEqual(gone.map((p) => p.id), ["a", "b"]);
assert.ok(dr.dealer === "c" && dr.players.length === 1 && connected(dr), "dealer handoff to the connected player");
markAway(dr, "c", T + 200_000); assert.ok(!connected(dr), "only away seats left");
// silent kick: an open socket with nothing sent for 30s becomes away, then the 20s grace removes it
assert.equal(AWAY_GRACE_MS, 20_000); assert.equal(SILENT_KICK_MS, 30_000);
const sk = newRoom(T); join(sk, "a", "A", undefined, T); join(sk, "b", "B", undefined, T); seen(sk, "a", T + 20_000);
assert.deepEqual(expireSilent(sk, T + SILENT_KICK_MS - 1), [], "29.9s: nobody");
assert.deepEqual(expireSilent(sk, T + SILENT_KICK_MS).map((p) => p.id), ["b"], "30s of nothing: b goes away, a (pinged at 20s) stays");
assert.deepEqual(expireSilent(sk, T + SILENT_KICK_MS + 1), [], "not marked twice");
assert.deepEqual(expireAway(sk, T + SILENT_KICK_MS + AWAY_GRACE_MS - 1), [], "grace still running");
assert.deepEqual(expireAway(sk, T + SILENT_KICK_MS + AWAY_GRACE_MS).map((p) => p.id), ["b"], "removed 20s after");
// away seats count against the cap
const cap = newRoom(); for (let i = 0; i < MAX_PLAYERS; i++) { join(cap, "p" + i, "P" + i); markAway(cap, "p" + i); }
assert.ok(!join(cap, "late", "Late"), "a full room of away players refuses a new player");
