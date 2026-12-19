// The tutorial's fake room: no network, no server. It runs the same pure functions as the real room (room.ts), speaks the same messages as the room socket,
// and plays three scripted bots. The room page cannot tell it from a WebSocket (same on/send/close).
import { clear, deal, DECK, groupRows, hover, join, newRoom, react, reveal, REACTIONS, view, vote, type Card, type Room } from "./room.ts";

export type Clock = { set(f: () => void, ms: number): unknown; clear(h: unknown): void };
const realClock: Clock = { set: (f, ms) => setTimeout(f, ms), clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) };

export const ME = "you";
// Seat order: you (dealer), then the bots. Ada and Ben agree, Cy is the outlier until the rows show how to converge.
export const BOTS = [{ id: "ada", name: "Ada" }, { id: "ben", name: "Ben" }, { id: "cy", name: "Cy" }] as const;
const PICK: Record<string, Card> = { ada: "5", ben: "5", cy: "13" };
const DECOY: Card[] = ["2", "8", "3"]; // cards a bot looks at before choosing (hover marker only, never a value)

type Handler = (m?: any) => void;
export type FakeSocket = { on(ev: "open" | "close" | "message", f: Handler): void; send(m: any): void; close(): void };

export function createTutorial(name = "You", clock: Clock = realClock) {
  let room: Room = newRoom();
  let converged = false;
  let sock: Record<string, Handler[]> = { open: [], close: [], message: [] };
  let timers: unknown[] = [];
  const subs = new Set<() => void>();
  const emit = (m: unknown) => { const hs = sock.message; queueMicrotask(() => hs.forEach((f) => f(m))); }; // async like a real socket

  join(room, ME, name);
  BOTS.forEach((b) => join(room, b.id, b.name));

  const push = () => {
    const now = Date.now();
    room.players.forEach((p) => (p.seen = now)); // nobody on this table is ever "slow"
    emit(view(room, ME, now));
    subs.forEach((f) => f());
  };
  const later = (ms: number, f: () => void) => { timers.push(clock.set(f, ms)); };
  const cancel = () => { timers.forEach((h) => clock.clear(h)); timers = []; };
  const botHover = (id: string, card: Card | null) => { const h = hover(room, id, card); if (h) emit(h); };

  const t = {
    get room() { return room; },
    get converged() { return converged; },
    onChange(f: () => void) { subs.add(f); return () => void subs.delete(f); },
    /** What the room page gets instead of connect(): same events, same messages. */
    connect(): FakeSocket {
      sock = { open: [], close: [], message: [] };
      const mine = sock;
      queueMicrotask(() => mine.open.forEach((f) => f()));
      return {
        on: (ev, f) => void mine[ev].push(f),
        close: () => {},
        send: (m) => {
          if (m.type === "ping") return emit({ type: "pong" });
          if (m.type === "join") return push();
          if (m.type === "hover") { if (DECK.includes(m.card) || m.card === null) hover(room, ME, m.card); return; }
          if (m.type === "react") { const r = REACTIONS.includes(m.emoji) && react(room, ME, m.emoji); if (r) emit(r); return; }
          if (m.type === "vote" && !DECK.includes(m.card)) return;
          // Same order as the server: a pick/clear ends hovers first, then the room function decides.
          const ends = m.type === "vote" ? [ME] : m.type === "clear" ? room.players.map((p) => p.id) : [];
          const ends_ = ends.flatMap((id) => hover(room, id, null) ?? []);
          const ok = m.type === "clear" ? clear(room, ME) : m.type === "vote" ? vote(room, ME, m.card) : m.type === "reveal" ? reveal(room, ME) : m.type === "deal" ? deal(room, ME) : false;
          if (ok) { ends_.filter((h) => h.playerId !== ME).forEach(emit); push(); }
        },
      };
    },
    /** Bots look at a few cards, then pick, one after the other. Cy dodges the user's card so the first reveal always has a clear majority and an outlier. */
    play() {
      BOTS.forEach((b, i) => {
        const at = 600 + i * 1500;
        later(at, () => botHover(b.id, DECOY[i]));
        later(at + 700, () => botHover(b.id, null));
        later(at + 1000, () => botHover(b.id, DECOY[(i + 1) % 3]));
        later(at + 1700, () => {
          if (room.phase !== "voting") return;
          const mine = room.players.find((p) => p.id === ME)?.vote;
          botHover(b.id, null);
          vote(room, b.id, b.id === "cy" && mine === "13" ? "21" : PICK[b.id]);
          push();
        });
      });
    },
    /** After the reveal Cy moves to the majority row, the way a real player converges. */
    converge() {
      later(3500, () => {
        const row = groupRows(room.players.map((p) => ({ id: p.id, vote: p.vote }))).rows.find((r) => r.majority && !r.outlier);
        if (row && room.phase === "revealed") { vote(room, "cy", row.card); push(); }
        converged = true;
        subs.forEach((f) => f());
      });
    },
    snapshot: () => JSON.stringify({ room, converged }),
    /** Jump back to a stored point: timers stop, hover markers end, the client gets the state. */
    restore(s: string) {
      cancel();
      ({ room, converged } = JSON.parse(s));
      BOTS.forEach((b) => botHover(b.id, null));
      push();
    },
    stop() { cancel(); subs.clear(); sock = { open: [], close: [], message: [] }; },
  };
  return t;
}
export type Tutorial = ReturnType<typeof createTutorial>;

