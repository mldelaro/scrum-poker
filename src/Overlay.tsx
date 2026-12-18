/** Full-page grey veil while the connection is slow or lost; the page underneath keeps its last state. Clears itself when `show` goes false. */
export const Overlay = ({ show }: { show: boolean }) =>
  show ? <div className="netveil" role="alert" aria-live="assertive"><p>Your network connection is slow or lost. Reconnecting…</p></div> : null;
