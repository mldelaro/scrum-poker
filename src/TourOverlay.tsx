import { useEffect, useReducer, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { STEPS, type createTour } from "./tutorial";

type Tour = ReturnType<typeof createTour>;
type Box = { x: number; y: number; w: number; h: number };
const PAD = 8;

/** Dimmed page with a hole around the step's target (four veil panels, so the target itself stays clickable), plus the tooltip, docked in one fixed spot (CSS). */
export function TourOverlay({ tour }: { tour: Tour }) {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => tour.onChange(bump), [tour]);
  const { step, i } = tour, ready = tour.ready, last = i === STEPS.length - 1;
  const [hole, setHole] = useState<Box | null>(null);
  const tip = useRef<HTMLDivElement>(null);

  // Track the target every frame (the table animates, the page scrolls and resizes); state changes only when the box moved.
  useEffect(() => {
    let raf = 0, scrolled = false;
    const t0 = performance.now();
    const tick = () => {
      const el = step.target ? document.querySelector(step.target) : null;
      const tr = tip.current?.getBoundingClientRect();
      document.body.style.paddingBottom = tr ? `${tr.height + 32}px` : ""; // room to scroll the target above the docked tooltip
      if (el && !scrolled) { scrolled = true; el.scrollIntoView({ block: "center", behavior: "auto" }); }
      const r = el?.getBoundingClientRect();
      // The tooltip never moves: if it would cover the target, scroll the page instead (first 1.5s of the step, while the table settles).
      if (r && tr && performance.now() - t0 < 1500 && r.right > tr.left && r.left < tr.right && r.bottom > tr.top && r.top < tr.bottom && r.bottom > tr.top - 8) scrollBy(0, Math.min(r.bottom - tr.top + PAD + 8, Math.max(0, r.top - PAD - 8)));
      const b = r && r.width ? { x: Math.max(0, r.left - PAD), y: Math.max(0, r.top - PAD), w: Math.min(innerWidth, r.right + PAD) - Math.max(0, r.left - PAD), h: Math.min(innerHeight, r.bottom + PAD) - Math.max(0, r.top - PAD) } : null;
      setHole((o) => (o === b || (o && b && o.x === b.x && o.y === b.y && o.w === b.w && o.h === b.h) ? o : b));
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => { cancelAnimationFrame(raf); document.body.style.paddingBottom = ""; };
  }, [step]);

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
      <div ref={tip} className="tour-tip" role="dialog" aria-label="Tutorial" tabIndex={-1}>
        <div aria-live="polite" aria-atomic="true"><div key={step.id} className="tour-body">
          <div className="tour-count">Step {i + 1}/{STEPS.length}</div>
          <h2>{step.title}</h2>
          <p>{step.text}</p>
          {!ready && step.todo && <p className="tour-todo">▶ {step.todo}</p>}
        </div></div>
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
