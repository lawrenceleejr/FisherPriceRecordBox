// A small music-box synthesiser for previewing songs.

let ctx: AudioContext | null = null;
let master: GainNode | null = null;

/**
 * Set when the page was hidden (switched app, locked phone, another tab). iOS
 * suspends audio then and often never really brings the old context back:
 * it stays 'interrupted', or claims to be 'running' but is silent. So after
 * the page has been hidden, the next sound starts a fresh context.
 */
let stale = false;

/** Drop the current context and everything built on it. */
function retire(): void {
  const old = ctx;
  ctx = null;
  master = null;
  tinIn = toyIn = null;
  wowGain = null;
  noise = null;
  if (old && old.state !== 'closed') void old.close().catch(() => {});
}

if (typeof document !== 'undefined') {
  const hide = () => {
    stale = true;
    mediaUnlocked = false; // re-assert the audio mode on return
    void ctx?.suspend().catch(() => {});
  };
  document.addEventListener('visibilitychange', () => document.hidden && hide());
  window.addEventListener('pagehide', hide);
  document.addEventListener('freeze', hide);
}

function audio(): { ctx: AudioContext; out: GainNode } {
  if (ctx && (stale || ctx.state === 'closed')) retire();
  stale = false;
  if (!ctx) {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    applySession(); // before the context exists, so it never starts in the wrong mode
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0.5;
    const comp = ctx.createDynamicsCompressor();
    master.connect(comp).connect(ctx.destination);
  }
  // 'interrupted' is Safari's state after a phone call or another app took audio.
  if (ctx.state !== 'running') void ctx.resume().catch(() => {});
  return { ctx, out: master! };
}

// ------------------------------------------------------------------ mobile unlock
//
// iOS gives a page one of two behaviours, and nothing in between:
//   "ambient"   mixes with music from other apps, but the silent switch mutes it;
//   "playback"  ignores the silent switch, but pauses other apps' music.
// Playing along matters more here, so ambient is the default. Playback is also
// entered by playing an HTML media element (the only way before Safari 16.4), so
// that must not happen while mixing. Browsers only allow audio to start inside a
// tap, so unlockAudio runs from a user gesture.

let mixing = true;

function applySession(): void {
  try {
    const session = (navigator as unknown as { audioSession?: { type: string } }).audioSession;
    if (session) session.type = mixing ? 'ambient' : 'playback';
  } catch {
    /* not supported */
  }
}

/** Play over other apps' sound (true), or pause it and ignore the silent switch (false). */
export function setMixing(on: boolean): void {
  mixing = on;
  mediaUnlocked = false;
  stale = !!ctx; // the next tap starts afresh in the new mode
  applySession();
}

/** A 0.1 s silent mono WAV as a data URI. */
function silentWav(): string {
  const rate = 8000, n = 800;
  const buf = new ArrayBuffer(44 + n);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + n, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true);
  str(36, 'data'); v.setUint32(40, n, true);
  for (let i = 0; i < n; i++) v.setUint8(44 + i, 128); // 8-bit silence is mid-scale
  let bin = '';
  new Uint8Array(buf).forEach((b) => (bin += String.fromCharCode(b)));
  return `data:audio/wav;base64,${btoa(bin)}`;
}

let mediaUnlocked = false;

/** Call from inside a user gesture (tap, click, key press). Safe to call often. */
export function unlockAudio(): void {
  // A context iOS left 'interrupted' will not resume; replace it while we are
  // inside a tap, which is when a new one is allowed to start.
  if (ctx && (ctx.state as string) === 'interrupted') retire();
  if (mediaUnlocked && ctx?.state === 'running' && !stale) return;
  applySession();
  if (mixing) mediaUnlocked = true;
  if (!mediaUnlocked) {
    mediaUnlocked = true;
    const el = new Audio(silentWav());
    el.setAttribute('x-webkit-airplay', 'deny');
    el.setAttribute('playsinline', '');
    el.preload = 'auto';
    void el.play().catch(() => (mediaUnlocked = false));
  }
  const ac = audio().ctx;
  // Playing a one-sample buffer inside the gesture is what finally unlocks
  // Web Audio on older iOS versions.
  const src = ac.createBufferSource();
  src.buffer = ac.createBuffer(1, 1, 22050);
  src.connect(ac.destination);
  src.start(0);
}

const freq = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

// ------------------------------------------------------------------ voices
//
// Each voice is a set of decaying sine partials plus an optional "body": the
// filters, grit and motor wobble that make a small plastic toy sound cheap.

/** [frequency multiple, amplitude, decay seconds] */
type Partial = [number, number, number];

