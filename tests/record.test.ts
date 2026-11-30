import { describe, expect, it } from 'vitest';
import { buildRecord } from '../src/geometry';
import { applyOverrides, REISSUE, validateProfile, VINTAGE } from '../src/profiles';
import { MIN_GAP_MM, partsFor, pinsForSide, sideStats, type RecordSpec } from '../src/record';
import {
  crowdedTimes, formatSteps, fromFpr, fromLibraryFile, hasOffGridNotes, isLegacyPreset, normalize, parseSteps,
  positionLabel, presetSongs, soundingNotes, STEPS_PER_REV, TICKS_PER_STEP, toFpr, toLibraryFile,
} from '../src/songs';
import { toBinaryStl } from '../src/stl';

const songs = presetSongs();

function spec(over: Partial<RecordSpec> = {}): RecordSpec {
  return {
    profile: VINTAGE,
    layout: 'one-piece',
    sides: [
      { song: songs[0], repeats: 1 },
      { song: songs[1], repeats: 1 },
    ],
    bottomRecess: true,
    reverse: false,
    segments: 180,
    ...over,
  };
}

describe('songs', () => {
  it('presets only use notes on the comb and round-trip through text', () => {
    for (const s of songs) {
      expect(parseSteps(s.name, formatSteps(s)).notes).toEqual(s.notes);
    }
  });
  it('round-trips the .fpr and library formats', () => {
    const s = songs[2];
    const back = fromFpr(toFpr(s));
    expect(back.name).toBe(s.name);
    expect(back.notes).toEqual(s.notes);
    const lib = fromLibraryFile(JSON.parse(JSON.stringify(toLibraryFile(songs))));
    expect(lib.map((x) => x.notes)).toEqual(songs.map((x) => x.notes));
  });
  it('reads lengths in sixteenths and tiles short patterns to fill', () => {
    const q = parseSteps('q', 'C5:4 .:2 E5:2');
    expect(q.length).toBe(8);
    expect(formatSteps(q)).toBe('C5:6 E5:2');
    const t = parseSteps('t', 'C5:4 E5:4', 32);
    expect(t.length).toBe(32);
    expect(t.notes.filter((n) => n.p === 7)).toHaveLength(4);
    expect(() => parseSteps('x', 'C5:0')).toThrow(/bad length/);
  });
  it('recognises the first release presets for upgrading saved work', () => {
    const old = parseSteps('Twinkle Twinkle', 'C5 C5 G5 G5 A5 A5 G5 . F5 F5 E5 E5 D5 D5 C5 . G5 G5 F5 F5 E5 E5 D5 . G5 G5 F5 F5 E5 E5 D5 .');
    expect(isLegacyPreset(old)).toBe(true);
    old.notes.push({ p: 0, t: 0 });
    expect(isLegacyPreset(old)).toBe(false);
    for (const s of songs) expect(isLegacyPreset(s)).toBe(false);
  });
  it('rejects notes the comb cannot play', () => {
    expect(() => parseSteps('x', 'F4')).toThrow(/not on the comb/);
  });
});

describe('profiles', () => {
  it('vintage and reissue profiles are self-consistent', () => {
    expect(validateProfile(VINTAGE)).toEqual([]);
    expect(validateProfile(REISSUE)).toEqual([]);
    expect(VINTAGE.diameter / 25.4).toBeCloseTo(4.77, 2);
    expect(VINTAGE.thickness / 25.4).toBeCloseTo(3 / 16, 4);
  });
  it('every pin lies on a groove', () => {
    for (const n of VINTAGE.notes) {
      const mid = (n.rIn + n.rOut) / 2;
      expect(VINTAGE.grooves.some((g) => mid > g && mid < g + VINTAGE.grooveWidth)).toBe(true);
    }
  });
  it('overrides apply and flag impossible geometry', () => {
    const p = applyOverrides(VINTAGE, { diameter: 100 });
    expect(p.diameter).toBe(100);
    expect(validateProfile(p).length).toBeGreaterThan(0);
  });
});

