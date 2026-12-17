import { useEffect, useState } from "react";
import { DisplayName, loadName } from "../src/DisplayName";
import "../src/style.css";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(5)), (n) => ALPHABET[n % ALPHABET.length]).join("");

export default function Home() {
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [anon, setAnon] = useState(false);
  const [closed, setClosed] = useState(false);
  const [err, setErr] = useState<{ name?: string; code?: string }>({});
  useEffect(() => {
    setName(loadName());
    setClosed(new URLSearchParams(location.search).get("closed") === "pitboss");
  }, []);

  const hasName = name.trim().length > 0;
  const go = (role: "deal" | "play" | "watch") => {
    const e: typeof err = {};
    if (role !== "watch" && !hasName) e.name = "Enter a display name first.";
    if (role !== "deal" && code.length !== 5) e.code = "Enter the 5-character room code.";
    setErr(e);
    if (e.name || e.code) return;
    if (role === "deal") location.assign(`/r/${newCode()}`);
    else if (role === "play") location.assign(`/r/${code}`);
    else location.assign(`/r/${code}?role=spectator${anon || !hasName ? "&anon=1" : ""}`);
  };

  return (
    <main>
      <h1>Scrum <span>Poker</span></h1>
      <p>Blind story-point estimates. Nobody sees a card until the dealer reveals. No sign-in, nothing stored.</p>
      {closed && <p role="alert" className="panel">This room was closed by the Pit Boss.</p>}
      <form className="panel" onSubmit={(e) => e.preventDefault()} aria-label="Choose a name and a role">
        <DisplayName value={name} onChange={(v) => { setName(v); setErr((x) => ({ ...x, name: undefined })); }} error={err.name} />
        <div className="field">
          <label htmlFor="code">Room code</label>
          <input id="code" value={code} maxLength={5} size={7} className="codein" autoComplete="off" aria-invalid={!!err.code} aria-describedby="code-m"
            onChange={(e) => { setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "")); setErr((x) => ({ ...x, code: undefined })); }} />
          <small id="code-m" role={err.code ? "alert" : undefined} className={err.code ? "err" : ""}>{err.code || "Needed to Play or Watch. Dealing makes a new one."}</small>
        </div>
        <div className="roles">
          <section className="role-card" aria-labelledby="r-deal">
            <h2 id="r-deal">★ Deal</h2>
            <p>Start a new room. You run the rounds: deal, reveal, clear.</p>
            <button type="button" onClick={() => go("deal")}>Deal a new room</button>
          </section>
          <section className="role-card" aria-labelledby="r-play">
            <h2 id="r-play">♠ Play</h2>
            <p>Join a room with its code and pick cards.</p>
            <button type="submit" className="alt" onClick={() => go("play")}>Join as player</button>
          </section>
          <section className="role-card" aria-labelledby="r-watch">
            <h2 id="r-watch">👁 Watch</h2>
            <p>See the table and react. No cards.</p>
            <label className="check"><input type="checkbox" checked={anon} onChange={(e) => setAnon(e.target.checked)} /> Watch anonymously</label>
            <button type="button" className="alt" onClick={() => go("watch")}>Join as spectator</button>
          </section>
        </div>
      </form>
    </main>
  );
}