export type Step = { id: string; title: string; text: string; target?: string; todo?: string; ready?: (t: Tutorial) => boolean; enter?: "play" | "converge" };
const me = (t: Tutorial) => t.room.players.find((p) => p.id === ME)!;
export const STEPS: Step[] = [
  { id: "welcome", title: "Welcome to the table", target: ".table", text: "Scrum poker is how a team estimates a story. Everyone picks a card in secret, and nobody sees a card until the dealer reveals them, so nobody is swayed by anyone else. This is a practice table with three bot players: Ada, Ben and Cy. Nothing leaves your browser." },
  { id: "roles", title: "Dealer or player", target: ".role", text: "This badge shows your role. The dealer runs the round (Deal, Reveal, Deal next round). Everyone votes, the dealer too. In a real room the first person in is the dealer and everyone who joins with the code is a player. Here you are both, so you can try every action." },
  { id: "deal", title: "Deal (dealer only)", target: "[data-tour=dealer]", todo: "Press Deal to continue.", ready: (t) => t.room.phase !== "waiting", text: "Only the dealer sees these buttons. Press Deal to start the round. Players just wait for it." },
  { id: "hand", title: "Your hand", target: ".hand", todo: "Pick a card to continue.", ready: (t) => !!me(t).vote, text: "These are your cards. Click one, or drag it onto your seat, to play it. Pick any card you like for this practice story." },
  { id: "facedown", title: "Face-down cards", target: ".table", enter: "play", todo: "Wait for Ada, Ben and Cy to pick.", ready: (t) => t.room.players.every((p) => p.vote), text: "Your card now sits face-down on your seat. Hover your seat to peek at it: only you can. Everyone else only sees that you have played. Watch the others: a small card over a seat means that player is looking at the cards." },
  { id: "change", title: "Change your mind", target: ".hand", text: "You can pick another card any time before the reveal. Your first card goes back to your hand. Try it, or just continue." },
  { id: "strip", title: "Round status", target: ".strip", text: "This strip shows the round number and how many players have voted. When everyone has played it tells you the dealer can reveal." },
  { id: "tip", title: "The instruction box", target: ".tip", text: "This box at the bottom always tells you what to do next, for your role and for this moment of the round." },
  { id: "reveal", title: "Reveal (dealer only)", target: "[data-tour=dealer]", todo: "Press Reveal to continue.", ready: (t) => t.room.phase === "revealed", text: "When everyone has played, the dealer presses Reveal. All cards turn face-up at once." },
  { id: "results", title: "Reading the results", target: ".rows", enter: "converge", todo: "Wait a moment: Cy is about to move.", ready: (t) => t.converged, text: "Cards are grouped in a row per value. ★ Majority marks the biggest row. ⚠ Outlier marks a vote far from the rest, a good reason to talk. The average is shown below. Anyone can still move their card to another row: watch Cy join the majority, or drag your own card to a row." },
  { id: "react", title: "Reactions", target: ".reacts", text: "Tap an emoji to react. Everybody sees it pop above your card. Optional: try one." },
  { id: "next", title: "Next round (dealer only)", target: "[data-tour=dealer]", todo: "Press Deal next round to continue.", ready: (t) => t.room.round > 1, text: "When the team has agreed, the dealer presses Deal next round. The table clears and a new story begins." },
  { id: "history", title: "Past rounds", target: ".pill.round", text: "Open the round button to see how earlier rounds ended. Optional: try it." },
  { id: "done", title: "You're ready", text: "That's the whole game: the dealer deals, everyone picks, the dealer reveals, the team talks and converges, then the next round. Head home to deal a real room or join one with a code." },
];

/** The guided walk over the fake room. next/back/skip are what the overlay buttons and arrow keys call; onExit("done") on the last Next, onExit("skip") otherwise. */
export function createTour(onExit: (why: "done" | "skip") => void, name?: string, clock?: Clock) {
  const t = createTutorial(name, clock);
  const snaps: string[] = []; // room state at each step's last arrival: Back jumps to it
  let i = 0;
  const subs = new Set<() => void>();
  const notify = () => subs.forEach((f) => f());
  const arrive = () => {
    snaps[i] = t.snapshot();
    const e = STEPS[i].enter;
    if (e === "play") t.play(); else if (e === "converge") t.converge();
    notify();
  };
  t.onChange(notify);
  const tour = {
    t,
    get i() { return i; },
    get step() { return STEPS[i]; },
    get ready() { return STEPS[i].ready?.(t) ?? true; },
    onChange(f: () => void) { subs.add(f); return () => void subs.delete(f); },
    start() { arrive(); },
    next() {
      if (!tour.ready) return;
      if (i === STEPS.length - 1) { tour.stop(); return onExit("done"); }
      i++; arrive();
    },
    back() { if (i > 0) { i--; t.restore(snaps[i]); const e = STEPS[i].enter; if (e === "play") t.play(); else if (e === "converge") t.converge(); notify(); } },
    skip() { tour.stop(); onExit("skip"); },
    stop() { t.stop(); subs.clear(); },
  };
  return tour;
}
