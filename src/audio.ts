// A small music-box synthesiser for previewing songs.

let ctx: AudioContext | null = null;
let master: GainNode | null = null;

function audio(): { ctx: AudioContext; out: GainNode } {
  if (!ctx) {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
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
// iOS mutes Web Audio when the ring/silent switch is on, because pages default to
// the "ambient" audio category. Declaring "playback" (Safari 17+) or playing an
// HTML media element once (older iOS) moves the page into the media category,
// which ignores the switch like any video does. Browsers also only allow audio
// to start inside a tap, so everything here runs from a user gesture.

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
  if (mediaUnlocked && ctx?.state === 'running') return;
  try {
    const session = (navigator as unknown as { audioSession?: { type: string } }).audioSession;
    if (session) session.type = 'playback';
  } catch {
    /* not supported */
  }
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

/** Pluck a comb tine: a bright attack that decays to a near-sine tone. */
export function pluck(midi: number, when = 0, gain = 1): void {
  const { ctx, out } = audio();
  const t = Math.max(ctx.currentTime, when);
  const f = freq(midi);
  // Partials of a clamped steel bar are inharmonic (≈ 1, 5.4, 15.3).
  const partials: [number, number, number][] = [
    [1, 1, 1.6],
    [5.4, 0.18, 0.25],
    [15.3, 0.05, 0.08],
  ];
  for (const [mult, amp, decay] of partials) {
    if (f * mult > 18000) continue;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = f * mult;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(amp * gain * 0.3, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    osc.connect(g).connect(out);
    osc.start(t);
    osc.stop(t + decay + 0.05);
  }
}

export interface Playback {
  stop(): void;
}

/**
 * Loop a list of timed notes, starting from `startTick`. Times are in ticks;
 * `onTick` is called (on animation frames) with the current fractional tick so
 * the UI can draw a playhead.
 */
export function playLoop(
  events: { tick: number; midi: number }[],
  totalTicks: number,
  secondsPerTick: number,
  onTick: (tick: number) => void,
  startTick = 0,
): Playback {
  const { ctx } = audio();
  // Times relative to the start point, wrapping round the loop.
  const sorted = events
    .map((e) => ({ tick: (((e.tick - startTick) % totalTicks) + totalTicks) % totalTicks, midi: e.midi }))
    .sort((a, b) => a.tick - b.tick);
  // The clock does not move until the context is running (it may still be
  // resuming after a tap on a phone), so the loop starts from the first tick
  // that finds it running.
  let start: number | null = null;
  let loop = 0;
  let index = 0;
  let stopped = false;
  const lookahead = 0.15;

  const schedule = () => {
    if (stopped || ctx.state !== 'running' || !sorted.length) return;
    if (start === null) start = ctx.currentTime + 0.05;
    for (;;) {
      const e = sorted[index];
      const when = start + (loop * totalTicks + e.tick) * secondsPerTick;
      if (when >= ctx.currentTime + lookahead) break;
      pluck(e.midi, when);
      if (++index === sorted.length) {
        index = 0;
        loop++;
      }
    }
  };
  const timer = setInterval(schedule, 40);
  schedule();

  let raf = 0;
  const frame = () => {
    if (stopped) return;
    if (start === null && ctx.state === 'running' && !sorted.length) start = ctx.currentTime;
    const pos = start === null ? 0 : (ctx.currentTime - start) / secondsPerTick;
    onTick(((pos < 0 ? 0 : pos) + startTick) % totalTicks);
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);

  return {
    stop() {
      stopped = true;
      clearInterval(timer);
      cancelAnimationFrame(raf);
      onTick(-1);
    },
  };
}
