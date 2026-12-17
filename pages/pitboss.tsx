import { useEffect, useRef, useState } from "react";
import { connect } from "void/ws";
import "../src/style.css";

type Room = { code: string; players: number; spectators: number; phase: string; round: number };

// Read-only room list. The password is checked on the server (PIT_BOSS_PASSWORD secret); it is never stored in the page.
export default function PitBoss() {
  const sock = useRef<ReturnType<typeof connect<"/pitboss">> | null>(null);
  const [authed, setAuthed] = useState(false);
  const [pw, setPw] = useState("");
  const [msg, setMsg] = useState("");
  const [rooms, setRooms] = useState<Room[]>([]);
  const opens = useRef(0);

  useEffect(() => {
    const s = connect("/pitboss");
    sock.current = s;
    s.on("open", () => { if (opens.current++) { setAuthed(false); setMsg("Connection dropped. Enter the password again."); } });
    s.on("message", (m) => {
      if (m.type === "auth") {
        setAuthed(m.ok);
        setMsg(m.ok ? "" : m.error === "limit" ? "Too many attempts. Wait a minute." : "Wrong password.");
        if (m.ok) s.send({ type: "list" });
      } else if (m.type === "rooms") setRooms(m.rooms);
    });
    return () => s.close();
  }, []);
  useEffect(() => {
    if (!authed) return;
    const t = setInterval(() => sock.current?.send({ type: "list" }), 3000);
    return () => clearInterval(t);
  }, [authed]);

  return (
    <main>
      <h1>Pit <span>Boss</span></h1>
      {!authed ? (
        <form className="panel row" onSubmit={(e) => { e.preventDefault(); sock.current?.send({ type: "auth", password: pw }); setPw(""); }}>
          <label>Password <input type="password" value={pw} maxLength={100} autoFocus autoComplete="off" onChange={(e) => setPw(e.target.value)} /></label>
          <button>Enter</button>
        </form>
      ) : (
        <table className="panel pit" aria-label="Live rooms">
          <thead><tr><th>Room</th><th>Players</th><th>Watching</th><th>Phase</th><th>Round</th><th></th></tr></thead>
          <tbody>
            {rooms.map((r) => (
              <tr key={r.code}><td className="code">{r.code}</td><td>{r.players}</td><td>{r.spectators}</td><td>{r.phase}</td><td>{r.round}</td>
                <td><a className="btn" href={`/r/${r.code}?role=spectator`}>Watch</a></td></tr>
            ))}
            {!rooms.length && <tr><td colSpan={6}>No live rooms.</td></tr>}
          </tbody>
        </table>
      )}
      {msg && <p role="alert" className="panel">{msg}</p>}
    </main>
  );
}