describe('pins', () => {
  it('repeats the pattern evenly around the record', () => {
    const side = { song: songs[0], repeats: 2 };
    const pins = pinsForSide(VINTAGE, side);
    expect(pins.length).toBe(songs[0].notes.length * 2);
    const tickDeg = 360 / (songs[0].length * TICKS_PER_STEP * 2);
    for (const p of pins) expect(p.angle).toBeCloseTo(p.tick * tickDeg, 9);
  });
  it('reports tempo and spacing', () => {
    const st = sideStats(VINTAGE, { song: songs[0], repeats: 1 })!;
    expect(st.steps).toBe(128);
    expect(st.secondsPerLoop).toBeCloseTo(25);
    expect(st.tightestGap).toBeGreaterThan(1.2);
  });
  it('every preset fills one turn with safely spaced pins', () => {
    for (const s of songs) {
      expect(s.length).toBe(STEPS_PER_REV);
      const st = sideStats(VINTAGE, { song: s, repeats: 1 })!;
      expect(st.tightestGap, s.name).toBeGreaterThanOrEqual(MIN_GAP_MM);
    }
  });
});

describe('geometry', () => {
  it('builds a watertight one-piece double-sided record', async () => {
    const [m] = await buildRecord(spec());
    expect(m.genus).toBe(5); // centre hole + four drive holes
    const s = VINTAGE;
    expect(m.bbox.max[0] - m.bbox.min[0]).toBeCloseTo(s.diameter, 1);
    expect(m.bbox.max[2] - m.bbox.min[2]).toBeCloseTo(s.thickness, 3);
    const stl = toBinaryStl(m);
    expect(stl.byteLength).toBe(84 + 50 * (m.indices.length / 3));
  });

  it('pins add material: more pins, more volume', async () => {
    const [blank] = await buildRecord(spec({ sides: [{ song: null, repeats: 1 }, { song: null, repeats: 1 }] }));
    const [full] = await buildRecord(spec());
    const pins =
      pinsForSide(VINTAGE, { song: songs[0], repeats: 1 }).length +
      pinsForSide(VINTAGE, { song: songs[1], repeats: 1 }).length;
    const perPin = 1.2 * VINTAGE.pinWidth * VINTAGE.grooveDepth;
    // Pins overhang the groove edges a little, so allow a generous band.
    const added = full.volume - blank.volume;
    expect(added).toBeGreaterThan(pins * perPin * 0.6);
    expect(added).toBeLessThan(pins * perPin * 1.1);
  });

  it('splits into two flat-backed halves', async () => {
    const parts = partsFor(spec({ layout: 'halves' }));
    expect(parts.map((p) => p.name)).toEqual(['side-A', 'side-B']);
    const meshes = await buildRecord(spec({ layout: 'halves' }));
    expect(meshes).toHaveLength(2);
    for (const m of meshes) {
      expect(m.genus).toBe(5);
      expect(m.bbox.max[2]).toBeCloseTo(VINTAGE.thickness / 2, 3);
    }
  });

  it('mirrors side B on a one-piece record so it plays forwards when flipped', async () => {
    // Put a single pin at step 1 of 4 on the bottom; after flipping about X it
    // must sit at +90°, i.e. it is cut at −90° (negative y) on the model.
    const one = parseSteps('one', '. C5 . .');
    const [m] = await buildRecord(
      spec({ sides: [{ song: null, repeats: 1 }, { song: one, repeats: 1 }], bottomRecess: false }),
    );
    // Pin edges are the only bottom-face vertices at |x| = pinWidth / 2.
    const half = VINTAGE.pinWidth / 2;
    let foundNeg = false;
    let foundPos = false;
    const p = m.positions;
    for (let i = 0; i < p.length; i += 3) {
      if (p[i + 2] > 0.01) continue; // bottom face only
      if (Math.abs(Math.abs(p[i]) - half) > 1e-3) continue;
      const y = p[i + 1];
      if (Math.abs(y) < 36 || Math.abs(y) > 39.5) continue;
      if (y < 0) foundNeg = true;
      else foundPos = true;
    }
    expect(foundNeg).toBe(true);
    expect(foundPos).toBe(false);
  });
});

