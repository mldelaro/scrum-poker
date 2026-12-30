import { useEffect, useState } from "react";
import RoomView from "../src/RoomView";
import { TourOverlay } from "../src/TourOverlay";
import { loadName } from "../src/DisplayName";
import { navAt, useGo } from "../src/nav";
import { createTour, STEPS } from "../src/tutorial";

// A guided practice round: the room page's own UI on a fake room (src/tutorial.ts) with three bots. No socket, nothing stored.
export default function Tutorial() {
  const nav = useGo();
  const [tour, setTour] = useState<ReturnType<typeof createTour> | null>(null);
  const [show, setShow] = useState(false); // the tour's own assets appear only after the page slide and the room entrance (same as a real room) have settled
  const [at, setAt] = useState(0); // current step, as React state (the tour object is mutable, so reading it in render would be cached)
  useEffect(() => {
    const t = createTour(() => nav("/"), loadName() || "You");
    setTour(t);
    t.start();
    const off = t.onChange(() => setAt(t.i));
    const wait = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : Math.max(0, navAt.t + 520 - performance.now()) + 1250;
    const h = setTimeout(() => setShow(true), wait);
    return () => { clearTimeout(h); off(); t.stop(); };
  }, []);
  return tour && <><RoomView fake={() => tour.t.connect()} lockClear={!!STEPS[at].noClear} />{show && <TourOverlay tour={tour} />}</>;
}