export interface Voice {
  id: string;
  label: string;
  partials: Partial[];
  /** Overall level, so voices sound about equally loud. */
  gain: number;
  /**
   * The body it plays through: 'toy' (tiny speaker, boxy plastic case, grit) or
   * 'tin' (just a small-speaker low cut and a gentle plastic brightness).
   */
  body?: 'toy' | 'tin';
  /** Level of the mechanical tick as a pin lifts a tine. */
  click?: number;
  /** Cents of random detune per tine (each tine stays the same, like a cheap comb). */
  detune?: number;
  /** Cents of slow pitch wobble from an uneven motor. */
  wow?: number;
}

export const VOICES: Voice[] = [
  {
    id: 'soft',
    label: 'Soft',
    // The default: a rounded pluck with a little tin to it, through a light
    // version of the toy body (no grit, no wobble).
    partials: [[1, 1, 1.15], [5.4, 0.5, 0.22], [15.3, 0.18, 0.07], [2, 0.1, 0.35], [3, 0.08, 0.25]],
    gain: 1.15,
    body: 'tin',
    click: 0.05,
    detune: 4,
  },
  {
    id: 'toy',
    label: 'Toy record player',
    // A short, thin plastic-and-tin pluck: modes of a small clamped bar
    // (1, 6.27, 17.55) plus a slightly sharp copy that beats like an
    // out-of-tune tine.
    partials: [[1, 1, 0.5], [1.006, 0.35, 0.38], [3, 0.22, 0.18], [6.27, 0.7, 0.16], [17.55, 0.3, 0.05], [2, 0.18, 0.2]],
    gain: 1.25,
    body: 'toy',
    click: 0.25,
    detune: 12,
    wow: 7,
  },
  {
    id: 'musicbox',
    label: 'Music box',
    // A steel comb on a wooden box: bright attack and a long ring.
    partials: [[1, 1, 2.6], [5.4, 0.22, 0.5], [15.3, 0.06, 0.15], [2.01, 0.06, 1.2]],
    gain: 0.9,
    click: 0.06,
  },

  {
    id: 'pure',
    label: 'Pure tone',
    partials: [[1, 1, 1.2]],
    gain: 0.9,
  },
];

let voice: Voice = VOICES[0];

export function setVoice(id: string): void {
  voice = VOICES.find((v) => v.id === id) ?? VOICES[0];
}

/** The audio clock (seconds), for scheduling plucks. */
export function audioTime(): number {
  return audio().ctx.currentTime;
}

export function voiceId(): string {
  return voice.id;
}

/** The toy body: tiny speaker (no lows), boxy plastic midrange, a little grit. Built once. */
/** A lighter body: small-speaker low cut and a gentle plastic brightness. Built once. */
let tinIn: AudioNode | null = null;
function tinBody(c: AudioContext, out: AudioNode): AudioNode {
  if (tinIn) return tinIn;
  const hp = c.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 500;
  hp.Q.value = 0.9;
  const bright = c.createBiquadFilter();
  bright.type = 'peaking';
  bright.frequency.value = 2800;
  bright.Q.value = 1.1;
  bright.gain.value = 8;
  const lp = c.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 9000;
  hp.connect(bright).connect(lp).connect(out);
  tinIn = hp;
  return hp;
}

let toyIn: AudioNode | null = null;
function toyBody(c: AudioContext, out: AudioNode): AudioNode {
  if (toyIn) return toyIn;
  const hp = c.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 650;
  hp.Q.value = 1.1;
  const box = c.createBiquadFilter();
  box.type = 'peaking';
  box.frequency.value = 2300;
  box.Q.value = 1.4;
  box.gain.value = 11;
  const honk = c.createBiquadFilter();
  honk.type = 'peaking';
  honk.frequency.value = 4200;
  honk.Q.value = 2.5;
  honk.gain.value = 6;
  const grit = c.createWaveShaper();
  const curve = new Float32Array(1024);
  for (let i = 0; i < curve.length; i++) {
    const x = (i / (curve.length - 1)) * 2 - 1;
    curve[i] = Math.tanh(2.2 * x) / Math.tanh(2.2);
  }
  grit.curve = curve;
  grit.oversample = '2x';
  const lp = c.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 8000;
  hp.connect(box).connect(honk).connect(grit).connect(lp).connect(out);
  toyIn = hp;
  return hp;
}

/** A slow, shared pitch wobble (in cents) for voices that want one. */
let wowGain: GainNode | null = null;
function wowSource(c: AudioContext): GainNode {
  if (wowGain) return wowGain;
  const lfo = c.createOscillator();
  lfo.frequency.value = 0.8;
  const flutter = c.createOscillator();
  flutter.frequency.value = 5.3;
  const fg = c.createGain();
  fg.gain.value = 0.25;
  wowGain = c.createGain();
  wowGain.gain.value = 1;
  lfo.connect(wowGain);
  flutter.connect(fg).connect(wowGain);
  lfo.start();
  flutter.start();
  return wowGain;
}