describe('polyphony', () => {
  it('flags more than two notes sounding at the same instant', () => {
    const s = parseSteps('c', 'C5+E5+G5 . C5+E5 .');
    expect(crowdedTimes(s)).toEqual([{ t: 0, notes: [7, 9, 11] }]);
    for (const p of presetSongs()) expect(crowdedTimes(p)).toEqual([]);
    // Nudging one note by a quarter step spreads the chord into a strum.
    s.notes.find((n) => n.p === 11)!.t += 1;
    expect(crowdedTimes(normalize(s))).toEqual([]);
  });
});

describe('nudging and swing', () => {
  it('keeps quarter-step positions through text, library files and pins', () => {
    const s = parseSteps('n', 'C5:1.25 E5:0.75 G5:2');
    expect(s.notes).toEqual([{ p: 7, t: 0 }, { p: 9, t: 5 }, { p: 11, t: 8 }]);
    expect(formatSteps(s)).toBe('C5:1.25 E5:0.75 G5:2');
    const back = fromLibraryFile(JSON.parse(JSON.stringify(toLibraryFile([s]))))[0];
    expect(back.notes).toEqual(s.notes);
    const pins = pinsForSide(VINTAGE, { song: s, repeats: 1 });
    expect(pins.map((p) => p.angle)).toEqual([0, (5 * 360) / (4 * 4), (8 * 360) / (4 * 4)]);
    expect(hasOffGridNotes(s)).toBe(true);
    expect(() => parseSteps('x', 'C5:0.3')).toThrow(/bad length/);
  });

  it('reads first-release (row) song files', () => {
    const [s] = fromLibraryFile({ format: 'fp-record-box', version: 1, songs: [{ name: 'old', length: 4, rows: ['+--+', ...Array(15).fill('----')] }] });
    expect(s.notes).toEqual([{ p: 0, t: 0 }, { p: 0, t: 12 }]);
  });

  it('swing delays off-beat eighths or sixteenths without moving stored notes', () => {
    const s = parseSteps('sw', 'C5 D5 E5 F5 G5 A5 B5 C6');
    s.swing = { unit: 8, amount: 2 };
    expect(soundingNotes(s).map((n) => n.t)).toEqual([0, 4, 10, 12, 16, 20, 26, 28]);
    s.swing = { unit: 16, amount: 1 };
    expect(soundingNotes(s).map((n) => n.t)).toEqual([0, 5, 8, 13, 16, 21, 24, 29]);
    expect(s.notes.map((n) => n.t)).toEqual([0, 4, 8, 12, 16, 20, 24, 28]);
    const back = fromLibraryFile(JSON.parse(JSON.stringify(toLibraryFile([s]))))[0];
    expect(back.swing).toEqual({ unit: 16, amount: 1 });
    // Pins follow the swung timing.
    const pins = pinsForSide(VINTAGE, { song: s, repeats: 1 });
    expect(pins.map((p) => p.tick)).toEqual([0, 5, 8, 13, 16, 21, 24, 29]);
    // .fpr has whole steps only, so swung notes round to the nearest step.
    expect(fromFpr(toFpr(s)).notes.map((n) => n.t)).toEqual([0, 4, 8, 12, 16, 20, 24, 28]);
  });

  it('labels positions as bar.beat.sixteenth with fractions', () => {
    expect(positionLabel(0)).toBe('1.1.1');
    expect(positionLabel(4 * 16 + 4 * 4 * 2 + 4 + 2)).toBe('2.3.2 +½');
  });
});
