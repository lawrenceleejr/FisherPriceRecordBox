// Turns songs into pin positions on a record, independent of any 3D library.

import type { Profile } from './profiles';
import type { Contour } from './label';
import { soundingNotes, soundTick, songTicks, TICKS_PER_STEP, type Note, type Song } from './songs';

export type Layout = 'one-piece' | 'halves' | 'single';

export const LAYOUTS: { id: Layout; label: string; detail: string }[] = [
  {
    id: 'one-piece',
    label: 'One piece, two sides',
    detail:
      'A single double-sided disc like the original, printed with side A up and no supports. ' +
      'Side B’s grooves print as short 2 mm bridges, and its title is engraved into the flat back. ' +
      'If the record rocks on the turntable, add the back recess under Fit and dimensions (it then needs supports).',
  },
  {
    id: 'halves',
    label: 'Two halves, glued',
    detail:
      'Each side prints face-up as a half-thickness disc with a flat back. Glue them back to back; ' +
      'pins of filament through the drive holes keep them aligned. Best detail on both sides.',
  },
  {
    id: 'single',
    label: 'Single-sided',
    detail: 'Side A only, full thickness, flat back. Fastest print.',
  },
];

export interface SideSpec {
  song: Song | null;
  /** How many times the pattern repeats in one revolution. */
  repeats: number;
  /** Raised centre-label lettering for this face (mm, face-up coordinates). */
  label?: Contour[];
}

export interface Pin {
  note: number;
  /** Position in ticks from the start of the revolution. */
  tick: number;
  /** Degrees, counter-clockwise from +X when the side faces up. */
  angle: number;
  rIn: number;
  rOut: number;
}

export interface RecordSpec {
  profile: Profile;
  layout: Layout;
  sides: [SideSpec, SideSpec];
  /** Cut the centre-label recess into the face that rests on the platter. */
  bottomRecess: boolean;
  /** Flip the play direction if a printed record plays backwards. */
  reverse: boolean;
  /** Facets used for every circle. */
  segments: number;
}

export function stepsPerRev(side: SideSpec): number {
  return side.song ? side.song.length * Math.max(1, side.repeats) : 0;
}

/**
 * Pin positions for one side, as seen with that side facing up.
 * A tick k of N per revolution sits at angle k·360/N. With the side facing up
 * the record turns clockwise under the comb, so increasing angles reach the
 * comb in order. Swing and nudges are already in the sounding ticks.
 */
export function pinsForSide(profile: Profile, side: SideSpec, reverse = false): Pin[] {
  const song = side.song;
  if (!song) return [];
  const repeats = Math.max(1, side.repeats);
  const loop = songTicks(song);
  const total = loop * repeats;
  const dir = reverse ? -1 : 1;
  const sounding = soundingNotes(song).filter((n) => n.p < profile.notes.length);
  const pins: Pin[] = [];
  for (let rep = 0; rep < repeats; rep++) {
    for (const n of sounding) {
      const tick = rep * loop + n.t;
      const track = profile.notes[n.p];
      pins.push({ note: n.p, tick, angle: (dir * tick * 360) / total, rIn: track.rIn, rOut: track.rOut });
    }
  }
  return pins;
}

export interface SideStats {
  steps: number;
  pins: number;
  secondsPerStep: number;
  secondsPerLoop: number;
  /** Smallest gap between two pins on the same tine, in mm of arc. */
  tightestGap: number;
  tightestNote: number;
}

export function sideStats(profile: Profile, side: SideSpec): SideStats | null {
  if (!side.song) return null;
  const steps = stepsPerRev(side);
  const totalTicks = steps * TICKS_PER_STEP;
  const pins = pinsForSide(profile, side);
  let tightestGap = Infinity;
  let tightestNote = -1;
  for (let note = 0; note < profile.notes.length; note++) {
    const ts = pins.filter((p) => p.note === note).map((p) => p.tick).sort((a, b) => a - b);
    if (ts.length < 2) continue;
    const r = profile.notes[note].rIn;
    for (let i = 0; i < ts.length; i++) {
      const d = i + 1 < ts.length ? ts[i + 1] - ts[i] : ts[0] + totalTicks - ts[i];
      const gap = (2 * Math.PI * r * d) / totalTicks - profile.pinWidth;
      if (gap < tightestGap) {
        tightestGap = gap;
        tightestNote = note;
      }
    }
  }
  return {
    steps,
    pins: pins.length,
    secondsPerStep: profile.secondsPerRev / steps,
    secondsPerLoop: profile.secondsPerRev / Math.max(1, side.repeats),
    tightestGap,
    tightestNote,
  };
}

/** Minimum clearance between same-note pins we consider safe for the tine to drop back. */
export const MIN_GAP_MM = 1.2;
/** Below this the two pins all but touch and will sound as one note. */
export const TOO_CLOSE_MM = 0.5;

/**
 * Pins that come too soon after the previous pin on the same tine (gap under
 * TOO_CLOSE_MM on the disc), so they will not sound. Returns the later note of
 * each such pair, as stored in the song.
 */
export function tooCloseNotes(profile: Profile, side: SideSpec): Set<Note> {
  const out = new Set<Note>();
  const song = side.song;
  if (!song) return out;
  const loop = songTicks(song);
  const total = loop * Math.max(1, side.repeats);
  const byPitch = new Map<number, { t: number; n: Note }[]>();
  for (const n of song.notes) {
    const list = byPitch.get(n.p) ?? [];
    list.push({ t: soundTick(song, n.t), n });
    byPitch.set(n.p, list);
  }
  for (const [p, list] of byPitch) {
    if (list.length < 2 || p >= profile.notes.length) continue;
    list.sort((a, b) => a.t - b.t);
    const r = profile.notes[p].rIn;
    list.forEach((cur, i) => {
      // The pin before, wrapping round the pattern (which repeats round the record).
      const prevT = i ? list[i - 1].t : list[list.length - 1].t - loop;
      const gap = (2 * Math.PI * r * (cur.t - prevT)) / total - profile.pinWidth;
      if (gap < TOO_CLOSE_MM) out.add(cur.n);
    });
  }
  return out;
}

export interface PartSpec {
  name: string;
  /** Faces carrying grooves: 'top' always, 'bottom' for one-piece B. */
  top: SideSpec | null;
  bottom: SideSpec | null;
  thickness: number;
  recessTop: boolean;
  recessBottom: boolean;
}

/** The printable bodies a record is split into. */
export function partsFor(spec: RecordSpec): PartSpec[] {
  const [a, b] = spec.sides;
  const t = spec.profile.thickness;
  switch (spec.layout) {
    case 'halves':
      return [
        { name: 'side-A', top: a, bottom: null, thickness: t / 2, recessTop: true, recessBottom: false },
        { name: 'side-B', top: b, bottom: null, thickness: t / 2, recessTop: true, recessBottom: false },
      ];
    case 'one-piece':
      return [
        { name: 'record', top: a, bottom: b, thickness: t, recessTop: true, recessBottom: spec.bottomRecess },
      ];
    case 'single':
      return [
        { name: 'side-A', top: a, bottom: null, thickness: t, recessTop: true, recessBottom: spec.bottomRecess },
      ];
  }
}
