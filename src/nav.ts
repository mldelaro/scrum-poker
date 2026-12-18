import { useEffect, useState } from "react";
import { useRouter } from "@void/react";

// Slide direction for the page transition: deeper (home -> pit boss -> room) slides left, shallower slides right. CSS reads html[data-nav].
const depth = (path: string) => (path === "/" ? 0 : path.startsWith("/r/") ? 2 : 1);
export const navAt = { t: -1e9 }; // when the last in-app navigation started: the room waits out the page slide before its entrance
let at = typeof location === "undefined" ? 0 : depth(location.pathname);
export const mark = (to: string) => {
  const d = depth(new URL(to, location.origin).pathname);
  document.documentElement.dataset.nav = d >= at ? "fwd" : "back";
  at = d;
  navAt.t = performance.now();
};
if (typeof window !== "undefined") addEventListener("popstate", () => mark(location.pathname), true); // browser Back/Forward

/** The room page sets this: going home from the header must Leave first. Returns true when it took over the navigation. */
export const hooks: { leaveHome?: () => boolean } = {};

/** In-app navigation (no page reload): slides, and updates the title through the page's head(). */
export function useGo() {
  const router = useRouter();
  return (to: string) => { mark(to); return router.visit(to); };
}

/** Browser online/offline (the service worker keeps the shell available when offline). */
export function useOnline() {
  const [on, setOn] = useState(true); // server render and first paint assume online
  useEffect(() => {
    const f = () => setOn(navigator.onLine);
    f();
    addEventListener("online", f); addEventListener("offline", f);
    return () => { removeEventListener("online", f); removeEventListener("offline", f); };
  }, []);
  return on;
}
