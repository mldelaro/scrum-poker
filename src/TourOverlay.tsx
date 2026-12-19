import { useEffect, useLayoutEffect, useReducer, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { STEPS, type createTour } from "./tutorial";

type Tour = ReturnType<typeof createTour>;
type Box = { x: number; y: number; w: number; h: number };
const PAD = 8, GAP = 14, EDGE = 12;

/** Dimmed page with a hole around the step's target (four veil panels, so the target itself stays clickable), plus the tooltip. */
export function TourOverlay({ tour }: { tour: Tour }) {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => tour.onChange(bump), [tour]);
  const { step, i } = tour, ready = tour.ready, last = i === STEPS.length - 1;
  const [hole, setHole] = useState<Box | null>(null);
  const [vp, setVp] = useState({ w: 0, h: 0 });
  const [pos, setPos] = useState({ x: EDGE, y: EDGE });
  const tip = useRef<HTMLDivElement>(null);

  // Track the target every frame (the table animates, the page scrolls and resizes); state changes only when the box moved.
  useEffect(() => {
    let raf = 0, scrolled = "";
    const tick = () => {
      const el = step.target ? document.querySelector(step.target) : null;
      if (el && scrolled !== step.id) { scrolled = step.id; el.scrollIntoView({ block: "center", behavior: "auto" }); }
      const r = el?.getBoundingClientRect();
      const b = r && r.width ? { x: Math.max(0, r.left - PAD), y: Math.max(0, r.top - PAD), w: Math.min(innerWidth, r.right + PAD) - Math.max(0, r.left - PAD), h: Math.min(innerHeight, r.bottom + PAD) - Math.max(0, r.top - PAD) } : null;
      setHole((o) => (o === b || (o && b && o.x === b.x && o.y === b.y && o.w === b.w && o.h === b.h) ? o : b));
      setVp((o) => (o.w === innerWidth && o.h === innerHeight ? o : { w: innerWidth, h: innerHeight }));
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [step]);

  // Tooltip: below the hole when it fits, else above, else pinned to the bottom edge; always inside the viewport.
  useLayoutEffect(() => {
    const el = tip.current;
    if (!el || !vp.w) return;
    const w = el.offsetWidth, h = el.offsetHeight;
    let x = (hole ? hole.x + hole.w / 2 : vp.w / 2) - w / 2, y = (vp.h - h) / 2;
    if (hole) y = vp.h - (hole.y + hole.h) >= h + GAP + EDGE ? hole.y + hole.h + GAP : hole.y >= h + GAP + EDGE ? hole.y - h - GAP : vp.h - h - EDGE;
    x = Math.min(Math.max(EDGE, x), Math.max(EDGE, vp.w - w - EDGE));
    y = Math.min(Math.max(EDGE, y), Math.max(EDGE, vp.h - h - EDGE));
    setPos((o) => (o.x === x && o.y === y ? o : { x, y }));
  });

  useEffect(() => { tip.current?.focus({ preventScroll: true }); }, [step]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || (e.target as Element | null)?.closest?.("input,textarea,select")) return;
      if (e.key === "ArrowRight") tour.next();
      else if (e.key === "ArrowLeft") tour.back();
      else if (e.key === "Escape") tour.skip();
      else return;
      e.preventDefault();
    };
    document.addEventListener("keydown", key, true);
    return () => document.removeEventListener("keydown", key, true);
  }, [tour]);

  const veil = (s: React.CSSProperties, k: string) => <div key={k} className="tour-veil" style={s} />;
  return createPortal(
    <div className="tour">
      {hole ? [
        veil({ left: 0, top: 0, right: 0, height: hole.y }, "t"),
        veil({ left: 0, top: hole.y + hole.h, right: 0, bottom: 0 }, "b"),
        veil({ left: 0, top: hole.y, width: hole.x, height: hole.h }, "l"),
        veil({ left: hole.x + hole.w, top: hole.y, right: 0, height: hole.h }, "r"),
        <div key="ring" className="tour-ring" style={{ left: hole.x, top: hole.y, width: hole.w, height: hole.h }} />,
      ] : <div className={`tour-veil${step.target ? " thru" : ""}`} style={{ inset: 0 }} /> /* no target (or not on screen yet): whole page dimmed; a missing target never blocks clicks */}
      <div ref={tip} className="tour-tip" role="dialog" aria-label="Tutorial" tabIndex={-1} style={{ left: pos.x, top: pos.y }}>
        <div className="tour-count">Step {i + 1}/{STEPS.length}</div>
        <div aria-live="polite" aria-atomic="true">
          <h2>{step.title}</h2>
          <p>{step.text}</p>
          {!ready && step.todo && <p className="tour-todo">▶ {step.todo}</p>}
        </div>
        <div className="tour-btns">
          <button className="alt" onClick={tour.back} disabled={i === 0}>Back</button>
          <button onClick={tour.next} disabled={!ready}>{last ? "Back to home" : "Next"}</button>
          <button className="alt tour-skip" onClick={tour.skip}>Skip tutorial</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
