import { useEffect, useState, type ReactNode } from "react";
import { Link } from "@void/react";
import { hooks, mark } from "../src/nav";
import "../src/style.css";

// Shared header (inside .shell, the element the page transition slides) on every page: the title is the way home (inside a room that counts as Leave). Also registers the service worker (production only).
export default function Layout({ children }: { children: ReactNode }) {
  const [fresh, setFresh] = useState(false);
  useEffect(() => {
    if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
    const had = !!navigator.serviceWorker.controller; // a controller before register = this is an update, not the first install
    navigator.serviceWorker.register("/sw.js").catch(() => {});
    const onMsg = (e: MessageEvent) => { if (e.data === "updated" && had) setFresh(true); };
    navigator.serviceWorker.addEventListener("message", onMsg);
    return () => navigator.serviceWorker.removeEventListener("message", onMsg);
  }, []);
  return (
    <div className="shell">
      <header className="top">
        <h1>
          <Link href="/" aria-label="Scrum Poker home" onNavigate={(e) => { if (hooks.leaveHome?.()) e.preventDefault(); else mark("/"); }}>Scrum <span>Poker</span></Link>
        </h1>
      </header>
      {fresh && <p className="panel update" role="status">A new version is available. <button onClick={() => location.reload()}>Reload</button></p>}
      {children}
    </div>
  );
}
