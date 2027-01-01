// Tiny synthesized retro sound effects, no audio files needed.
let ctx = null;
let master = null;
let noise = null;
let muted = false;
const last = {};

export function unlock() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0.22;
    master.connect(ctx.destination);
    noise = ctx.createBuffer(1, ctx.sampleRate * 0.5, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  if (ctx.state === 'suspended') ctx.resume();
}

export const setMuted = (v) => { muted = v; };

function tone(type, from, to, dur, vol, delay = 0) {
  const t = ctx.currentTime + delay;
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(from, t);
  o.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + dur);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g); g.connect(master);
  o.start(t); o.stop(t + dur);
}

function burst(dur, vol, cutoff) {
  const t = ctx.currentTime;
  const s = ctx.createBufferSource(), g = ctx.createGain(), f = ctx.createBiquadFilter();
  s.buffer = noise;
  f.type = 'lowpass'; f.frequency.value = cutoff;
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  s.connect(f); f.connect(g); g.connect(master);
  s.start(t); s.stop(t + dur);
}

const SOUNDS = {
  shot: () => tone('square', 880, 220, 0.09, 0.25),
  bigShot: () => { tone('sawtooth', 320, 60, 0.22, 0.5); burst(0.1, 0.25, 2000); },
  hit: () => burst(0.06, 0.35, 3000),
  rocket: () => { burst(0.3, 0.35, 900); tone('sawtooth', 140, 420, 0.25, 0.2); },
  flame: () => burst(0.12, 0.15, 900),
  zap: () => { tone('sawtooth', 2200, 180, 0.07, 0.25); burst(0.05, 0.2, 6000); },
  pulse: () => tone('sine', 120, 900, 0.3, 0.5),
  shield: () => tone('sine', 700, 1200, 0.08, 0.35),
  break: () => burst(0.18, 0.5, 1400),
  boom: () => { burst(0.45, 0.9, 700); tone('triangle', 160, 30, 0.4, 0.6); },
  coin: () => { tone('square', 988, 988, 0.07, 0.35); tone('square', 1319, 1319, 0.22, 0.35, 0.07); },
  click: () => tone('square', 520, 640, 0.04, 0.25),
  nope: () => tone('square', 180, 120, 0.12, 0.3),
};

export function play(name, volume = 1) {
  if (muted || !ctx || volume <= 0) return;
  const now = ctx.currentTime;
  if (now - (last[name] || 0) < 0.045) return;
  last[name] = now;
  master.gain.value = 0.22 * volume;
  SOUNDS[name]?.();
}