/** Stable pseudo-random detune for a tine, so each note is consistently a little off. */
function tineDetune(midi: number, cents: number): number {
  const x = Math.sin(midi * 12.9898) * 43758.5453;
  return (x - Math.floor(x) - 0.5) * 2 * cents;
}

let noise: AudioBuffer | null = null;

/** Pluck a comb tine with the current voice. */
export function pluck(midi: number, when = 0, gain = 1): void {
  const { ctx: c, out } = audio();
  const v = voice;
  const t = Math.max(c.currentTime, when);
  const f = freq(midi);
  const dest = v.body === 'toy' ? toyBody(c, out) : v.body === 'tin' ? tinBody(c, out) : out;
  const detune = v.detune ? tineDetune(midi, v.detune) : 0;
  let wow: GainNode | null = null;
  if (v.wow) {
    wow = c.createGain();
    wow.gain.value = v.wow;
    wowSource(c).connect(wow);
  }
  const level = gain * v.gain * 0.3;
  let end = t;
  for (const [mult, amp, decay] of v.partials) {
    if (f * mult > 16000) continue;
    const osc = c.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = f * mult;
    osc.detune.value = detune;
    if (wow) wow.connect(osc.detune);
    const g = c.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(amp * level, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    osc.connect(g).connect(dest);
    osc.start(t);
    osc.stop(t + decay + 0.05);
    end = Math.max(end, t + decay + 0.05);
  }
  if (wow) setTimeout(() => wow!.disconnect(), (end - c.currentTime + 0.2) * 1000);
  // The tick of a pin lifting the tine: a few milliseconds of filtered noise.
  if (v.click) {
    if (!noise) {
      noise = c.createBuffer(1, Math.round(c.sampleRate * 0.02), c.sampleRate);
      const d = noise.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (d.length / 6));
    }
    const src = c.createBufferSource();
    src.buffer = noise;
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 2800 + (midi % 7) * 150;
    bp.Q.value = 1.4;
    const g = c.createGain();
    g.gain.value = v.click * gain;
    src.connect(bp).connect(g).connect(dest);
    src.start(t);
  }
}

/** A note to play: when (ticks into the loop) and what. */
export interface LoopEvent {
  tick: number;
  midi: number;
}

export interface Playback {
  stop(): void;
  /** Swap in edited notes; they are heard from the next moment not yet scheduled. */
  update(events: LoopEvent[]): void;
}

/**
 * The notes that fall in [from, to) ticks since the start of playback, for a
 * loop of `total` ticks entered at `startTick`. Times come back in the same units.
 */
export function eventsBetween(
  events: LoopEvent[], total: number, startTick: number, from: number, to: number,
): LoopEvent[] {
  const out: LoopEvent[] = [];
  for (const e of events) {
    const rel = (((e.tick - startTick) % total) + total) % total;
    for (let t = rel + Math.max(0, Math.ceil((from - rel) / total)) * total; t < to; t += total)
      out.push({ tick: t, midi: e.midi });
  }
  return out.sort((a, b) => a.tick - b.tick);
}

/**
 * Loop a list of timed notes, starting from `startTick`. `onTick` is called on
 * animation frames with the current tick in the loop and the ticks played in
 * all (for the turning record), or −1 when playback stops.
 */
export function playLoop(
  events: LoopEvent[],
  totalTicks: number,
  secondsPerTick: number,
  onTick: (tick: number, played: number) => void,
  startTick = 0,
): Playback {
  const { ctx } = audio();
  let list = events;
  // The clock does not move until the context is running (it may still be
  // resuming after a tap on a phone), so the loop starts from the first tick
  // that finds it running.
  let start: number | null = null;
  let scheduled = 0; // ticks since the start that already have their notes queued
  let stopped = false;
  const lookahead = 0.15;

  const schedule = () => {
    if (stopped || ctx.state !== 'running') return;
    if (start === null) start = ctx.currentTime + 0.05;
    const until = (ctx.currentTime + lookahead - start) / secondsPerTick;
    if (until <= scheduled) return;
    for (const e of eventsBetween(list, totalTicks, startTick, scheduled, until))
      pluck(e.midi, start + e.tick * secondsPerTick);
    scheduled = until;
  };
  const timer = setInterval(schedule, 40);
  schedule();

  let raf = 0;
  const frame = () => {
    if (stopped) return;
    const played = start === null ? 0 : Math.max(0, (ctx.currentTime - start) / secondsPerTick);
    onTick((played + startTick) % totalTicks, played);
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);

  return {
    update(next) {
      list = next;
    },
    stop() {
      stopped = true;
      clearInterval(timer);
      cancelAnimationFrame(raf);
      onTick(-1, 0);
    },
  };
}
