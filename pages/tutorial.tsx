import { useEffect, useState } from "react";
import RoomView from "../src/RoomView";
import { TourOverlay } from "../src/TourOverlay";
import { loadName } from "../src/DisplayName";
import { useGo } from "../src/nav";
import { createTour } from "../src/tutorial";

// A guided practice round: the room page's own UI on a fake room (src/tutorial.ts) with three bots. No socket, nothing stored.
export default function Tutorial() {
  const nav = useGo();
  const [tour, setTour] = useState<ReturnType<typeof createTour> | null>(null);
  useEffect(() => {
    const t = createTour(() => nav("/"), loadName() || "You");
    setTour(t);
    t.start();
    return () => t.stop();
  }, []);
  return tour && <><RoomView fake={() => tour.t.connect()} /><TourOverlay tour={tour} /></>;
}
