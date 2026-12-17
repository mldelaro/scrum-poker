import { useEffect, useState } from "react";
import "../src/style.css";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(5)), (n) => ALPHABET[n % ALPHABET.length]).join("");

export default function Home() {
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [watch, setWatch] = useState("");
  useEffect(() => setName(localStorage.getItem("poker-name") ?? ""), []);

  const go = (c: string) => {
    localStorage.setItem("poker-name", name.trim().slice(0, 24));
    window.location.href = `/r/${c}`;
  };
  const ok = name.trim().length > 0;

  return (
    <main>
      <h1>Scrum <span>Poker</span></h1>
      <p>Blind story-point estimates. Nobody sees a card until the dealer reveals. No sign-in, nothing stored.</p>
      <form className="panel row" onSubmit={(e) => { e.preventDefault(); if (ok) go(newCode()); }}>
        <label>Your name <input value={name} maxLength={24} required onChange={(e) => setName(e.target.value)} /></label>
        <button disabled={!ok}>Deal a new room</button>
      </form>
      <form className="panel row" onSubmit={(e) => { e.preventDefault(); if (ok && code.length === 5) go(code); }}>
        <label>Room code <input value={code} maxLength={5} size={7} onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))} /></label>
        <button className="alt" disabled={!ok || code.length !== 5}>Join room</button>
      </form>
      <form className="panel row" onSubmit={(e) => { e.preventDefault(); if (watch.length === 5) window.location.href = `/r/${watch}?role=spectator`; }}>
        <label>Watch a room <input value={watch} maxLength={5} size={7} placeholder="CODE" onChange={(e) => setWatch(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))} /></label>
        <button className="alt" disabled={watch.length !== 5}>Watch</button>
      </form>
    </main>
  );
}
