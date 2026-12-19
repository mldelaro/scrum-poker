import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { connect } from "void/ws";
import { DECK, groupRows, MAX_ROUNDS, handCards, HIDDEN, inferno, REACTIONS, type Card } from "./room";
import { DisplayName, loadName } from "./DisplayName";
import { hooks, navAt, useGo, useOnline } from "./nav";
import { Overlay } from "./Overlay";
import { LINK_SLOW_MS, PING_MS, SLOW_RTT_MS } from "./limits";

type Net = "ok" | "slow" | "away";
type Link = "ok" | "slow" | "reconnecting"; // own connection to the room
type Player = { id: string; name: string; net: Net; voted: boolean; coffee: boolean; voteSeq: number; vote: Card | null };
type State = { you: string; dealer: string | null; phase: "waiting" | "voting" | "revealed"; revealed: boolean; round: number; history: { round: number; majority: Card[] }[]; spectators: { id: string; name: string | null }[]; players: Player[]; stats: { average: number | null; consensus: Card | null } | null; revealAgree?: boolean };
type Socket = ReturnType<typeof connect<"/room/:code">>;

const label = (c: Card) => (c === "coffee" ? "☕" : c);
const NOTES = { join: "joined", leave: "left", dealer: "is now the dealer" };
const ERRORS = { full: "Room is full.", name: "Enter a name (1-24 characters).", rejoin: "", noroom: "No live room with that code.", rounds: `Round limit reached (${MAX_ROUNDS}). Start a new room.` };
const NET_LABEL = { slow: "Slow", away: "Away" } as const;
const NET_SR = { slow: "slow connection", away: "away" } as const; // greyed seats also say it in text
// Per-tab secret that lets this tab take its seat back after a drop; the server never shares it.
const seatKey = () => { try { return sessionStorage.getItem("poker-cid") ?? (sessionStorage.setItem("poker-cid", crypto.randomUUID()), sessionStorage.getItem("poker-cid")!); } catch { return crypto.randomUUID(); } };
// A card that turns: .ff (value, face-up) and .bf (back); .fl plays the one-shot turn-down, .fh is the hover turn (transition only).
const faces = (front: string, back: React.ReactNode) => <span className="fl"><span className="fh"><i className="ff">{front}</i><i className="bf">{back}</i></span></span>;
// Face-down -> face-up (or the reverse) while the element travels: one WAAPI transform animation (perspective turn innermost, after the FLIP translate/scale t0 -> t1) plus a discrete face swap at 90deg.
// Plain animate() objects are not CSSAnimations, so the FLIP "mid CSS animation" guard ignores them. shortcut: the back is a fixed stripe look, keep it in step with .card.back.
const BACK = { backgroundImage: "repeating-linear-gradient(45deg, #8C1D40 0 6px, #5C0025 6px 12px)", color: "transparent", borderColor: "#FFC627" };
const turn = (el: HTMLElement, t0: string, t1: string, toFront: boolean, fill?: FillMode) => {
  const c = getComputedStyle(el), front = { backgroundImage: c.backgroundImage, color: c.color, borderColor: c.borderColor }, [a, b] = toFront ? [BACK, front] : [front, BACK];
  const pv = (deg: number) => `perspective(600px) rotateY(${deg}deg)`;
  return el.animate([{ ...a, transform: t0 + pv(toFront ? 180 : 0), offset: 0 }, { ...a, offset: 0.5 }, { ...b, offset: 0.501 }, { ...b, transform: t1 + pv(toFront ? 0 : 180), offset: 1 }], { duration: 650, easing: "cubic-bezier(.34,1.2,.64,1)", fill });
};
// Revealed re-vote choreography. Rows shown = a staged copy of the real rows: a new value's row fades in first (the others FLIP to make room), then the card moves in;
// an emptied row stays until its card has left, then fades out and the rows below FLIP up. Steps: 1 new rows in, 2 cards move, 3 emptied rows fade, 0 settled.
type DRow = { card: Card; ids: string[]; st?: "in" | "out" };
type View = { k: string; step: number; rows: DRow[]; tgt: DRow[]; gone: DRow[] };
const NOVIEW: View = { k: "", step: 0, rows: [], tgt: [], gone: [] };
const byDeck = (rs: DRow[]) => [...rs].sort((a, b) => DECK.indexOf(a.card) - DECK.indexOf(b.card));
const STEP_MS = [320, 700, 300]; // fade-in, card travel, fade-out
const advance = (v: View): View => v.step === 1 ? { ...v, step: v.gone.length ? 2 : 0, rows: byDeck([...v.tgt, ...v.gone]) }
  : v.step === 2 ? { ...v, step: 3, rows: byDeck([...v.tgt, ...v.gone.map((r) => ({ ...r, st: "out" as const }))]) } : { ...v, step: 0, rows: v.tgt, gone: [] };
const BASE = DECK.filter((c) => !HIDDEN.includes(c)); // the hand; 0/34/55/110 fan out from "?"

