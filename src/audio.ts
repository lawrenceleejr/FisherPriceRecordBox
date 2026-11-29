// A small music-box synthesiser for previewing songs.

let ctx: AudioContext | null = null;
let master: GainNode | null = null;

function audio(): { ctx: AudioContext; out: GainNode } {
  if (!ctx) {
    ctx = new AudioContext();
    master = ctx.createGain();
    master.gain.value = 0.35;
    const comp = ctx.createDynamicsCompressor();
    master.connect(comp).connect(ctx.destination);
  }
  if (ctx.state === 'suspended') void ctx.resume();
  return { ctx, out: master! };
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
 * Loop a grid of notes. `onStep` is called (on animation frames) with the
 * current fractional step so the UI can draw a playhead.
 */
export function playLoop(
  grid: boolean[][],
  midis: number[],
  length: number,
  secondsPerStep: number,
  onStep: (step: number) => void,
): Playback {
  const { ctx } = audio();
  const start = ctx.currentTime + 0.05;
  let nextStep = 0;
  let stopped = false;
  const lookahead = 0.15;

  const schedule = () => {
    if (stopped) return;
    while (start + nextStep * secondsPerStep < ctx.currentTime + lookahead) {
      const s = nextStep % length;
      const when = start + nextStep * secondsPerStep;
      for (let n = 0; n < grid.length; n++) if (grid[n][s]) pluck(midis[n], when);
      nextStep++;
    }
  };
  const timer = setInterval(schedule, 40);
  schedule();

  let raf = 0;
  const frame = () => {
    if (stopped) return;
    const pos = (ctx.currentTime - start) / secondsPerStep;
    onStep(pos < 0 ? 0 : pos % length);
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);

  return {
    stop() {
      stopped = true;
      clearInterval(timer);
      cancelAnimationFrame(raf);
      onStep(-1);
    },
  };
}
