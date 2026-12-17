import { useEffect, useRef, useState } from "react";
import { connect } from "void/ws";
import { DECK, type Card } from "../../src/room";
import "../../src/style.css";

type Player = { id: string; name: string; voted: boolean; voteSeq: number; vote: Card | null };
type State = { you: string; dealer: string | null; phase: "waiting" | "voting" | "revealed"; revealed: boolean; round: number; players: Player[]; stats: { average: number | null; consensus: Card | null } | null };
type Socket = ReturnType<typeof connect<"/room/:code">>;

const label = (c: Card) => (c === "coffee" ? "☕" : c);
const NOTES = { join: "joined", leave: "left", dealer: "is now the dealer" };
const ERRORS = { full: "Room is full (20 players).", name: "Enter a name (1-24 characters).", rejoin: "" };

export default function Room() {
  const [code, setCode] = useState("");
  const [name, setName] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [state, setState] = useState<State | null>(null);
  const [cues, setCues] = useState<Record<string, { on: boolean; slot: number; seq: number }>>({}); // value-less: where the marker sits means nothing
  const [toasts, setToasts] = useState<{ id: number; text: string }[]>([]);
  const [error, setError] = useState("");
  const [mine, setMine] = useState<Card | null>(null);
  const [copied, setCopied] = useState(false);
  const sock = useRef<Socket | null>(null);
  const lastHover = useRef(0);
  const hoverTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [drag, setDrag] = useState<{ card: Card; dx: number; dy: number; over: boolean } | null>(null);
  const press = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const dropped = useRef(false);
  const round = useRef(0);
  const left = useRef(false);

  useEffect(() => {
    setCode(location.pathname.split("/").pop()!.toUpperCase());
    const n = localStorage.getItem("poker-name");
    setName(n?.trim() ? n : "");
  }, []);

  useEffect(() => {
    if (!name || !code) return;
    const s = connect("/room/:code", { params: { code } });
    sock.current = s;
    s.on("open", () => s.send({ type: "join", name }));
    s.on("message", (m) => {
      if (m.type === "state") {
        const st = m as unknown as State;
        setState(st);
        if (st.revealed || st.round !== round.current) setCues({});
        round.current = st.round;
        if (st.phase === "voting" && !st.players.find((p) => p.id === st.you)?.voted) setMine(null);
      } else if (m.type === "hover") setCues((c) => {
        const prev = c[m.playerId]?.slot ?? -1;
        let slot = prev;
        if (m.on) while (slot === prev) slot = Math.floor(Math.random() * 5); // always a different slot than the last move, even across an off/on batch
        return { ...c, [m.playerId]: { on: m.on, slot: m.on ? slot : Math.max(prev, 0), seq: m.seq } };
      });
      else if (m.type === "note") {
        const t = { id: Math.random(), text: `${m.name} ${NOTES[m.kind]}` };
        setToasts((x) => [...x.slice(-3), t]);
        setTimeout(() => setToasts((x) => x.filter((y) => y.id !== t.id)), 3000);
      } else if (m.type === "error") {
        if (left.current) return;
        if (m.code === "rejoin") s.send({ type: "join", name });
        else setError(ERRORS[m.code]);
      }
    });
    return () => s.close();
  }, [name, code]);

  // Trailing-edge send: a card-to-card move cancels the pending "off", so others get one card->card change (new seq),
  // and a hover inside the ~100ms window is delayed, not dropped. Server also enforces ~10/s.
  const hover = (card: Card | null) => {
    clearTimeout(hoverTimer.current);
    const wait = card ? Math.max(0, 100 - (Date.now() - lastHover.current)) : 60;
    hoverTimer.current = setTimeout(() => { lastHover.current = Date.now(); sock.current?.send({ type: "hover", card }); }, wait);
  };
  const pick = (card: Card) => { setMine(card); sock.current?.send({ type: "vote", card }); };
  const overSeat = (x: number, y: number) => {
    const r = document.querySelector(".seat.own")?.getBoundingClientRect();
    return !!r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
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
    setDrag({ card, dx, dy, over: overSeat(e.clientX, e.clientY) });
  };
  const onUp = (e: React.PointerEvent<HTMLButtonElement>, card: Card) => {
    const p = press.current;
    press.current = null;
    if (!p?.moved) return; // plain click: onClick handles it
    dropped.current = true; // swallow the click that follows a drag
    setTimeout(() => (dropped.current = false));
    if (e.type === "pointerup" && overSeat(e.clientX, e.clientY)) pick(card);
    setDrag(null); // anywhere else: the CSS transition springs it back to its hand spot
  };
  // Server removes us at once on "leave"; the short delay lets the message flush before navigating home. Name stays in localStorage.
  const leave = () => {
    left.current = true;
    sock.current?.send({ type: "leave" });
    setState(null);
    setTimeout(() => location.assign("/"), 250);
  };
  const copy = () => navigator.clipboard?.writeText(location.href).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); });

  if (name === null) return null;
  if (!name) {
    return (
      <main>
        <h1>Room <span>{code}</span></h1>
        <form className="panel row" onSubmit={(e) => { e.preventDefault(); const n = draft.trim().slice(0, 24); if (n) { localStorage.setItem("poker-name", n); setName(n); } }}>
          <label>Your name <input value={draft} maxLength={24} required autoFocus onChange={(e) => setDraft(e.target.value)} /></label>
          <button>Take a seat</button>
        </form>
      </main>
    );
  }

  const isDealer = state?.dealer === state?.you;
  const voted = state?.players.filter((p) => p.voted).length ?? 0;
  const total = state?.players.length ?? 0;
  const me = state?.players.find((p) => p.id === state.you);
  const tip = !state ? "Connecting…"
    : state.phase === "waiting" ? (isDealer ? "Deal when you're ready" : "Waiting for the dealer to deal")
    : state.revealed ? (isDealer ? "Deal the next round" : "Waiting for the dealer to deal the next round")
    : (me?.voted ? "Card played. You can change it until the reveal" : "Pick a card (drag it to your seat or click it)") + (isDealer ? `. Reveal when everyone's in (${voted}/${total} played)` : "");

  return (
    <main>
      <h1>Scrum <span>Poker</span></h1>
      <div className="panel row">
        <span>Room <span className="code">{code}</span></span>
        <button className="alt" onClick={copy}>{copied ? "Copied!" : "Copy link"}</button>
        {state && <span>Round {state.round}</span>}
        <button className="alt" onClick={leave}>Leave</button>
      </div>
      {error && <p role="alert" className="panel">{error}</p>}
      {state && <p className={`role ${isDealer ? "is-dealer" : ""}`} role="status">{isDealer ? "★ You are the Dealer" : "♠ You are a Player"}</p>}
      <p className="status tip" role="status" aria-live="polite">{tip}</p>

      <ul className="table" aria-label="Players" style={{ listStyle: "none", margin: 0 }}>
        {state?.players.map((p) => {
          const peek = !state.revealed && p.id !== state.you && cues[p.id]?.on ? cues[p.id] : null;
          const state_ = state.revealed ? (p.vote ? `voted ${p.vote}` : "did not vote") : p.voted ? "has voted" : peek ? "is looking at the cards" : "thinking";
          return (
            <li key={p.id} className={`seat${p.id === state.you ? " own" : ""}${p.id === state.you && drag?.over ? " drop" : drag && p.id === state.you ? " target" : ""}`} aria-label={`${p.name}${p.id === state.dealer ? ", dealer" : ", player"}${p.id === state.you ? ", you" : ""}: ${state_}`}>
              {peek && <div key={peek.seq} className="card back peek" style={{ "--s": peek.slot } as React.CSSProperties} aria-hidden />}
              {state.revealed && p.vote ? <div key="f" className="card flip" aria-hidden>{label(p.vote)}</div>
                : p.voted ? <div key={p.voteSeq} className="card back" aria-hidden>♠</div>
                : <div className="slot" aria-hidden>…</div>}
              {p.id === state.dealer && <div className="dealer-tag" aria-hidden>★ Dealer</div>}
              <div className="name" aria-hidden>{p.name}</div>
              {p.id === state.you && <div className="you-tag" aria-hidden>▲ You</div>}
            </li>
          );
        })}
      </ul>

      {state?.revealed && state.stats && (
        <div className="score" aria-live="polite">
          {state.stats.average !== null && <><span>Average</span><b>{state.stats.average}</b></>}
          {state.stats.consensus && <span className="banner">Consensus!</span>}
        </div>
      )}

      {state?.phase === "voting" ? (
        <div key={state.round} className="hand" role="group" aria-label="Your cards">
          {DECK.map((c, i) => (
            <div key={c} className={`hand-deal${drag?.card === c ? " up" : ""}`} style={{ "--i": i } as React.CSSProperties}><div className="hand-idle" style={{ "--i": i } as React.CSSProperties}>
            <button aria-pressed={mine === c} aria-label={c === "coffee" ? "Coffee break" : `Card ${c}`} style={drag?.card === c ? { transform: `translate(${drag.dx}px, ${drag.dy}px) scale(1.14) rotate(-4deg)` } : undefined}
              onPointerEnter={() => hover(c)} onFocus={() => hover(c)} onPointerLeave={() => hover(null)} onBlur={() => hover(null)}
              className={`card${drag?.card === c ? " dragging" : ""}`}
              onPointerDown={onDown} onPointerMove={(e) => onMove(e, c)} onPointerUp={(e) => onUp(e, c)} onPointerCancel={(e) => onUp(e, c)}
              onClick={() => !dropped.current && pick(c)}>{label(c)}</button>
            </div></div>
          ))}
        </div>
      ) : state && (
        // Stacked deck; hover or focus fans it out to preview the faces (not selectable).
        <div key={`${state.round}-${state.phase}`} className="deck" tabIndex={0} role="group" aria-label={`Deck of ${DECK.length} cards: ${DECK.map(label).join(", ")}. Not dealt yet.`}>
          {DECK.map((c, i) => <div key={c} className="dc" style={{ "--i": i } as React.CSSProperties} aria-hidden><div className="dc-face" style={{ "--i": i } as React.CSSProperties}><span>{label(c)}</span></div></div>)}
        </div>
      )}

      {isDealer && state && (
        <div className="row" style={{ justifyContent: "center" }}>
          {state.phase === "voting" ? <button disabled={voted === 0} onClick={() => sock.current?.send({ type: "reveal" })}>Reveal</button>
            : <button className="deal" onClick={() => sock.current?.send({ type: "deal" })}>{state.phase === "waiting" ? "Deal" : "Deal next round"}</button>}
        </div>
      )}
      <div className="toasts" aria-hidden>{toasts.map((t) => <div key={t.id} className="toast">{t.text}</div>)}</div>
      <div className="sr-only" style={{ position: "absolute", left: -9999 }} role="status">{toasts.at(-1)?.text}</div>
    </main>
  );
}