// fake: the tutorial passes its own socket (same on/send/close as the room socket); the same UI then runs on a local fake room, offline.
export default function RoomView({ fake, lockClear }: { fake?: () => unknown; lockClear?: boolean }) {
  const nav = useGo();
  const online = useOnline();
  const [link, setLink] = useState<Link>("ok");
  const ro = link === "reconnecting" || (!online && !fake); // no live socket: the last state stays visible, read-only
  const [code, setCode] = useState("");
  const [name, setName] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [raw, setState] = useState<State | null>(null);
  const [intro, setIntro] = useState(false); // ~1.2s after the first room state of this visit: everything new slides in from the right (staggered); later mounts slide with no delay
  const D = (n: number) => (intro ? ({ "--d": n } as React.CSSProperties) : undefined);
  const I = intro ? " in" : "";
  // Others grey only on server-confirmed state (away, or slow = 10s of silence). While our own link is slow or reconnecting that state may be stale, so nobody greys (our overlay covers it).
  const state = useMemo(() => raw && (ro || link === "slow" ? { ...raw, players: raw.players.map((p) => (p.id === raw.you ? p : { ...p, net: "ok" as Net })) } : raw), [raw, ro, link]);
  const [cues, setCues] = useState<Record<string, { on: boolean; slot: number; seq: number }>>({}); // value-less: where the marker sits means nothing
  const [toasts, setToasts] = useState<{ id: number; text: string }[]>([]);
  const [error, setError] = useState("");
  const [mine, setMine] = useState<Card | null>(null);
  const [copied, setCopied] = useState<"Code" | "Room Link" | null>(null);
  const [eye, setEye] = useState<"players" | "watchers" | null>(null); // header popover open now (one at a time)
  const [hist, setHist] = useState(false); // past-rounds dropdown
  const histBox = useRef<HTMLSpanElement>(null);
  const eyeTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [spec, setSpec] = useState(false); // spectator: watches only
  const [reacts, setReacts] = useState<Record<string, { emoji: string; seq: number }>>({});
  const [blaze, setBlaze] = useState({ k: 0, on: false });
  const sock = useRef<Socket | null>(null);
  const lastHover = useRef(0);
  const hoverTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [drag, setDrag] = useState<{ card: Card; dx: number; dy: number; over: boolean } | null>(null);
  const press = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const dropped = useRef(false);
  const round = useRef(0);
  const [settled, setSettled] = useState(0); // round whose deal-in has finished: cards that return later must not fly in from the deck
  const left = useRef(false);
  const agree = useRef<(() => void) | null>(null), agreeTok = useRef(0); // reveal handshake: queued by the state message, started by the layout effect once the reveal moves exist, cancelled by any newer state
  const cur = useRef({ name: "", anon: false }); // what a (re)join announces
  type Box = { x: number; y: number; w: number; h: number; el: Element; s?: boolean; c?: { x: number; y: number; w: number; h: number } }; // s: was on a seat (face-down); c: the card inside a row card
  const rects = useRef(new Map<string, Box>());
  const snap = useRef(new Map<string, Box & { t: number }>()); // where a card was the instant it was picked (a drag drop point, or an open fan)
  const lastDeal = useRef(0);
  const lastPhase = useRef<string | undefined>(undefined);
  const handKey = useRef(0); // round of the deal that built the hand: Deal next round keeps the same hand (no remount, no deal-in)
  const nb = useRef(false); // this table mounted straight from the rows: seats do not slide in from the right, FLIP moves them
  const wasRows = useRef(false);
  const prevSt = useRef<State | null>(null);
  const turned = useRef<Record<string, number>>({}); // voteSeq of a card that just went from coffee (face-up) to a face-down pick: it turns
  const prevVoted = useRef(false);
  const [vw, setVw] = useState<View>(NOVIEW);
  const firstTable = useRef<boolean | null | 0>(null); // table (true) or rows (false) shown on the first state; 0 once that view was replaced

  // FLIP, one physical copy: a card is [data-card] (hand button, own seat, own value row) or [data-pid] (others' rows). A [data-card] element that mounted
  // somewhere new starts at the old spot (from the pick snapshot if fresh) and transitions to its place; [data-slot] hand slots slide when a gap opens or closes.
  // shortcut: a move interrupted mid-flight restarts from its in-flight position; a 110 row card shakes (animation beats inline transform) so it snaps.
  useLayoutEffect(() => {
    const deal = handKey.current, toVoting = lastPhase.current === "revealed" && state?.phase === "voting";
    const old = lastDeal.current === deal || !lastDeal.current ? rects.current : new Map<string, Box>(); // a new hand starts from the deck, not from old spots; Deal next round keeps the hand, so everything flies back
    lastDeal.current = deal;
    lastPhase.current = state?.phase;
    const rm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const next = new Map<string, Box>(), slots = new Map<string, DOMRect>(), shifts = new Map<Element, { x: number; y: number }>(), late: (() => void)[] = []; // shifts: rows that FLIP this render (cards inside subtract the row's shift); late: row transforms applied after every rect is measured
    document.querySelectorAll<HTMLElement>("[data-pid],[data-card],[data-slot],[data-seat],[data-rc]").forEach((el) => {
      const d = el.dataset, key = d.card ? "c" + d.card : d.slot ? "s" + d.slot : d.seat ? "t" + d.seat : d.pid ?? "t" + d.rc; // t<id>: a player's seat (voting) or row card (revealed)
      if (el.closest(".in")?.getAnimations().length) return; // inside an entering block: its rect is mid-slide
      if (d.slot && el.getAnimations().some((a) => "animationName" in a)) return; // mid deal-in the rect is the stacked start pose: recording it would FLIP the slot out of the stack on the next render
      const r = el.getBoundingClientRect(), box: Box = { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height, el, s: !!el.closest(".seat") }; // s is recorded now: once React removes a card its seat is no longer an ancestor
      const hov = !!d.flip && el.matches(":hover,:focus-within"); // hover scale distorts the rect: keep the old one
      const o = old.get(key), s = snap.current.get(key), fresh = s && Date.now() - s.t < 1500;
      next.set(key, hov && o?.el === el ? o : box);
      if (d.rc) { next.set("t" + d.rc, box); const c = el.querySelector(".card")?.getBoundingClientRect(); if (c) box.c = { x: c.left + scrollX, y: c.top + scrollY, w: c.width, h: c.height }; }
      if (d.seat) { const sr = el.querySelector(".slot")?.getBoundingClientRect(); if (sr) slots.set(d.seat, DOMRect.fromRect({ x: sr.left + scrollX, y: sr.top + scrollY, width: sr.width, height: sr.height })); }
      if (hov) return;
      let from: Box | undefined;
      if (d.card) { if (!o || o.el !== el) { from = fresh ? s : o; snap.current.delete(key); } }
      else if (o && (d.slot || d.flip || (d.seat && (o.el as HTMLElement).dataset.rc)) && (o.x !== box.x || o.y !== box.y)) from = o;
      if (!from || el.getAnimations().some((a) => "animationName" in a)) return;
      // A move's start rect is recorded mid-flight: once it has landed, record where it really rests.
      const rest = () => setTimeout(() => { const e = rects.current.get(key), b = el.getBoundingClientRect(); if (e?.el === el) Object.assign(e, { x: b.left + scrollX, y: b.top + scrollY, w: b.width, h: b.height }); }, 800);
      let sh: { x: number; y: number } | undefined, a: Element | null = el.parentElement;
      while (a && !(sh = shifts.get(a))) a = a.parentElement;
      const sx = sh?.x ?? 0, sy = sh?.y ?? 0;
      const fromSeat = !rm && !!from.s; // a face-down card on a seat: it turns face-up on its way
      if (d.card && fromSeat && el.matches("button.card, .rcard .card")) { // hand (clear / re-pick) or own row (reveal): centre-based FLIP so the turn spins on the card's own centre
        const dx = from.x + from.w / 2 - (box.x + box.w / 2) - sx, dy = from.y + from.h / 2 - (box.y + box.h / 2) - sy;
        rest();
        turn(el, `translate(${dx}px, ${dy}px) scale(${from.w / box.w}, ${from.h / box.h}) `, "translate(0px, 0px) scale(1, 1) ", true);
        return;
      }
      const sc = d.card ? ` scale(${from.w / box.w}, ${from.h / box.h})` : "", dx = from.x - box.x - sx, dy = from.y - box.y - sy;
      if (d.pid && !dx && !dy) return; // moved only because its row moved
      const go = () => {
        el.style.transition = "none";
        el.style.transformOrigin = "0 0";
        el.style.transform = `translate(${dx}px, ${dy}px)${sc}`;
        el.getBoundingClientRect();
        el.style.transition = "transform .65s cubic-bezier(.2,.9,.25,1.15)";
        el.style.transform = "";
        setTimeout(() => { el.style.transition = ""; el.style.transformOrigin = ""; }, 750);
      };
      if (el.matches(".vrow")) { shifts.set(el, { x: dx, y: dy }); late.push(go); } else go();
      rest();
      if (fromSeat && d.flip && el.matches(".rcard")) { const c = el.querySelector<HTMLElement>(".card"); if (c) turn(c, "", "", true); } // reveal: others' cards turn up on the way to their row
    });
    late.forEach((f) => f());
    // Deal next round: the row cards of the others are gone with the rows, so a copy of each flies back to its seat, turns face-down and vanishes (a seat holds no card until a pick).
    if (toVoting && !rm) {
      const done = new Set<Element>();
      for (const o of old.values()) {
        const pid = (o.el as HTMLElement).dataset.pid, t = pid && slots.get(pid);
        if (done.has(o.el) || !o.c || !t || !o.el.classList.contains("rcard")) continue;
        done.add(o.el);
        const g = o.el.querySelector(".card")!.cloneNode(true) as HTMLElement;
        g.removeAttribute("data-card");
        g.style.cssText = `position:absolute;left:${o.c.x}px;top:${o.c.y}px;width:${o.c.w}px;height:${o.c.h}px;margin:0;font-size:1.5rem;z-index:40;pointer-events:none`;
        document.body.appendChild(g);
        const dx = t.x + t.width / 2 - (o.c.x + o.c.w / 2), dy = t.y + t.height / 2 - (o.c.y + o.c.h / 2);
        const a = turn(g, "translate(0px, 0px) scale(1, 1) ", `translate(${dx}px, ${dy}px) scale(${t.width / o.c.w}, ${t.height / o.c.h}) `, false, "forwards");
        g.animate([{ opacity: 1, offset: 0 }, { opacity: 1, offset: 0.85 }, { opacity: 0, offset: 1 }], { duration: 650, fill: "forwards" });
        a.onfinish = () => g.remove();
      }
    }
    rects.current = next;
    if (agree.current) {
      const f = agree.current, t = agreeTok.current;
      agree.current = null;
      const go = () => { if (t === agreeTok.current && !left.current) f(); };
      if (rm) go();
      else requestAnimationFrame(() => { // wait for the reveal's own moves (WAAPI turns/flights, transform transitions), capped at 1.5s
        const run = document.getAnimations().filter((a) => (a instanceof CSSTransition ? a.transitionProperty === "transform" : !("animationName" in a)) && Number.isFinite(a.effect?.getComputedTiming().endTime));
        Promise.race([Promise.allSettled(run.map((a) => a.finished)), new Promise((ok) => setTimeout(ok, 1500))]).then(go);
      });
    }
  });

  useEffect(() => {
    setCode(fake ? "DEMO1" : location.pathname.split("/").pop()!.toUpperCase());
    setSpec(new URLSearchParams(location.search).get("role") === "spectator");
    const n = loadName() || (fake ? "You" : "");
    const a = new URLSearchParams(location.search).get("anon") === "1" || !n;
    setName(n);
    cur.current = { name: n, anon: a };
  }, []);

  // Two or more 110s on the table: whole play area on fire for ~2.5s, once per false -> true transition.
  const fire = !!state?.revealed && inferno(state.players.map((p) => p.vote));
  useEffect(() => {
    if (!fire) return;
    setBlaze((b) => ({ k: b.k + 1, on: true }));
    setTimeout(() => setBlaze((b) => ({ ...b, on: false })), 2500);
  }, [fire]);

  const dealtRound = state?.phase && state.phase !== "waiting" ? handKey.current : 0;
  useEffect(() => {
    if (!dealtRound) return;
    const t = setTimeout(() => setSettled(dealtRound), 1600); // after the staggered deal-in ends
    return () => clearTimeout(t);
  }, [dealtRound]);

  useEffect(() => {
    if (!(spec || name) || !code) return;
    // Own socket with exponential backoff (1s, 2s, 4s ... 15s, jittered) and a 2s heartbeat: drop-in/drop-out friendly, the server keeps the seat for 20 seconds.
    let s: Socket, tries = 0, timer: ReturnType<typeof setTimeout>, beat: ReturnType<typeof setInterval>, sent = 0, lastPong = 0, lag = false, dead = false;
    const enter = () => { const c = cur.current; s.send(spec ? { type: "watch", ...(c.anon || !c.name ? {} : { name: c.name }) } : { type: "join", name: c.name, cid: seatKey() }); };
    const open = () => {
      s = fake ? fake() as Socket : connect("/room/:code", { params: { code }, reconnect: false });
      sock.current = s;
      s.on("open", () => { tries = 0; lastPong = Date.now(); setLink("ok"); enter(); });
      s.on("close", () => {
        clearInterval(beat);
        if (dead || left.current) return;
        setLink("reconnecting");
        timer = setTimeout(open, Math.min(15_000, 1000 * 2 ** tries++) * (0.75 + Math.random() * 0.5));
      });
      s.on("open", () => {
        clearInterval(beat);
        let n = 0;
        beat = setInterval(() => { // 1s tick: the slow check runs every second, a ping goes out every PING_MS
          if (n++ % (PING_MS / 1000) === 0) { sent = Date.now(); s.send({ type: "ping", ...(lag ? { slow: true } : {}) }); }
          setLink((l) => (l === "reconnecting" ? l : Date.now() - lastPong > LINK_SLOW_MS ? "slow" : "ok")); // slow = no server reply for LINK_SLOW_MS (the overlay)
        }, 1000);
      });
      s.on("message", (m) => { if (m.type === "pong") { lastPong = Date.now(); lag = lastPong - sent > SLOW_RTT_MS; setLink("ok"); } });
      wire(s);
    };
    // One bubble per seat: same pop as a reaction. Late seq = unique, so the keyframe replays.
    const pop = (emoji: string, ids: string[], seq = Date.now()) => {
      setReacts((r) => ({ ...r, ...Object.fromEntries(ids.map((id) => [id, { emoji, seq }])) }));
      setTimeout(() => setReacts((r) => Object.fromEntries(Object.entries(r).filter(([k, v]) => !(ids.includes(k) && v.seq === seq)))), 3000);
    };
    const wire = (s: Socket) => {
    // Entrance vs page slide: a state that arrives while the home<->room slide still runs (~450ms) waits for it, so the room never slides twice. Later messages queue behind it, in order.
    let gate: Promise<void> | null = null;
    const gated = <M extends { type: string }>(h: (m: M) => void) => (m: M) => {
      if (!gate && m.type === "state" && !prevSt.current && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
        const wait = navAt.t + 520 - performance.now();
        if (wait > 0) gate = new Promise((ok) => setTimeout(() => { gate = null; ok(); }, wait));
      }
      if (gate) gate.then(() => h(m)); else h(m);
    };
    s.on("message", gated((m) => {
      if (m.type === "state") {
        if (left.current) return; // leaving: the room stays as it was for the slide out
        const st = m as unknown as State;
        if (!prevSt.current) { setIntro(true); setTimeout(() => setIntro(false), 1200); }
        st.players.forEach((p) => { if (p.voted && !p.coffee && prevSt.current?.players.find((x) => x.id === p.id)?.coffee) turned.current[p.id] = p.voteSeq; });
        if (!prevSt.current || (st.phase === "voting" && prevSt.current.phase === "waiting")) handKey.current = st.round; // only the first deal (waiting -> voting) or entering the room builds a hand: later voting states and Deal next round keep it, so no deal-in replays
        agreeTok.current++;
        agree.current = st.revealAgree && prevSt.current && !prevSt.current.revealed ? () => pop("🤝", st.players.map((p) => p.id)) : null; // handshake on every seat, only on the move into revealed, once everything has landed
        prevSt.current = st;
        setState(st);
        if (st.revealed || st.round !== round.current) setCues({});
        const v = !!st.players.find((p) => p.id === st.you)?.voted;
        if (st.round !== round.current || (prevVoted.current && !v)) setMine(null); // new deal or "clear": the card goes home
        prevVoted.current = v;
        round.current = st.round;
      } else if (m.type === "hover") setCues((c) => {
        const prev = c[m.playerId]?.slot ?? -1;
        let slot = prev;
        if (m.on) while (slot === prev) slot = Math.floor(Math.random() * 5); // always a different slot than the last move, even across an off/on batch
        if (m.on) setTimeout(() => setCues((x) => (x[m.playerId]?.seq === m.seq ? { ...x, [m.playerId]: { ...x[m.playerId], on: false } } : x)), 20000); // marker expires 20s after that player's last hover event
        return { ...c, [m.playerId]: { on: m.on, slot: m.on ? slot : Math.max(prev, 0), seq: m.seq } };
      });
      else if (m.type === "react") pop(m.emoji, [m.playerId], m.seq);
      else if (m.type === "note") {
        const t = { id: Math.random(), text: `${m.name} ${NOTES[m.kind]}` };
        setToasts((x) => [...x.slice(-3), t]);
        setTimeout(() => setToasts((x) => x.filter((y) => y.id !== t.id)), 3000);
      } else if (m.type === "closed") {
        left.current = true; // no rejoin: the room is gone
        s.close();
        nav(`/?closed=${m.reason}`);
      } else if (m.type === "error") {
        if (left.current) return;
        if (m.code === "rejoin") enter();
        else { setError(ERRORS[m.code]); setTimeout(() => setError(""), 4000); }
      }
    }));
    };
    open();
    return () => { dead = true; hooks.leaveHome = undefined; clearTimeout(timer); clearInterval(beat); s.close(); };
  }, [name, code, spec]);

  // Trailing-edge send: a card-to-card move cancels the pending "off", so others get one card->card change (new seq),
  // and a hover inside the ~100ms window is delayed, not dropped. Server also enforces ~10/s.
  const tx = (m: Parameters<Socket["send"]>[0]) => { if (!ro) sock.current?.send(m); };
  const hover = (card: Card | null) => {
    clearTimeout(hoverTimer.current);
    const wait = card ? Math.max(0, 100 - (Date.now() - lastHover.current)) : 60;
    hoverTimer.current = setTimeout(() => { lastHover.current = Date.now(); tx({ type: "hover", card }); }, wait);
  };
  const pick = (card: Card, src?: Element) => {
    if (ro) return;
    const el = src ?? document.querySelector(`[data-card="${card}"]`);
    if (el) { const r = el.getBoundingClientRect(); snap.current.set("c" + card, { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height, el, t: Date.now() }); }
    clearTimeout(hoverTimer.current); lastHover.current = 0; // the server ends our hover on vote; a pending "off"/"on" must not fire after it
    setMine(card); tx({ type: "vote", card });
  };
  // Drop target: before reveal, your own seat (plays the dragged card); after reveal, any row (plays that row's value).
  const dropCard = (x: number, y: number, card: Card): Card | null => {
    if (state?.revealed) return (document.elementsFromPoint(x, y).find((e) => (e as HTMLElement).dataset.row) as HTMLElement | undefined)?.dataset.row as Card ?? null;
    const r = document.querySelector(".seat.own")?.getBoundingClientRect();
    return r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom ? card : null;
  };
  const onDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    press.current = { x: e.clientX, y: e.clientY, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onMove = (e: React.PointerEvent<HTMLButtonElement>, card: Card) => {
    const p = press.current;
    if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    if (!p.moved && Math.hypot(dx, dy) < 6) return;
    p.moved = true;
    setDrag({ card, dx, dy, over: !!dropCard(e.clientX, e.clientY, card) });
  };
  const onUp = (e: React.PointerEvent<HTMLButtonElement>, card: Card) => {
    const p = press.current;
    press.current = null;
    if (!p?.moved) return; // plain click: onClick handles it
    dropped.current = true; // swallow the click that follows a drag
    setTimeout(() => (dropped.current = false));
    const to = e.type === "pointerup" ? dropCard(e.clientX, e.clientY, card) : null;
    if (to) pick(to, e.currentTarget); // the drop point is the card's "before"
    setDrag(null); // anywhere else: the CSS transition springs it back to its hand spot
  };
  // Server removes us at once on "leave"; the short delay lets the message flush before navigating home. Name stays in localStorage.
  const leave = () => {
    left.current = true;
    sock.current?.send({ type: "leave" });
    setTimeout(() => nav("/"), 250);
  };
  hooks.leaveHome = () => { if (left.current) return false; leave(); return true; }; // header title = Leave, then home

  // Copies the room code or the invite link. Fallback for no/blocked Clipboard API: select a hidden input and execCommand.
  const copy = async (what: "Code" | "Room Link") => {
    const url = what === "Code" ? code : `${location.origin}/r/${code}`;
    let ok = false;
    try { await navigator.clipboard.writeText(url); ok = true; } catch {
      const i = document.createElement("input");
      i.value = url; i.setAttribute("readonly", ""); i.style.cssText = "position:fixed;left:-9999px;opacity:0";
      document.body.appendChild(i); i.select();
      try { ok = document.execCommand("copy"); } catch { /* stays false */ }
      i.remove();
    }
    if (ok) { setCopied(what); clearTimeout(copyTimer.current); copyTimer.current = setTimeout(() => setCopied(null), 1500); }
  };
  const copyTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // Popover: hover or click opens; Escape, outside click, or leaving (after a short delay, so the pointer can cross the gap) closes.
  const eyeOpen = (k: "players" | "watchers") => { clearTimeout(eyeTimer.current); setEye(k); };
  const eyeShut = (k: "players" | "watchers") => { clearTimeout(eyeTimer.current); eyeTimer.current = setTimeout(() => setEye((c) => (c === k ? null : c)), 200); };
  useEffect(() => {
    if (!eye) return;
    const out = (e: PointerEvent) => { if (!(e.target as Element).closest(`[data-pop="${eye}"]`)) setEye(null); };
    document.addEventListener("pointerdown", out);
    return () => document.removeEventListener("pointerdown", out);
  }, [eye]);

  useEffect(() => {
    if (!hist) return;
    const out = (e: PointerEvent) => { if (!histBox.current?.contains(e.target as Node)) setHist(false); };
    document.addEventListener("pointerdown", out);
    return () => document.removeEventListener("pointerdown", out);
  }, [hist]);

  useEffect(() => {
    if (!vw.step) return;
    const t = setTimeout(() => setVw((v) => (v.k === vw.k && v.step === vw.step ? advance(v) : v)), STEP_MS[vw.step - 1]);
    return () => clearTimeout(t);
  }, [vw.k, vw.step]);

  useEffect(() => { if (firstTable.current !== null && firstTable.current !== !state?.revealed) firstTable.current = 0; });

  if (name === null) return null;
  if (!name && !spec) {
    return (
      <main>
        <h2 className="pitboss-title">Room <span>{code}</span></h2>
        <form className="panel row" onSubmit={(e) => { e.preventDefault(); const n = draft.trim().slice(0, 24); if (n) { localStorage.setItem("poker-name", n); cur.current = { name: n, anon: false }; setName(n); } }}>
          <DisplayName value={draft} onChange={setDraft} autoFocus />
          <button>Take a seat</button>
        </form>
      </main>
    );
  }

  const isDealer = !spec && state?.dealer === state?.you;
  const voted = state?.players.filter((p) => p.voted).length ?? 0;
  const total = state?.players.length ?? 0;
  const me = state?.players.find((p) => p.id === state.you);
  const own = spec ? null : state?.phase === "voting" ? mine : state?.phase === "revealed" ? me?.vote ?? null : null; // the local card that left the hand
  const inHand = handCards(own);
  // The first view's table keeps its entrance class for as long as it stays mounted: dropping it would let .seat start its own slide-in under the settled table.
  if (state && firstTable.current === null) firstTable.current = !state.revealed;
  const TI = firstTable.current === !state?.revealed ? " in" : "";
  const picked = state?.revealed ? me?.vote ?? null : mine; // after reveal the server's value is the truth
  const grouped = state?.revealed ? groupRows(state.players.map((p) => ({ id: p.id, vote: p.vote }))) : null;
  const tk = grouped ? grouped.rows.map((r) => r.card + ":" + r.ids.join()).join("|") : "";
  if (!grouped && vw.k) setVw(NOVIEW);
  else if (grouped && vw.k !== tk) { // derived during render, so the target rows never flash before the staging starts
    const tgt: DRow[] = grouped.rows.map(({ card, ids }) => ({ card, ids })), have = new Set(vw.rows.map((r) => r.card)), want = new Set(tgt.map((r) => r.card));
    const added = tgt.filter((r) => !have.has(r.card)), gone = vw.rows.filter((r) => !want.has(r.card)).map((r) => ({ card: r.card, ids: [] }));
    if (!vw.rows.length || (!added.length && !gone.length) || matchMedia("(prefers-reduced-motion: reduce)").matches) setVw({ k: tk, step: 0, rows: tgt, tgt, gone: [] });
    else if (!added.length) setVw({ k: tk, step: 2, rows: byDeck([...tgt, ...gone]), tgt, gone });
    else { // own card flies from/to the hand at once (single copy), so it leaves its old row now; others stay put until their new row exists
      const mine = tgt.find((r) => r.ids.includes(state!.you))?.card, alive = new Set(tgt.flatMap((r) => r.ids));
      setVw({ k: tk, step: 1, tgt, gone, rows: byDeck([...vw.rows.map((r) => ({ card: r.card, ids: r.ids.filter((id) => alive.has(id) && (id !== state!.you || r.card === mine)) })), ...added.map((r) => ({ card: r.card, ids: [], st: "in" as const }))]) });
    }
  }
  const shown: DRow[] = grouped ? (vw.k === tk ? vw.rows : grouped.rows) : [];
  if (grouped) nb.current = false; else if (wasRows.current) nb.current = true; // rows -> table keeps no slide-in while this table lives
  wasRows.current = !!grouped;
  const onBreak = state?.revealed ? state.players.filter((p) => p.vote === "coffee") : [];
  const bubble = (id: string) => reacts[id] && <span key={reacts[id].seq} className={`bubble${state?.players.find((p) => p.id === id)?.voted ? " shake" : ""}`} aria-hidden>{reacts[id].emoji}</span>;
  // Alternating keyframe name restarts the wiggle on every reaction without remounting the card.
  const wig = (id: string) => (reacts[id] && state?.players.find((p) => p.id === id)?.voted ? `wig${reacts[id].seq % 2}` : "");
  const tip = !state ? "Connecting…"
    : spec ? { waiting: "Waiting for the dealer to deal", voting: `${voted}/${total} cards played`, revealed: "Cards are face up" }[state.phase]
    : state.phase === "waiting" ? (isDealer ? "Deal when you're ready" : "Waiting for the dealer to deal")
    : state.revealed ? "Cards are face up. Move to the majority or keep your pick" + (isDealer ? ". Deal the next round when ready" : "")
    : (me?.voted ? "Card played. You can change it until the reveal" : "Pick a card (drag it to your seat or click it)") + (isDealer ? `. Reveal when everyone's in (${voted}/${total} played)` : "");

  const cardBtn = (c: Card) => (
    <button key={c} data-card={c} aria-pressed={picked === c} aria-label={c === "coffee" ? "Coffee break" : c === "?" ? "Card ?, more cards behind it" : `Card ${c}`} style={drag?.card === c ? { transform: `translate(${drag.dx}px, ${drag.dy}px) scale(1.14) rotate(-4deg)` } : undefined}
      onPointerEnter={() => hover(c)} onFocus={() => hover(c)} onPointerLeave={() => hover(null)} onBlur={() => hover(null)}
      className={`card${drag?.card === c ? " dragging" : ""}`}
      onPointerDown={onDown} onPointerMove={(e) => onMove(e, c)} onPointerUp={(e) => onUp(e, c)} onPointerCancel={(e) => onUp(e, c)}
      onClick={() => !dropped.current && pick(c)}>{label(c)}</button>
  );

  return (
    <main>
      <Overlay show={ro || link === "slow"} />
      <div className="panel row bar">
        <span className="chip">
          <span className="code">{code}</span>
          {!fake && <><button onClick={() => copy("Code")} aria-label="Copy room code"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><rect x="9" y="9" width="12" height="12" /><path d="M5 15V5a1 1 0 0 1 1-1h10" /></svg></button>
          <button onClick={() => copy("Room Link")} aria-label="Copy room link"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><circle cx="18" cy="5" r="3" /><circle cx="6" cy="12" r="3" /><circle cx="18" cy="19" r="3" /><path d="M8.6 10.5l6.8-4M8.6 13.5l6.8 4" /></svg></button></>}
          {copied && <b className="copied" aria-hidden>Copied {copied}</b>}
        </span>
        <span className="sr-only" role="status" aria-live="polite">{copied ? `Copied ${copied}` : ""}</span>
        {state && ([
          { k: "players" as const, icon: "♠", label: `${state.players.length} ${state.players.length === 1 ? "player" : "players"}, show list`, title: "Players", list: state.players.map((x) => ({ id: x.id, name: x.name as string | null, dealer: x.id === state.dealer, net: x.net })) },
          ...(state.spectators.length ? [{ k: "watchers" as const, icon: "👁", label: `${state.spectators.length} watching`, title: "Watching", list: state.spectators.map((x) => ({ id: x.id, name: x.name, dealer: false, net: "ok" as Net })) }] : []),
        ]).map((g) => (
          <span key={g.k} className="eye in" style={D(0)} data-pop={g.k} onPointerEnter={(e) => e.pointerType === "mouse" && eyeOpen(g.k)} onPointerLeave={(e) => e.pointerType === "mouse" && eyeShut(g.k)}
            onKeyDown={(e) => { if (e.key === "Escape" && eye === g.k) { setEye(null); e.currentTarget.querySelector("button")?.focus(); } }}>
            <button className="pill" aria-expanded={eye === g.k} aria-controls={g.k} aria-label={g.label} onClick={() => (eye === g.k ? setEye(null) : eyeOpen(g.k))}>
              <span aria-hidden>{g.icon} {g.list.length}</span>
            </button>
            {eye === g.k && (
              <div id={g.k} className="pop" role="group" aria-label={g.title}>
                <ul>{g.list.map((x) => <li key={x.id} className={x.name ? "" : "anon"}>{x.name ?? "Anonymous"}{x.dealer && <b className="dtag"> Dealer</b>}{x.id === state.you ? " (you)" : ""}{x.net !== "ok" && x.id !== state.you ? ` (${NET_LABEL[x.net].toLowerCase()})` : ""}</li>)}</ul>
              </div>
            )}
          </span>
        ))}
        <button className="alt leave" onClick={leave}><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d="M9 4H4v16h5M16 8l4 4-4 4M20 12H9" /></svg> Leave</button>
      </div>
      {error && <p role="alert" className="panel in">{error}</p>}
      {state && (
        <p className="strip in" style={D(1)} role="status" aria-live="polite">
          {spec ? <b>Round {state.round}</b> : (
            <span className="eye" ref={histBox} onKeyDown={(e) => { if (e.key === "Escape" && hist) { setHist(false); histBox.current?.querySelector("button")?.focus(); } }}>
              <button className="pill round" aria-expanded={hist} aria-controls="history" onClick={() => setHist(!hist)}>Round {state.round} ▾</button>
              {hist && (
                <div id="history" className="pop" role="group" aria-label="Finished rounds">
                  {state.history.length ? <ul>{[...state.history].reverse().map((h) => <li key={h.round}>Round {h.round} · {h.majority.length ? (h.majority.length > 1 ? "Tied " : "") + h.majority.map(label).join("/") : "--"}</li>)}</ul> : "No finished rounds yet"}
                </div>
              )}
            </span>
          )}
          <span>{state.phase === "waiting" ? "Waiting for the dealer to deal"
            : state.phase === "voting" ? `${voted}/${total} voted${total > 0 && voted === total ? " · Waiting for the dealer to reveal" : ""}`
            : `Revealed${state.stats?.average != null ? ` · avg ${state.stats.average}` : ""}${grouped?.consensus ? " · Consensus!" : ""}`}</span>
        </p>
      )}
      {state && <p className={`role in ${isDealer ? "is-dealer" : ""}`} style={D(2)} role="status">{spec ? "👁 You are a Spectator" : isDealer ? "★ You are the Dealer" : "♠ You are a Player"}</p>}
      {blaze.on && <div key={blaze.k} className="blaze" aria-hidden />}

      {grouped && state ? (
        <ul className={`rows${I}`} aria-label="Revealed cards by value" style={{ listStyle: "none", margin: 0, ...D(3) }}>
          {shown.map((d) => { const r = grouped.rows.find((x) => x.card === d.card); return (
            <li key={d.card} data-row={d.card} data-pid={"row" + d.card} data-flip="1" className={`vrow${r?.majority ? " major" : ""}${r?.tied ? " tied" : ""}${r?.outlier ? " outlier" : ""}${drag ? " target" : ""}${d.st ? " r" + d.st : ""}${d.ids.length ? "" : " empty"}`}
              {...(d.ids.length ? { "aria-label": `${d.card}: ${d.ids.length} ${d.ids.length === 1 ? "player" : "players"}${r?.tied ? ", tied" : r?.majority ? ", majority" : ""}${r?.outlier ? ", outlier" : ""}` } : { "aria-hidden": true })}>
              <div className="rhead" aria-hidden>
                <b>{label(d.card)}</b><span>×{d.ids.length}</span>
                {r?.majority && !grouped.consensus && (r.tied ? <em className="tag tie">⚖ Tied</em> : <em className="tag">★ Majority</em>)}
                {r?.outlier && <em className="tag out">⚠ Outlier</em>}
              </div>
              <div className="rcards">
                {d.ids.map((id) => {
                  const p = state.players.find((x) => x.id === id)!;
                  return (
                    <div key={id} data-rc={id} tabIndex={0} {...(id === state.you && own ? {} : { "data-pid": id, "data-flip": "1" })} className={`rcard${p.net !== "ok" && id !== state.you ? " dim" : ""}${id === state.you ? " own" : ""}${d.card === "110" ? " fire" : ""}`}>
                      <div className={wig(id)}>{d.card === "110" && <div className="embers" aria-hidden><i /><i /><i /><i /><i /></div>}<div className="card" {...(id === state.you && own ? { "data-card": d.card } : {})} aria-hidden>{label(d.card)}</div></div>
                      {bubble(id)}
                      <div className="name">{p.name}{id === state.you ? " (you)" : ""}{id === state.dealer ? " ★" : ""}{p.net !== "ok" && id !== state.you && <span className="sr-only"> ({NET_SR[p.net]})</span>}</div>
                    </div>
                  );
                })}
              </div>
            </li>); })}
          {state.players.some((p) => !p.vote) && <li className="vrow none"><div className="rhead"><b>No card</b></div><div className="name">{state.players.filter((p) => !p.vote).map((p) => <span key={p.id} data-rc={p.id} className="nm">{p.name}{bubble(p.id)}</span>)}</div></li>}
        </ul>
      ) : (
      <ul className={`table${TI}${nb.current ? " nb" : ""}`} aria-label="Players" style={{ listStyle: "none", margin: 0, ...D(3) }}>
        {state?.players.map((p) => {
          const peek = p.id !== state.you && cues[p.id]?.on ? cues[p.id] : null;
          const v = p.id === state.you ? own : null, coffee = v ? v === "coffee" : p.coffee; // own card known locally; others only via the server
          const state_ = p.net === "away" ? "is away, seat held" : p.net === "slow" ? "has a slow connection" : coffee ? "is on a coffee break" : p.voted || v ? "has voted" : peek ? "is looking at the cards" : "thinking";
          return (
            <li key={p.id} data-seat={p.id} tabIndex={0} className={`seat${p.net !== "ok" && p.id !== state.you ? " dim" : ""}${p.id === state.you ? " own" : ""}${p.id === state.you && drag?.over ? " drop" : drag && p.id === state.you ? " target" : ""}`} aria-label={`${p.name}${p.id === state.dealer ? ", dealer" : ", player"}${p.id === state.you ? ", you" : ""}: ${state_}`}>
              {peek && <div key={peek.seq} className="card back peek" style={{ "--s": peek.slot } as React.CSSProperties} aria-hidden />}
              {/* coffee is the one pick shown face-up before the reveal */}
              {coffee ? <div className={wig(p.id)}><div key={v ?? p.voteSeq} data-card={v ?? undefined} className="card" aria-hidden>☕</div></div>
                : v ? <div className={wig(p.id)}><div key={v} data-card={v} role="img" aria-label={`Your card: ${label(v)}`} className="card back mine">{faces(label(v), <>♠<b className="pip" aria-hidden>{label(v)}</b></>)}</div></div>
                : p.voted ? <div className={wig(p.id)}><div key={p.voteSeq} data-pid={p.id} className={`card back${turned.current[p.id] === p.voteSeq ? " turn" : ""}`} aria-hidden>{turned.current[p.id] === p.voteSeq ? faces("☕", "♠") : "♠"}</div></div>
                : <div className="slot" aria-hidden>…</div>}
              {bubble(p.id)}
              {p.id === state.dealer && <div className="dealer-tag" aria-hidden>★ Dealer</div>}
              <div className="name" aria-hidden>{p.name}</div>
              {p.id === state.you && <div className="you-tag" aria-hidden>▲ You</div>}
            </li>
          );
        })}
      </ul>
      )}

      {state?.revealed && (
        <div className="score" aria-live="polite">
          {state.stats?.average != null && <><span>Average</span><b>{state.stats.average}</b></>}
          {grouped?.consensus && <span className="banner">Consensus!</span>}
          {onBreak.length > 0 && <p>☕ {onBreak.length} on a coffee break [{onBreak.map((p, i) => <span key={p.id} className="nm" style={{ marginRight: 0 }}>{i ? ", " : ""}{p.name}{bubble(p.id)}</span>)}]</p>}
        </div>
      )}

      {spec ? null : state && state.phase !== "waiting" ? (
        <div key={handKey.current} className={`hand${settled === handKey.current ? " settled" : ""}${I}`} style={D(4)} role="group" aria-label="Your cards">
          {BASE.map((c) => (
            <div key={c} data-slot={c} className={`hand-deal${c === "?" ? " q" : ""}${drag?.card === c || (c === "?" && drag && HIDDEN.includes(drag.card)) ? " up" : ""}`} style={{ "--i": BASE.indexOf(c) } as React.CSSProperties}>
              <div className="hand-idle" style={{ "--i": BASE.indexOf(c) } as React.CSSProperties}>{inHand.includes(c) ? cardBtn(c) : <div className="slot" aria-hidden>{label(c)}</div>}</div>
              {c === "?" && (
                // Hidden cards: hover or focus on "?" opens the fan; focus inside keeps it open. Never animated on hover (transition only).
                <div className={`fan${drag && HIDDEN.includes(drag.card) ? " open" : ""}`}>{HIDDEN.map((h) => <div key={h}>{inHand.includes(h) ? cardBtn(h) : <div className="slot" aria-hidden>{label(h)}</div>}</div>)}</div>
              )}
            </div>
          ))}
        </div>
      ) : state && (
        // Stacked deck; hover or focus fans it out to preview the faces (not selectable).
        <div key={`${state.round}-${state.phase}`} className={`deck${I}`} style={D(4)} tabIndex={0} role="group" aria-label={`Deck of ${DECK.length} cards: ${DECK.map(label).join(", ")}. Not dealt yet.`}>
          {DECK.map((c, i) => <div key={c} className="dc" style={{ "--i": i } as React.CSSProperties} aria-hidden><div className="dc-face" style={{ "--i": i } as React.CSSProperties}><span>{label(c)}</span></div></div>)}
        </div>
      )}

      {isDealer && state && (
        <div className="row in" data-tour="dealer" style={{ justifyContent: "center", marginBottom: 14, ...D(5) }}>
          {state.phase === "voting" ? <button disabled={voted === 0 || ro} onClick={() => tx({ type: "reveal" })}>Reveal</button>
            : <button className="deal" disabled={ro || (state.round >= MAX_ROUNDS && state.phase === "revealed")} onClick={() => tx({ type: "deal" })}>{state.phase === "waiting" ? "Deal" : "Deal next round"}</button>}
          {state.phase === "revealed" && state.round >= MAX_ROUNDS && <b role="status">{ERRORS.rounds}</b>}
          {state.phase === "voting" && <button className="danger" disabled={ro || lockClear} aria-disabled={lockClear || undefined} onClick={() => tx({ type: "clear" })}>Clear all picks</button>}
        </div>
      )}
      {state && !spec && (
        <div className="row reacts in" role="group" aria-label="Send a reaction" style={{ justifyContent: "center", marginBottom: 14, ...D(6) }}>
          {REACTIONS.map((e) => <button key={e} disabled={ro} className="alt react" aria-label={`React ${e}`} onClick={() => tx({ type: "react", emoji: e })}>{e}</button>)}
        </div>
      )}

      <p className="status tip" role="status" aria-live="polite" data-pid="tip" {...(intro ? { "data-flip": "1" } : {})}>{tip}</p>

      <div className="toasts" aria-hidden>{toasts.map((t) => <div key={t.id} className="toast">{t.text}</div>)}</div>
      <div className="sr-only" style={{ position: "absolute", left: -9999 }} role="status">{toasts.at(-1)?.text}</div>
    </main>
  );
}
