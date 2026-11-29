// Physical description of a record for a given player.
//
// The vintage geometry comes from caliper measurements published with Fred
// Murphy's "3D printing records for a Fisher Price toy record player"
// (Instructables), which have been used to print working records for the
// wind-up #995 player. All lengths are millimetres.

export interface NoteTrack {
  /** Scientific pitch name as labelled by the record-maker community. */
  name: string;
  /** MIDI note number used for the audio preview. */
  midi: number;
  /** Inner and outer radius of the pin for this note. */
  rIn: number;
  rOut: number;
}

export interface Profile {
  id: string;
  label: string;
  /** Short explanation shown in the UI. */
  summary: string;
  /** False when the numbers are estimates rather than measurements. */
  verified: boolean;
  /** False when the player is known not to read the pins. */
  playsPins: boolean;
  diameter: number;
  thickness: number;
  centerHoleD: number;
  driveHoleD: number;
  /** Distance from centre to each drive hole. */
  driveHoleOffset: number;
  driveHoleCount: number;
  /** Diameter and depth of the recessed centre label. */
  recessD: number;
  recessDepth: number;
  grooveDepth: number;
  grooveWidth: number;
  /** Inner radius of each groove. */
  grooves: number[];
  /** Tangential width of a pin. */
  pinWidth: number;
  /** Notes ordered from lowest to highest pitch. */
  notes: NoteTrack[];
  /** Seconds for one revolution of the turntable. */
  secondsPerRev: number;
}

const VINTAGE_NOTES: NoteTrack[] = [
  { name: 'G3', midi: 55, rIn: 27.95, rOut: 29.15 },
  { name: 'C4', midi: 60, rIn: 29.15, rOut: 30.35 },
  { name: 'D4', midi: 62, rIn: 30.69, rOut: 31.89 },
  { name: 'E4', midi: 64, rIn: 31.89, rOut: 33.09 },
  { name: 'G4', midi: 67, rIn: 33.51, rOut: 34.71 },
  { name: 'A4', midi: 69, rIn: 34.71, rOut: 35.91 },
  { name: 'B4', midi: 71, rIn: 36.225, rOut: 37.425 },
  { name: 'C5', midi: 72, rIn: 37.425, rOut: 38.625 },
  { name: 'D5', midi: 74, rIn: 40.225, rOut: 41.425 },
  { name: 'E5', midi: 76, rIn: 43.0, rOut: 44.2 },
  { name: 'F5', midi: 77, rIn: 45.825, rOut: 47.025 },
  { name: 'G5', midi: 79, rIn: 48.555, rOut: 49.755 },
  { name: 'A5', midi: 81, rIn: 51.315, rOut: 52.515 },
  { name: 'B5', midi: 83, rIn: 54.11, rOut: 55.31 },
  { name: 'C6', midi: 84, rIn: 55.7, rOut: 56.9 },
  { name: 'D6', midi: 86, rIn: 56.9, rOut: 58.1 },
];

const VINTAGE_GROOVES = [
  28.15, 30.89, 33.71, 36.425, 39.225, 42.0, 44.825, 47.555, 50.315, 53.11, 55.9,
];

export const VINTAGE: Profile = {
  id: 'vintage',
  label: 'Vintage wind-up (1971–1990s)',
  summary:
    '4¾″ × 3/16″ record for the original wind-up #995 / #2205 players. ' +
    'Track positions are caliper measurements known to print working records.',
  verified: true,
  playsPins: true,
  diameter: 121.16,
  thickness: 4.7625, // 3/16"
  centerHoleD: 6.44,
  driveHoleD: 3.1,
  driveHoleOffset: 21.8,
  driveHoleCount: 4,
  recessD: 51.2,
  recessDepth: 1.0,
  grooveDepth: 1.2,
  grooveWidth: 2.0,
  grooves: VINTAGE_GROOVES,
  pinWidth: 0.8,
  notes: VINTAGE_NOTES,
  secondsPerRev: 25,
};

/** Scale every radial dimension of a profile. */
export function scaleRadial(p: Profile, s: number): Profile {
  return {
    ...p,
    diameter: p.diameter * s,
    recessD: p.recessD * s,
    driveHoleOffset: p.driveHoleOffset * s,
    grooves: p.grooves.map((r) => r * s),
    notes: p.notes.map((n) => ({ ...n, rIn: n.rIn * s, rOut: n.rOut * s })),
  };
}

