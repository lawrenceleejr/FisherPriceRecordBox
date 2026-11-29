import { describe, expect, it } from 'vitest';
import { buildRecord } from '../src/geometry';
import { applyOverrides, REISSUE, validateProfile, VINTAGE } from '../src/profiles';
import { MIN_GAP_MM, partsFor, pinsForSide, sideStats, type RecordSpec } from '../src/record';
import { formatSteps, fromFpr, fromLibraryFile, isLegacyPreset, parseSteps, presetSongs, STEPS_PER_REV, toFpr, toLibraryFile } from '../src/songs';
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
      expect(parseSteps(s.name, formatSteps(s)).grid).toEqual(s.grid);
    }
  });
  it('round-trips the .fpr and library formats', () => {
    const s = songs[2];
    const back = fromFpr(toFpr(s));
    expect(back.name).toBe(s.name);
    expect(back.grid).toEqual(s.grid);
    const lib = fromLibraryFile(JSON.parse(JSON.stringify(toLibraryFile(songs))));
    expect(lib.map((x) => x.grid)).toEqual(songs.map((x) => x.grid));
  });
  it('reads lengths in sixteenths and tiles short patterns to fill', () => {
    const q = parseSteps('q', 'C5:4 .:2 E5:2');
    expect(q.length).toBe(8);
    expect(formatSteps(q)).toBe('C5:6 E5:2');
    const t = parseSteps('t', 'C5:4 E5:4', 32);
    expect(t.length).toBe(32);
    expect(t.grid[7].filter(Boolean)).toHaveLength(4);
    expect(() => parseSteps('x', 'C5:0')).toThrow(/bad length/);
  });
  it('recognises the first release presets for upgrading saved work', () => {
    const old = parseSteps('Twinkle Twinkle', 'C5 C5 G5 G5 A5 A5 G5 . F5 F5 E5 E5 D5 D5 C5 . G5 G5 F5 F5 E5 E5 D5 . G5 G5 F5 F5 E5 E5 D5 .');
    expect(isLegacyPreset(old)).toBe(true);
    old.grid[0][0] = true;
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
    const perLoop = songs[0].grid.flat().filter(Boolean).length;
    expect(pins.length).toBe(perLoop * 2);
    const stepDeg = 360 / (songs[0].length * 2);
    for (const p of pins) expect(p.angle).toBeCloseTo(p.step * stepDeg, 9);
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
  it('flags steps with more than two notes and keeps loop timing when refining', async () => {
    const { crowdedSteps, refine } = await import('../src/songs');
    const s = parseSteps('c', 'C5+E5+G5 . C5+E5 .');
    expect(crowdedSteps(s)).toEqual([{ step: 0, notes: [7, 9, 11] }]);
    const f = refine(s);
    expect(f.length).toBe(8);
    expect(formatSteps(f)).toBe('G5+E5+C5:4 E5+C5:4');
    for (const p of presetSongs()) expect(crowdedSteps(p)).toEqual([]);
  });
});
