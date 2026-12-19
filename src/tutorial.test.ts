// Run: node src/tutorial.test.ts
import assert from "node:assert/strict";
import { groupRows } from "./room.ts";
import { createTour, createTutorial, STEPS, type Clock } from "./tutorial.ts";

// Manual clock: timers fire only when advanced.
const clk = () => {
  let now = 0; const q: { at: number; f: () => void; id: number }[] = []; let n = 0;
  const c: Clock = { set: (f, ms) => (q.push({ at: now + ms, f, id: ++n }), n), clear: (h) => { const i = q.findIndex((x) => x.id === h); if (i >= 0) q.splice(i, 1); } };
  const adv = (ms: number) => { const end = now + ms; for (;;) { q.sort((a, b) => a.at - b.at); if (!q.length || q[0].at > end) break; const x = q.shift()!; now = x.at; x.f(); } now = end; };
  return { c, adv };
};
const tick = () => new Promise((ok) => setTimeout(ok, 0));
const last = (msgs: any[]) => msgs.filter((m) => m.type === "state").at(-1);

{ // the fake socket speaks the room protocol; bots act through room.ts and never reveal values early
  const { c, adv } = clk(), t = createTutorial("Zed", c), msgs: any[] = [];
  const s = t.connect(); s.on("message", (m) => msgs.push(m));
  await tick(); s.send({ type: "join", name: "Zed" }); await tick();
  assert.deepEqual(last(msgs).players.map((p: any) => p.name), ["Zed", "Ada", "Ben", "Cy"]);
  assert.equal(last(msgs).dealer, "you");
  s.send({ type: "vote", card: "5" }); assert.equal(t.room.players[0].vote, null, "no vote while waiting");
  s.send({ type: "deal" }); await tick(); assert.equal(last(msgs).phase, "voting");
  s.send({ type: "vote", card: "8" }); t.play(); adv(10_000); await tick();
  const st = last(msgs);
  assert.ok(st.players.every((p: any) => p.voted && p.vote === null), "all voted, no values before reveal");
  assert.ok(msgs.some((m) => m.type === "hover" && m.on), "bots hover before they pick");
  s.send({ type: "reveal" }); await tick();
  const g = groupRows(last(msgs).players.map((p: any) => ({ id: p.id, vote: p.vote })));
  assert.deepEqual(g.rows.map((r) => [r.card, r.ids.length, r.majority, r.outlier]), [["5", 2, true, false], ["8", 1, false, false], ["13", 1, false, true]], "split with an outlier");
  t.converge(); adv(10_000); await tick();
  assert.deepEqual(groupRows(last(msgs).players.map((p: any) => ({ id: p.id, vote: p.vote }))).rows.map((r) => [r.card, r.ids.length]), [["5", 3], ["8", 1]], "Cy moved to the majority");
  assert.ok(t.converged);
  // user picked 13: Cy dodges to 21 so there is still a majority
  const t2 = createTutorial("Zed", clk().c); const s2 = t2.connect(); s2.send({ type: "deal" }); s2.send({ type: "vote", card: "13" }); t2.play();
  t2.stop();
}

{ // tour: gates, snapshot per step, Back restores, done/skip callbacks
  const { c, adv } = clk(); const exits: string[] = [];
  const tour = createTour((w) => exits.push(w), "Zed", c); const s = tour.t.connect(); s.on("message", () => {}); await tick();
  tour.start();
  tour.next(); tour.next(); assert.equal(tour.step.id, "deal");
  tour.next(); assert.equal(tour.step.id, "deal", "Next blocked until Deal");
  s.send({ type: "deal" }); tour.next(); assert.equal(tour.step.id, "hand");
  tour.next(); assert.equal(tour.step.id, "hand", "Next blocked until a pick");
  s.send({ type: "vote", card: "3" }); tour.next(); assert.equal(tour.step.id, "facedown");
  assert.ok(!tour.ready, "waiting for the bots");
  adv(10_000); assert.ok(tour.ready);
  tour.back(); assert.equal(tour.step.id, "hand"); assert.equal(tour.t.room.players[0].vote, null, "Back restores the state at that step: your pick is undone");
  assert.equal(tour.t.room.phase, "voting");
  tour.back(); tour.back(); assert.equal(tour.step.id, "roles"); assert.equal(tour.t.room.phase, "waiting");
  for (let i = tour.i; i < STEPS.length - 1; i++) { // walk it all with the required actions
    const id = tour.step.id;
    if (id === "deal") s.send({ type: "deal" });
    if (id === "hand") s.send({ type: "vote", card: "5" });
    if (id === "facedown") adv(10_000);
    if (id === "reveal") s.send({ type: "reveal" });
    if (id === "results") adv(10_000);
    if (id === "next") s.send({ type: "deal" });
    tour.next(); assert.equal(tour.i, i + 1, "advanced from " + id);
  }
  assert.equal(tour.step.id, "done"); assert.deepEqual(exits, []);
  tour.next(); assert.deepEqual(exits, ["done"], "finishing calls done");
  const t2 = createTour((w) => exits.push(w), "Zed", c); t2.start(); t2.skip(); assert.deepEqual(exits, ["done", "skip"]);
}
console.log("tutorial.test ok");