// The 2010+ "Classic" reissue records are documented as slightly smaller and
// not interchangeable with vintage records. No published measurements exist,
// so this profile is a proportional estimate to be corrected with calipers.
const REISSUE_SCALE = 117.0 / VINTAGE.diameter;
export const REISSUE: Profile = {
  ...scaleRadial(VINTAGE, REISSUE_SCALE),
  id: 'reissue',
  label: '2010+ reissue (estimate)',
  summary:
    'Reissue records are slightly smaller than vintage ones. These numbers are a ' +
    'proportional estimate, so measure your record and adjust them under Dimensions. ' +
    'Teardowns report that the battery-powered reissue plays tunes from a chip and ' +
    'uses the disc only to choose a built-in song, so custom pins may not sound.',
  verified: false,
  playsPins: false,
  diameter: 117.0,
};

export const PROFILES: Profile[] = [VINTAGE, REISSUE];

export function profileById(id: string): Profile {
  return PROFILES.find((p) => p.id === id) ?? VINTAGE;
}

/** User-editable overrides applied on top of a base profile. */
export interface Overrides {
  diameter?: number;
  thickness?: number;
  centerHoleD?: number;
  driveHoleD?: number;
  driveHoleOffset?: number;
  recessD?: number;
  recessDepth?: number;
  grooveDepth?: number;
  pinWidth?: number;
  /** Multiplies every groove and pin radius (1 = unchanged). */
  trackScale?: number;
  secondsPerRev?: number;
}

export function applyOverrides(base: Profile, o: Overrides): Profile {
  const scaled = o.trackScale && o.trackScale !== 1
    ? {
        ...base,
        grooves: base.grooves.map((r) => r * o.trackScale!),
        notes: base.notes.map((n) => ({
          ...n,
          rIn: n.rIn * o.trackScale!,
          rOut: n.rOut * o.trackScale!,
        })),
      }
    : base;
  const pick = <K extends keyof Profile>(k: K, v: number | undefined) =>
    (v !== undefined && Number.isFinite(v) && v > 0 ? v : scaled[k]) as Profile[K];
  return {
    ...scaled,
    diameter: pick('diameter', o.diameter),
    thickness: pick('thickness', o.thickness),
    centerHoleD: pick('centerHoleD', o.centerHoleD),
    driveHoleD: pick('driveHoleD', o.driveHoleD),
    driveHoleOffset: pick('driveHoleOffset', o.driveHoleOffset),
    recessD: pick('recessD', o.recessD),
    recessDepth: o.recessDepth !== undefined && o.recessDepth >= 0 ? o.recessDepth : scaled.recessDepth,
    grooveDepth: pick('grooveDepth', o.grooveDepth),
    pinWidth: pick('pinWidth', o.pinWidth),
    secondsPerRev: pick('secondsPerRev', o.secondsPerRev),
  };
}

/** Sanity checks on a (possibly user-edited) profile. Returns error strings. */
export function validateProfile(p: Profile): string[] {
  const errs: string[] = [];
  const outer = Math.max(...p.notes.map((n) => n.rOut), ...p.grooves.map((g) => g + p.grooveWidth));
  const inner = Math.min(...p.notes.map((n) => n.rIn), ...p.grooves);
  if (outer >= p.diameter / 2 - 0.5)
    errs.push(`Outer track (${outer.toFixed(1)} mm) runs off a ${p.diameter.toFixed(1)} mm record.`);
  if (p.recessD / 2 >= inner)
    errs.push('Centre recess overlaps the innermost track.');
  if (p.driveHoleOffset + p.driveHoleD / 2 >= inner - 0.3)
    errs.push('Drive holes overlap the tracks.');
  if (p.centerHoleD / 2 >= p.driveHoleOffset - p.driveHoleD / 2)
    errs.push('Centre hole overlaps the drive holes.');
  if (p.grooveDepth + p.recessDepth >= p.thickness)
    errs.push('Grooves and recess are deeper than the record is thick.');
  return errs;
}
