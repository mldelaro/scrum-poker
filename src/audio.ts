// Synthesized pick cue (Web Audio, no files). Silent until the first user gesture has resumed the context.
let ac: AudioContext | undefined;
const KEY = "poker-mute";
export const isMuted = () => localStorage.getItem(KEY) === "1";
export const setMuted = (m: boolean) => localStorage.setItem(KEY, m ? "1" : "0");

/** Call from a user gesture (pointerdown/keydown); browsers keep audio suspended until then. */
export function unlock() {
  try { (ac ??= new AudioContext()).resume(); } catch { /* no Web Audio: stay silent */ }
}

/** Short snappy click: a noise burst plus a quick pitch drop. Others' picks pass a lower volume. */
export function click(vol = 1) {
  if (!ac || ac.state !== "running" || isMuted()) return;
  const t = ac.currentTime, len = Math.floor(ac.sampleRate * 0.05);
  const buf = ac.createBuffer(1, len, ac.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2;
  const noise = ac.createBufferSource(), hp = ac.createBiquadFilter(), ng = ac.createGain();
  noise.buffer = buf; hp.type = "highpass"; hp.frequency.value = 2000;
  ng.gain.setValueAtTime(0.5 * vol, t);
  noise.connect(hp).connect(ng).connect(ac.destination);
  const o = ac.createOscillator(), og = ac.createGain();
  o.frequency.setValueAtTime(1400, t); o.frequency.exponentialRampToValueAtTime(260, t + 0.05);
  og.gain.setValueAtTime(0.35 * vol, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
  o.connect(og).connect(ac.destination);
  noise.start(t); o.start(t); o.stop(t + 0.06);
}
