// Turns songs into pin positions on a record, independent of any 3D library.

import type { Profile } from './profiles';
import type { Song } from './songs';

export type Layout = 'one-piece' | 'halves' | 'single';

export const LAYOUTS: { id: Layout; label: string; detail: string }[] = [
  {
    id: 'halves',
    label: 'Two halves, glued',
    detail:
      'Each side prints face-up as a half-thickness disc with a flat back. Glue them back to back; ' +
      'pins of filament through the drive holes keep them aligned. Easiest to print well.',
  },
  {
    id: 'one-piece',
    label: 'One piece, two sides',
    detail:
      'A single double-sided disc like the original. Side B faces the bed, so its grooves print as ' +
      '2 mm bridges and the centre recess needs supports (or turn the bottom recess off).',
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
}

export interface Pin {
  note: number;
  step: number;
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
 * Step k sits at angle k·360/N. With the side facing up the record turns
 * clockwise under the comb, so increasing angles reach the comb in order.
 */
export function pinsForSide(profile: Profile, side: SideSpec, reverse = false): Pin[] {
  const song = side.song;
  if (!song) return [];
  const n = stepsPerRev(side);
  const dir = reverse ? -1 : 1;
  const pins: Pin[] = [];
  for (let rep = 0; rep < Math.max(1, side.repeats); rep++) {
    for (let note = 0; note < profile.notes.length && note < song.grid.length; note++) {
      const row = song.grid[note];
      for (let s = 0; s < song.length; s++) {
        if (!row[s]) continue;
        const step = rep * song.length + s;
        const track = profile.notes[note];
        pins.push({ note, step, angle: (dir * step * 360) / n, rIn: track.rIn, rOut: track.rOut });
      }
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
  const pins = pinsForSide(profile, side);
  let tightestGap = Infinity;
  let tightestNote = -1;
  for (let note = 0; note < profile.notes.length; note++) {
    const ss = pins.filter((p) => p.note === note).map((p) => p.step).sort((a, b) => a - b);
    if (ss.length < 2) continue;
    const r = profile.notes[note].rIn;
    for (let i = 0; i < ss.length; i++) {
      const d = i + 1 < ss.length ? ss[i + 1] - ss[i] : ss[0] + steps - ss[i];
      const gap = (2 * Math.PI * r * d) / steps - profile.pinWidth;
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
