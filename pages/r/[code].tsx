import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { connect } from "void/ws";
import { DECK, groupRows, HIDDEN, inferno, REACTIONS, type Card } from "../../src/room";
import { click, isMuted, setMuted, unlock } from "../../src/audio";
import { DisplayName, loadName } from "../../src/DisplayName";
import "../../src/style.css";

type Player = { id: string; name: string; voted: boolean; coffee: boolean; voteSeq: number; vote: Card | null };
type State = { you: string; dealer: string | null; phase: "waiting" | "voting" | "revealed"; revealed: boolean; round: number; spectators: { id: string; name: string | null }[]; players: Player[]; stats: { average: number | null; consensus: Card | null } | null };
type Socket = ReturnType<typeof connect<"/room/:code">>;

const label = (c: Card) => (c === "coffee" ? "☕" : c);
const NOTES = { join: "joined", leave: "left", dealer: "is now the dealer" };
const ERRORS = { full: "Room is full.", name: "Enter a name (1-24 characters).", rejoin: "", noroom: "No live room with that code.", slow: "One rename every 2 seconds. Try again." };
const BASE = DECK.filter((c) => !HIDDEN.includes(c)); // the hand; 34/55/110 fan out from "?"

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
  const [spec, setSpec] = useState(false); // spectator: watches only
  const [reacts, setReacts] = useState<Record<string, { emoji: string; seq: number }>>({});
  const [blaze, setBlaze] = useState({ k: 0, on: false });
  const [muted, setMute] = useState(false);
  const seqs = useRef(new Map<string, number>());
  const sock = useRef<Socket | null>(null);
  const lastHover = useRef(0);
  const hoverTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [drag, setDrag] = useState<{ card: Card; dx: number; dy: number; over: boolean } | null>(null);
  const press = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const dropped = useRef(false);
  const round = useRef(0);
  const left = useRef(false);
  const [anon, setAnon] = useState(false); // spectator shown as Anonymous
  const [mineName, setMineName] = useState(""); // the Display Name field in the room (the server's copy is in state)
  const cur = useRef({ name: "", anon: false }); // what a (re)join announces
  const rects = useRef(new Map<string, { x: number; y: number }>());

  // FLIP: every [data-pid] card remembers its page position; a row card that landed elsewhere starts at the old spot and transitions to the new one.
  // shortcut: a move interrupted mid-flight restarts from its in-flight position; fine for a few cards.
  useLayoutEffect(() => {
    const next = new Map<string, { x: number; y: number }>();
    document.querySelectorAll<HTMLElement>("[data-pid]").forEach((el) => {
      const r = el.getBoundingClientRect(), id = el.dataset.pid!;
      const pos = { x: r.left + scrollX, y: r.top + scrollY }, old = rects.current.get(id);
      next.set(id, pos);
      if (el.dataset.flip && old && (old.x !== pos.x || old.y !== pos.y)) {
        el.style.transition = "none";
        el.style.transform = `translate(${old.x - pos.x}px, ${old.y - pos.y}px)`;
        el.getBoundingClientRect();
        el.style.transition = "";
        el.style.transform = "";
      }
    });
    rects.current = next;
  });

  useEffect(() => {
    setCode(location.pathname.split("/").pop()!.toUpperCase());
    setSpec(new URLSearchParams(location.search).get("role") === "spectator");
    setMute(isMuted());
    addEventListener("pointerdown", unlock);
    addEventListener("keydown", unlock);
    const n = loadName();
    const a = new URLSearchParams(location.search).get("anon") === "1" || !n;
    setName(n);
    setMineName(n);
    setAnon(a);
    cur.current = { name: n, anon: a };
  }, []);

  // Two or more 110s on the table: whole play area on fire for ~2.5s, once per false -> true transition.
  const fire = !!state?.revealed && inferno(state.players.map((p) => p.vote));
  useEffect(() => {
    if (!fire) return;
    setBlaze((b) => ({ k: b.k + 1, on: true }));
    setTimeout(() => setBlaze((b) => ({ ...b, on: false })), 2500);
  }, [fire]);

  useEffect(() => {
    if (!(spec || name) || !code) return;
    const s = connect("/room/:code", { params: { code } });
    sock.current = s;
    const enter = () => { const c = cur.current; s.send(spec ? { type: "watch", ...(c.anon || !c.name ? {} : { name: c.name }) } : { type: "join", name: c.name }); };
    s.on("open", enter);
    s.on("message", (m) => {
      if (m.type === "state") {
        const st = m as unknown as State;
        // Others' picks: a quiet cue whenever a voteSeq goes up (not on the first state; a clear leaves voted false).
        for (const p of st.players) {
          const prev = seqs.current.get(p.id);
          if (prev !== undefined && p.voteSeq > prev && p.voted && p.id !== st.you) click(0.33);
          seqs.current.set(p.id, p.voteSeq);
        }
        setState(st);
        if (st.revealed || st.round !== round.current) setCues({});
        round.current = st.round;
        if (st.phase === "voting" && !st.players.find((p) => p.id === st.you)?.voted) setMine(null);
      } else if (m.type === "hover") setCues((c) => {
        const prev = c[m.playerId]?.slot ?? -1;
        let slot = prev;
        if (m.on) while (slot === prev) slot = Math.floor(Math.random() * 5); // always a different slot than the last move, even across an off/on batch
        if (m.on) setTimeout(() => setCues((x) => (x[m.playerId]?.seq === m.seq ? { ...x, [m.playerId]: { ...x[m.playerId], on: false } } : x)), 20000); // marker expires 20s after that player's last hover event
        return { ...c, [m.playerId]: { on: m.on, slot: m.on ? slot : Math.max(prev, 0), seq: m.seq } };
      });
      else if (m.type === "react") {
        setReacts((r) => ({ ...r, [m.playerId]: { emoji: m.emoji, seq: m.seq } }));
        setTimeout(() => setReacts((r) => (r[m.playerId]?.seq === m.seq ? Object.fromEntries(Object.entries(r).filter(([k]) => k !== m.playerId)) : r)), 3000);
      } else if (m.type === "note") {
        const t = { id: Math.random(), text: `${m.name} ${NOTES[m.kind]}` };
        setToasts((x) => [...x.slice(-3), t]);
        setTimeout(() => setToasts((x) => x.filter((y) => y.id !== t.id)), 3000);
      } else if (m.type === "closed") {
        left.current = true; // no rejoin: the room is gone
        s.close();
        location.assign("/?closed=pitboss");
      } else if (m.type === "error") {
        if (left.current) return;
        if (m.code === "rejoin") enter();
        else { setError(ERRORS[m.code]); setTimeout(() => setError(""), 4000); }
      }
    });
    return () => s.close();
  }, [name, code, spec]);

  // Trailing-edge send: a card-to-card move cancels the pending "off", so others get one card->card change (new seq),
  // and a hover inside the ~100ms window is delayed, not dropped. Server also enforces ~10/s.
  const hover = (card: Card | null) => {
    clearTimeout(hoverTimer.current);
    const wait = card ? Math.max(0, 100 - (Date.now() - lastHover.current)) : 60;
    hoverTimer.current = setTimeout(() => { lastHover.current = Date.now(); sock.current?.send({ type: "hover", card }); }, wait);
  };
  const pick = (card: Card) => { click(); setMine(card); sock.current?.send({ type: "vote", card }); };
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
    if (to) pick(to);
    setDrag(null); // anywhere else: the CSS transition springs it back to its hand spot
  };
  // Server removes us at once on "leave"; the short delay lets the message flush before navigating home. Name stays in localStorage.
  const leave = () => {
    left.current = true;
    sock.current?.send({ type: "leave" });
    setState(null);
    setTimeout(() => location.assign("/"), 250);
  };
  // Display Name edits from the room panel. Players need a name; spectators send "" to go anonymous.
  const rename = (v: string, a = anon) => {
    cur.current = { name: v || cur.current.name, anon: a };
    if (!spec && !v) return setError(ERRORS.name);
    if (spec && !a && !v) return setError("Enter a name, or tick Anonymous.");
    sock.current?.send({ type: "rename", name: spec && a ? "" : v });
  };
  const copy = () => navigator.clipboard?.writeText(location.href.split("?")[0]).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); });

  if (name === null) return null;
  if (!name && !spec) {
    return (
      <main>
        <h1>Room <span>{code}</span></h1>
        <form className="panel row" onSubmit={(e) => { e.preventDefault(); const n = draft.trim().slice(0, 24); if (n) { localStorage.setItem("poker-name", n); cur.current = { name: n, anon: false }; setMineName(n); setName(n); } }}>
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
  const picked = state?.revealed ? me?.vote ?? null : mine; // after reveal the server's value is the truth
  const grouped = state?.revealed ? groupRows(state.players.map((p) => ({ id: p.id, vote: p.vote }))) : null;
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
    <button key={c} aria-pressed={picked === c} aria-label={c === "coffee" ? "Coffee break" : `Card ${c}`} style={drag?.card === c ? { transform: `translate(${drag.dx}px, ${drag.dy}px) scale(1.14) rotate(-4deg)` } : undefined}
      onPointerEnter={() => hover(c)} onFocus={() => hover(c)} onPointerLeave={() => hover(null)} onBlur={() => hover(null)}
      className={`card${drag?.card === c ? " dragging" : ""}`}
      onPointerDown={onDown} onPointerMove={(e) => onMove(e, c)} onPointerUp={(e) => onUp(e, c)} onPointerCancel={(e) => onUp(e, c)}
      onClick={() => !dropped.current && pick(c)}>{label(c)}</button>
  );

  return (
    <main>
      <h1>Scrum <span>Poker</span></h1>
      <div className="panel row">
        <span>Room <span className="code">{code}</span></span>
        <button className="alt" onClick={copy}>{copied ? "Copied!" : "Copy link"}</button>
        {state && <span>Round {state.round}</span>}
        {state && <span>{state.spectators.length} watching</span>}
        <button className="alt" aria-pressed={muted} onClick={() => { setMuted(!muted); setMute(!muted); }}>{muted ? "🔇 Sound off" : "🔊 Sound on"}</button>
        <button className="alt" onClick={leave}>Leave</button>
      </div>
      <div className="panel row">
        <DisplayName value={mineName} onChange={setMineName} onCommit={(v) => { if (v && v !== (me?.name ?? state?.spectators.find((x) => x.id === state.you)?.name)) rename(v); }} optional={spec} />
        {spec && <label className="check"><input type="checkbox" checked={anon} onChange={(e) => { setAnon(e.target.checked); rename(mineName.trim(), e.target.checked); }} /> Watch anonymously</label>}
      </div>
      {error && <p role="alert" className="panel">{error}</p>}
      {state && <p className={`role ${isDealer ? "is-dealer" : ""}`} role="status">{spec ? "👁 You are a Spectator" : isDealer ? "★ You are the Dealer" : "♠ You are a Player"}</p>}
      {blaze.on && <div key={blaze.k} className="blaze" aria-hidden />}

      {grouped && state ? (
        <ul className="rows" aria-label="Revealed cards by value" style={{ listStyle: "none", margin: 0 }}>
          {grouped.rows.map((r) => (
            <li key={r.card} data-row={r.card} className={`vrow${r.majority ? " major" : ""}${r.tied ? " tied" : ""}${r.outlier ? " outlier" : ""}${drag ? " target" : ""}`}
              aria-label={`${r.card}: ${r.ids.length} ${r.ids.length === 1 ? "player" : "players"}${r.tied ? ", tied" : r.majority ? ", majority" : ""}${r.outlier ? ", outlier" : ""}`}>
              <div className="rhead" aria-hidden>
                <b>{label(r.card)}</b><span>×{r.ids.length}</span>
                {r.majority && !grouped.consensus && (r.tied ? <em className="tag tie">⚖ Tied</em> : <em className="tag">★ Majority</em>)}
                {r.outlier && <em className="tag out">⚠ Outlier</em>}
              </div>
              <div className="rcards">
                {r.ids.map((id) => {
                  const p = state.players.find((x) => x.id === id)!;
                  return (
                    <div key={id} data-pid={id} data-flip="1" className={`rcard${id === state.you ? " own" : ""}${r.card === "110" ? " fire" : ""}`}>
                      <div className={wig(id)}>{r.card === "110" && <div className="embers" aria-hidden><i /><i /><i /><i /><i /></div>}<div className="card" aria-hidden>{label(r.card)}</div></div>
                      {bubble(id)}
                      <div className="name">{p.name}{id === state.you ? " (you)" : ""}{id === state.dealer ? " ★" : ""}</div>
                    </div>
                  );
                })}
              </div>
            </li>
          ))}
          {state.players.some((p) => !p.vote) && <li className="vrow none"><div className="rhead"><b>No card</b></div><div className="name">{state.players.filter((p) => !p.vote).map((p) => <span key={p.id} className="nm">{p.name}{bubble(p.id)}</span>)}</div></li>}
        </ul>
      ) : (
      <ul className="table" aria-label="Players" style={{ listStyle: "none", margin: 0 }}>
        {state?.players.map((p) => {
          const peek = p.id !== state.you && cues[p.id]?.on ? cues[p.id] : null;
          const state_ = p.coffee ? "is on a coffee break" : p.voted ? "has voted" : peek ? "is looking at the cards" : "thinking";
          return (
            <li key={p.id} className={`seat${p.id === state.you ? " own" : ""}${p.id === state.you && drag?.over ? " drop" : drag && p.id === state.you ? " target" : ""}`} aria-label={`${p.name}${p.id === state.dealer ? ", dealer" : ", player"}${p.id === state.you ? ", you" : ""}: ${state_}`}>
              {peek && <div key={peek.seq} className="card back peek" style={{ "--s": peek.slot } as React.CSSProperties} aria-hidden />}
              {/* coffee is the one pick shown face-up before the reveal */}
              {p.coffee ? <div className={wig(p.id)}><div key={p.voteSeq} className="card" aria-hidden>☕</div></div>
                : p.voted ? <div className={wig(p.id)}><div key={p.voteSeq} data-pid={p.id} className="card back" aria-hidden>♠</div></div>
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
          {onBreak.length > 0 && <p>☕ {onBreak.length} on a coffee break{onBreak.map((p) => <span key={p.id} className="nm"> {p.name}{bubble(p.id)}</span>)}</p>}
        </div>
      )}

      {spec ? null : state && state.phase !== "waiting" ? (
        <div key={state.round} className="hand" role="group" aria-label="Your cards">
          {BASE.map((c, i) => (
            <div key={c} className={`hand-deal${c === "?" ? " q" : ""}${drag?.card === c || (c === "?" && drag && HIDDEN.includes(drag.card)) ? " up" : ""}`} style={{ "--i": i } as React.CSSProperties}>
              <div className="hand-idle" style={{ "--i": i } as React.CSSProperties}>{cardBtn(c)}</div>
              {c === "?" && (
                // Hidden cards: hover or focus on "?" opens the fan; focus inside keeps it open. Never animated on hover (transition only).
                <div className={`fan${drag && HIDDEN.includes(drag.card) ? " open" : ""}`}>{HIDDEN.map((h) => <div key={h}>{cardBtn(h)}</div>)}</div>
              )}
            </div>
          ))}
        </div>
      ) : state && (
        // Stacked deck; hover or focus fans it out to preview the faces (not selectable).
        <div key={`${state.round}-${state.phase}`} className="deck" tabIndex={0} role="group" aria-label={`Deck of ${DECK.length} cards: ${DECK.map(label).join(", ")}. Not dealt yet.`}>
          {DECK.map((c, i) => <div key={c} className="dc" style={{ "--i": i } as React.CSSProperties} aria-hidden><div className="dc-face" style={{ "--i": i } as React.CSSProperties}><span>{label(c)}</span></div></div>)}
        </div>
      )}

      <p className="status tip" role="status" aria-live="polite">{tip}</p>

      {state && (
        <div className="row reacts" role="group" aria-label="Send a reaction" style={{ justifyContent: "center" }}>
          {REACTIONS.map((e) => <button key={e} className="alt react" aria-label={`React ${e}`} onClick={() => sock.current?.send({ type: "react", emoji: e })}>{e}</button>)}
        </div>
      )}

      {isDealer && state && (
        <div className="row" style={{ justifyContent: "center" }}>
          {state.phase === "voting" ? <button disabled={voted === 0} onClick={() => sock.current?.send({ type: "reveal" })}>Reveal</button>
            : <button className="deal" onClick={() => sock.current?.send({ type: "deal" })}>{state.phase === "waiting" ? "Deal" : "Deal next round"}</button>}
          {state.phase !== "waiting" && <button className="danger" onClick={() => sock.current?.send({ type: "clear" })}>Clear all picks</button>}
        </div>
      )}
      {state && state.spectators.length > 0 && (
        <section className="panel" aria-labelledby="watching">
          <h2 id="watching">Watching ({state.spectators.length})</h2>
          <ul className="gallery">
            {state.spectators.map((x) => <li key={x.id} className={x.name ? "" : "anon"}><span className="nm">{x.name ?? "Anonymous"}{x.id === state.you ? " (you)" : ""}{bubble(x.id)}</span></li>)}
          </ul>
        </section>
      )}
      <div className="toasts" aria-hidden>{toasts.map((t) => <div key={t.id} className="toast">{t.text}</div>)}</div>
      <div className="sr-only" style={{ position: "absolute", left: -9999 }} role="status">{toasts.at(-1)?.text}</div>
    </main>
  );
}
