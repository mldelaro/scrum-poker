import { useEffect, useRef, useState } from "react";
import { connect } from "void/ws";
import { Link } from "@void/react";
import { mark } from "../src/nav";

type Room = { code: string; players: number; spectators: number; phase: string; round: number };

// Room list with a confirmed delete. The password is checked on the server (PIT_BOSS_PASSWORD secret); it is never stored in the page.
export default function PitBoss() {
  const sock = useRef<ReturnType<typeof connect<"/pitboss">> | null>(null);
  const [authed, setAuthed] = useState(false);
  const [pw, setPw] = useState("");
  const [msg, setMsg] = useState("");
  const [rooms, setRooms] = useState<Room[]>([]);
  const [ask, setAsk] = useState(""); // room code awaiting delete confirmation

  useEffect(() => {
    const s = connect("/pitboss");
    sock.current = s;
    // Per-socket state (not a ref): a ref survives the StrictMode/HMR remount, so the fresh socket's first open looked like a reconnect.
    let opened = false, tried = false; // tried: this socket has had a login attempt
    s.on("open", () => {
      if (opened && tried) { setAuthed(false); setMsg("Connection dropped. Enter the password again."); }
      opened = true;
    });
    s.on("message", (m) => {
      if (m.type === "auth") {
        tried = true;
        setAuthed(m.ok);
        setMsg(m.ok ? "" : m.error === "limit" ? "Too many attempts. Wait a minute." : "Wrong password.");
        if (m.ok) s.send({ type: "list" });
      } else if (m.type === "rooms") setRooms(m.rooms);
      else if (m.type === "deleted") { setMsg(m.ok ? `Room ${m.code} deleted.` : `Room ${m.code} could not be reached; removed from the list.`); s.send({ type: "list" }); }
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
      <h2 className="pitboss-title">Pit <span>Boss</span></h2>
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
                <td>
                  <Link className="btn" href={`/r/${r.code}?role=spectator&anon=1`} onNavigate={() => mark(`/r/${r.code}`)}>Watch</Link>{" "}
                  {ask === r.code ? (
                    <span role="group" aria-label={`Confirm deleting room ${r.code}`}>
                      Close live room {r.code} for {r.players + r.spectators} people?{" "}
                      <button className="danger" onClick={() => { sock.current?.send({ type: "delete", code: r.code }); setAsk(""); }}>Yes, delete</button>{" "}
                      <button className="alt" onClick={() => setAsk("")}>Cancel</button>
                    </span>
                  ) : <button className="danger" aria-label={`Delete room ${r.code}`} onClick={() => setAsk(r.code)}>Delete</button>}
                </td></tr>
            ))}
            {!rooms.length && <tr><td colSpan={6}>No live rooms.</td></tr>}
          </tbody>
        </table>
      )}
      {msg && <p role="status" className="panel">{msg}</p>}
    </main>
  );
}
