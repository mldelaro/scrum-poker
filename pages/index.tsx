import { useEffect, useState } from "react";
import { DisplayName, loadName } from "../src/DisplayName";
import { Link } from "@void/react";
import { mark, useGo, useOnline } from "../src/nav";
import { Overlay } from "../src/Overlay";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(5)), (n) => ALPHABET[n % ALPHABET.length]).join("");

const CLOSED: Record<string, string> = {
  pitboss: "This room was closed by the Pit Boss.",
  idle: "This room closed after 2 days of inactivity.",
  ttl: "This room closed after reaching its 7-day limit.",
  empty: "Everyone left this room.",
  tables: "All tables are full, try again later.",
};

export default function Home() {
  const nav = useGo();
  const online = useOnline();
  const [name, setName] = useState("");
  const [codes, setCodes] = useState({ play: "", watch: "" });
  const [anon, setAnon] = useState(false);
  const [closed, setClosed] = useState("");
  const [err, setErr] = useState<{ name?: string; play?: string; watch?: string }>({});
  useEffect(() => {
    setName(loadName());
    setClosed(new URLSearchParams(location.search).get("closed") ?? "");
  }, []);

  const hasName = name.trim().length > 0;
  const go = (role: "deal" | "play" | "watch") => {
    const e: typeof err = {};
    if (!online) return;
    if (role !== "watch" && !hasName) e.name = "Enter a display name first.";
    if (role !== "deal" && codes[role].length !== 5) e[role] = "Enter the 5-character room code.";
    setErr(e);
    if (e.name || e.play || e.watch) return;
    if (role === "deal") nav(`/r/${newCode()}`);
    else if (role === "play") nav(`/r/${codes.play}`);
    else nav(`/r/${codes.watch}?role=spectator${anon || !hasName ? "&anon=1" : ""}`);
  };

  return (
    <main>
      <Overlay show={!online} />
      <p>Blind story-point estimates. Nobody sees a card until the dealer reveals. No sign-in, nothing stored.</p>
      {closed in CLOSED && <p role="alert" className="panel">{CLOSED[closed]}</p>}
      <div className="float"><div className="panel" role="group" aria-label="Choose a name and a role">
        <DisplayName value={name} onChange={(v) => { setName(v); setErr((x) => ({ ...x, name: undefined })); }} error={err.name} />
        <div className="roles">
          <form className="role-card" aria-labelledby="r-deal" onSubmit={(e) => { e.preventDefault(); go("deal"); }}>
            <h2 id="r-deal">★ Deal</h2>
            <p>Start a new room. You run the rounds: deal, reveal, clear.</p>
            <button type="submit" disabled={!online}>Deal a new room</button>
          </form>
          <form className="role-card" aria-labelledby="r-play" onSubmit={(e) => { e.preventDefault(); go("play"); }}>
            <h2 id="r-play">♠ Play</h2>
            <p>Join a room with its code and pick cards.</p>
            <div className="field">
              <label htmlFor="code-play">Room code</label>
              <input id="code-play" value={codes.play} maxLength={5} size={7} className="codein" autoComplete="off" aria-invalid={!!err.play} aria-describedby="code-play-m"
                onChange={(e) => { setCodes((c) => ({ ...c, play: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "") })); setErr((x) => ({ ...x, play: undefined })); }} />
              <small id="code-play-m" role={err.play ? "alert" : undefined} className={err.play ? "err" : ""}>{err.play || "5 characters, from the dealer."}</small>
            </div>
            <button type="submit" className="alt" disabled={!online}>Join as player</button>
          </form>
          <form className="role-card" aria-labelledby="r-watch" onSubmit={(e) => { e.preventDefault(); go("watch"); }}>
            <h2 id="r-watch">👁 Watch</h2>
            <p>See the table and react. No cards.</p>
            <div className="field">
              <label htmlFor="code-watch">Room code</label>
              <input id="code-watch" value={codes.watch} maxLength={5} size={7} className="codein" autoComplete="off" aria-invalid={!!err.watch} aria-describedby="code-watch-m"
                onChange={(e) => { setCodes((c) => ({ ...c, watch: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "") })); setErr((x) => ({ ...x, watch: undefined })); }} />
              <small id="code-watch-m" role={err.watch ? "alert" : undefined} className={err.watch ? "err" : ""}>{err.watch || "5 characters, from the dealer."}</small>
            </div>
            <label className="check"><input type="checkbox" checked={anon} onChange={(e) => setAnon(e.target.checked)} /> Watch anonymously</label>
            <button type="submit" className="alt" disabled={!online}>Join as spectator</button>
          </form>
          <div className="role-card wide" role="group" aria-labelledby="r-how">
            <h2 id="r-how">? How to play</h2>
            <p>A practice round with bot players. Learn the dealer and player basics. No room needed.</p>
            <Link href="/tutorial" className="btn alt" onNavigate={() => mark("/tutorial")}>Start the tutorial</Link>
          </div>
        </div>
      </div></div>
    </main>
  );
}
