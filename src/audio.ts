// Synthesized pick cue (Web Audio, no files). Silent until the first user gesture has resumed the context.
let ac: AudioContext | undefined;
const KEY = "poker-mute";
export const isMuted = () => localStorage.getItem(KEY) === "1";
export const setMuted = (m: boolean) => localStorage.setItem(KEY, m ? "1" : "0");

/** Call from a user gesture (pointerdown/keydown); browsers keep audio suspended until then. */
export function unlock() {
  try { (ac ??= new AudioContext()).resume(); } catch { /* no Web Audio: stay silent */ }
}

/** Soft card flick: band-passed paper noise (2ms attack, ~70ms decay) plus a quieter low "landing on felt" tap 55ms later. Peak 0.25 at vol 1 (was 0.5 + 0.35 pitch drop); others' picks pass ~0.33. */
export function click(vol = 1) {
  if (!ac || ac.state !== "running" || isMuted()) return;
  const a = ac, t = a.currentTime;
  const tap = (at: number, freq: number, q: number, peak: number, decay: number) => {
    const len = Math.floor(a.sampleRate * (decay + 0.02)), buf = a.createBuffer(1, len, a.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const n = a.createBufferSource(), bp = a.createBiquadFilter(), g = a.createGain();
    n.buffer = buf; bp.type = "bandpass"; bp.frequency.value = freq; bp.Q.value = q;
    g.gain.setValueAtTime(0.0001, t + at);
    g.gain.linearRampToValueAtTime(peak * vol, t + at + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, t + at + decay);
    n.connect(bp).connect(g).connect(a.destination);
    n.start(t + at); n.stop(t + at + decay + 0.02);
  };
  tap(0, 1800, 0.9, 0.25, 0.07); // flick
  tap(0.055, 600, 1.2, 0.12, 0.045); // landing
}
