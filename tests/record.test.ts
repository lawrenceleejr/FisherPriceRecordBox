import { describe, expect, it } from 'vitest';
import { eventsBetween } from '../src/audio';
import { buildRecord } from '../src/geometry';
import { applyOverrides, REISSUE, validateProfile, VINTAGE } from '../src/profiles';
import { MIN_GAP_MM, partsFor, pinsForSide, sideStats, type RecordSpec } from '../src/record';
import {
  crowdedTimes, formatSteps, fromFpr, fromLibraryFile, hasOffGridNotes, isLegacyPreset, keyName, midiName, normalize, parseSteps,
  positionLabel, presetSongs, soundingNotes, STEPS_PER_REV, swingFromPercent, swingPercent, TICKS_PER_STEP, toFpr,
  toLibraryFile,
} from '../src/songs';
import { toBinaryStl } from '../src/stl';

const songs = presetSongs();
/** A quarter step in ticks (the old resolution's unit). */
const Q = TICKS_PER_STEP / 4;
const q = (xs: number[]) => xs.map((x) => x * Q);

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

describe('pin spacing', async () => {
  const { tooCloseNotes } = await import('../src/record');
  it('flags a pin that comes too soon after the same note', () => {
    const fast = parseSteps('fast', 'G4 G4 .:2', 256); // back-to-back 16ths on G4 at 16 bars per turn
    expect(tooCloseNotes(VINTAGE, { song: fast, repeats: 1 }).size).toBeGreaterThan(0);
    const roomy = parseSteps('roomy', 'G4:4', 256); // a G4 every beat
    expect(tooCloseNotes(VINTAGE, { song: roomy, repeats: 1 }).size).toBe(0);
    for (const s of songs) expect(tooCloseNotes(VINTAGE, { song: s, repeats: 1 }).size).toBe(0);
  });
});

describe('polyphony', () => {
  it('flags chords bigger than any on an original disc', () => {
    const s = parseSteps('c', 'C5+E5+G5 . C5+E5 .');
    expect(crowdedTimes(s, 2)).toEqual([{ t: 0, notes: [7, 9, 11] }]);
    expect(crowdedTimes(s)).toEqual([]);
    expect(crowdedTimes(parseSteps('six', 'C4+E4+G4+C5+E5+G5 .'))).toEqual([]);
    expect(crowdedTimes(parseSteps('seven', 'C4+E4+G4+C5+E5+G5+C6 .'))).toHaveLength(1);
    for (const p of presetSongs()) expect(crowdedTimes(p)).toEqual([]);
    // Nudging one note by a quarter step spreads the chord into a strum.
    s.notes.find((n) => n.p === 11)!.t += Q;
    expect(crowdedTimes(normalize(s), 2)).toEqual([]);
  });
});

describe('nudging and swing', () => {
  it('keeps quarter-step positions through text, library files and pins', () => {
    const s = parseSteps('n', 'C5:1.25 E5:0.75 G5:2');
    expect(s.notes).toEqual([{ p: 7, t: 0 }, { p: 9, t: 5 * Q }, { p: 11, t: 8 * Q }]);
    expect(formatSteps(s)).toBe('C5:1.25 E5:0.75 G5:2');
    const back = fromLibraryFile(JSON.parse(JSON.stringify(toLibraryFile([s]))))[0];
    expect(back.notes).toEqual(s.notes);
    const pins = pinsForSide(VINTAGE, { song: s, repeats: 1 });
    expect(pins.map((p) => p.angle)).toEqual([0, (5 * 360) / 16, (8 * 360) / 16]);
    expect(hasOffGridNotes(s)).toBe(true);
    expect(() => parseSteps('x', 'C5:0.0001')).toThrow(/bad length/);
  });

  it('reads first-release (row) song files', () => {
    const [s] = fromLibraryFile({ format: 'fp-record-box', version: 1, songs: [{ name: 'old', length: 4, rows: ['+--+', ...Array(15).fill('----')] }] });
    expect(s.notes).toEqual([{ p: 0, t: 0 }, { p: 0, t: 3 * TICKS_PER_STEP }]);
  });

  it('swing delays off-beat eighths or sixteenths without moving stored notes', () => {
    const s = parseSteps('sw', 'C5 D5 E5 F5 G5 A5 B5 C6');
    s.swing = { unit: 8, amount: 2 * Q };
    expect(soundingNotes(s).map((n) => n.t)).toEqual(q([0, 4, 10, 12, 16, 20, 26, 28]));
    s.swing = { unit: 16, amount: Q };
    expect(soundingNotes(s).map((n) => n.t)).toEqual(q([0, 5, 8, 13, 16, 21, 24, 29]));
    expect(s.notes.map((n) => n.t)).toEqual(q([0, 4, 8, 12, 16, 20, 24, 28]));
    const back = fromLibraryFile(JSON.parse(JSON.stringify(toLibraryFile([s]))))[0];
    expect(back.swing).toEqual({ unit: 16, amount: Q });
    // Pins follow the swung timing.
    const pins = pinsForSide(VINTAGE, { song: s, repeats: 1 });
    expect(pins.map((p) => p.tick)).toEqual(q([0, 5, 8, 13, 16, 21, 24, 29]));
    // .fpr has whole steps only, so swung notes round to the nearest step.
    expect(fromFpr(toFpr(s)).notes.map((n) => n.t)).toEqual(q([0, 4, 8, 12, 16, 20, 24, 28]));
  });

  it('places notes far finer than a quarter step, everywhere', () => {
    const s = parseSteps('fine', 'C5:0.0078125 E5:0.9921875 G5');
    expect(s.notes.map((n) => n.t)).toEqual([0, TICKS_PER_STEP / 128, TICKS_PER_STEP]);
    expect(formatSteps(s)).toBe('C5:0.0078 E5:0.9922 G5');
    expect(parseSteps('x', formatSteps(s)).notes).toEqual(s.notes);
    const back = fromLibraryFile(JSON.parse(JSON.stringify(toLibraryFile([s]))))[0];
    expect(back.notes).toEqual(s.notes);
    const pins = pinsForSide(VINTAGE, { song: s, repeats: 1 });
    expect(pins[1].angle).toBeCloseTo(360 / 128 / 2, 9);
  });

  it('reads note-list files saved at the old quarter-step resolution', () => {
    const [s] = fromLibraryFile({ format: 'fp-record-box', version: 2, songs: [{ name: 'v2', length: 4, notes: [[7, 0], [9, 5]], swing: [8, 2] }] });
    expect(s.notes).toEqual([{ p: 7, t: 0 }, { p: 9, t: 5 * Q }]);
    expect(s.swing).toEqual({ unit: 8, amount: 2 * Q });
  });

  it('swing is continuous: any percentage, both ways', () => {
    for (const pct of [50, 52.5, 57, 66.67, 75, 85]) {
      const sw = swingFromPercent(8, pct);
      expect(swingPercent(sw)).toBeCloseTo(pct, 1);
    }
    expect(swingFromPercent(8, 50)).toBeUndefined();
    expect(swingFromPercent(16, 99)!.amount).toBe(swingFromPercent(16, 85)!.amount);
  });

  it('treats notes within ⅛ step as one chord', () => {
    const s = parseSteps('c', 'C5+E5+G5 .');
    s.notes.find((n) => n.p === 11)!.t += TICKS_PER_STEP / 16;
    expect(crowdedTimes(normalize(s), 2)).toHaveLength(1);
    s.notes.find((n) => n.p === 11)!.t = TICKS_PER_STEP / 8;
    expect(crowdedTimes(normalize(s), 2)).toHaveLength(0);
  });

  it('labels positions as bar.beat.sixteenth with fractions', () => {
    expect(positionLabel(0)).toBe('1.1.1');
    const T = TICKS_PER_STEP;
    expect(positionLabel(T * 16 + T * 8 + T + T / 2)).toBe('2.3.2 +½');
    expect(positionLabel(T / 32)).toBe('1.1.1 +1/32');
    expect(positionLabel(T / 128)).toBe('1.1.1 +1/128');
    expect(positionLabel(7)).toBe('1.1.1 +0.004');
    expect(positionLabel(1000)).toBe('1.1.1 +0.52');
  });
});

describe('MIDI', async () => {
  const { songToMidi, midiToSong, parseMidi, PPQ } = await import('../src/midi');
  const comb = VINTAGE.notes.map((n) => n.midi);

  /** Hand-build a type-1 SMF with running status, to test reading other tools' files. */
  function smf(ppq: number, tracks: number[][]): Uint8Array {
    const b: number[] = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, tracks.length, ppq >> 8, ppq & 0xff];
    for (const t of tracks) b.push(0x4d, 0x54, 0x72, 0x6b, 0, 0, t.length >> 8, t.length & 0xff, ...t);
    return new Uint8Array(b);
  }

  it('round-trips a song, including nudges, through a MIDI file', () => {
    const s = parseSteps('Round trip', 'C5:1.25 E5+G3:0.75 G5:2 D6:4');
    const bytes = songToMidi(s, comb, 0.2);
    const m = parseMidi(bytes);
    expect(m.ppq).toBe(PPQ);
    expect(m.trackName).toBe('Round trip');
    expect(m.tempo).toBe(800000); // 0.2 s per sixteenth = 75 BPM
    const back = midiToSong(bytes, 'x', comb);
    expect(back.report).toEqual([]);
    expect(back.song.name).toBe('Round trip');
    expect(back.song.notes).toEqual(s.notes);
    expect(back.song.length).toBe(16); // rounded up to a whole bar
  });

  it('writes swing as real timing', () => {
    const s = parseSteps('sw', 'C5:2 D5:2 E5:2 F5:2');
    s.swing = { unit: 8, amount: 2 * Q };
    const back = midiToSong(songToMidi(s, comb, 0.2), 'sw', comb).song;
    expect(back.notes.map((n) => n.t)).toEqual(q([0, 10, 16, 26]));
    expect(back.swing).toBeUndefined();
  });

  it('reads multi-track files with running status and another PPQ', () => {
    // PPQ 96; track 1 is tempo only; track 2 plays C5 at 0, E5 an eighth later
    // (running status), then a note-on with velocity 0 as a note-off.
    const t1 = [0x00, 0xff, 0x51, 0x03, 0x07, 0xa1, 0x20, 0x00, 0xff, 0x2f, 0x00];
    const t2 = [0x00, 0x90, 72, 100, 48, 76, 100, 0x00, 72, 0, 0x30, 0x80, 76, 0, 0x00, 0xff, 0x2f, 0x00];
    const r = midiToSong(smf(96, [t1, t2]), 'Two tracks', comb);
    expect(r.song.notes).toEqual([{ p: 7, t: 0 }, { p: 9, t: 2 * TICKS_PER_STEP }]);
    expect(r.song.name).toBe('Two tracks');
  });

  it('transposes to fit the comb and moves stray notes to the nearest comb note', () => {
    // A D major arpeggio (D5 F#5 A5) fits exactly 2 semitones down, as C5 E5 G5.
    const t = [0x00, 0x90, 74, 90, 0x10, 0x80, 74, 0, 0x00, 0x90, 78, 90, 0x10, 0x80, 78, 0, 0x00, 0x90, 81, 90, 0x10, 0x80, 81, 0, 0x00, 0xff, 0x2f, 0x00];
    const r = midiToSong(smf(16, [t]), 'D major', comb);
    expect(r.report.join(' ')).toMatch(/down 2 semitones/);
    expect(r.song.notes.map((n) => n.p)).toEqual([7, 9, 11]);
    // A chromatic C5 C#5 D5 run: no shift fits all three, so C#5 snaps to a neighbour.
    const run = [0x00, 0x90, 72, 90, 0x10, 0x80, 72, 0, 0x00, 0x90, 73, 90, 0x10, 0x80, 73, 0, 0x00, 0x90, 74, 90, 0x10, 0x80, 74, 0, 0x00, 0xff, 0x2f, 0x00];
    const r2 = midiToSong(smf(16, [run]), 'run', comb);
    expect(r2.report.join(' ')).toMatch(/1 note not on the comb moved to the nearest comb note \(C#5→C5\)/);
    expect(r2.report.join(' ')).not.toMatch(/Transposed/);
  });

  it('imports a 16-bar file whole and says how the record changes its tempo', () => {
    // 16 bars at PPQ 96, no tempo event (120 BPM): a C5 on every beat.
    const t: number[] = [];
    for (let beat = 0; beat < 64; beat++) t.push(0x00, 0x90, 72, 90, 0x60, 0x80, 72, 0);
    t.push(0x00, 0xff, 0x2f, 0x00);
    const r = midiToSong(smf(96, [t]), 'long', comb, 25);
    expect(r.song.length).toBe(256);
    expect(r.song.notes).toHaveLength(64);
    expect(r.report.join(' ')).toMatch(/16 bars fill one 25 s turn .* about 154 BPM \(the file is 120 BPM, so 1\.3× faster\)/);
  });

  it('merges the same note repeated within ⅛ step', () => {
    // C5 at tick 0 and again 1 tick later (PPQ 96): one pin.
    const t = [0x00, 0x90, 72, 90, 0x01, 0x90, 72, 90, 0x10, 0x80, 72, 0, 0x00, 0x80, 72, 0, 0x00, 0xff, 0x2f, 0x00];
    const r = midiToSong(smf(96, [t]), 'dup', comb);
    expect(r.song.notes).toHaveLength(1);
    expect(r.report.join(' ')).toMatch(/1 repeated note merged/);
  });

  it('rejects files that are not MIDI or have no notes', () => {
    expect(() => midiToSong(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]), 'x', comb)).toThrow(/Not a MIDI file/);
    expect(() => midiToSong(smf(96, [[0x00, 0xff, 0x2f, 0x00]]), 'x', comb)).toThrow(/no notes/);
  });
});

describe('centre labels', async () => {
  const fs = await import('node:fs');
  const { parse } = await import('opentype.js');
  const { layoutLabel, labelRaise, TITLE_CAP_MIN } = await import('../src/label');
  const buf = fs.readFileSync('node_modules/@fontsource/nunito/files/nunito-latin-900-normal.woff');
  const font = parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  const pts = (l: { contours: [number, number][][] }) => l.contours.flat();

  it('arches the title over the centre hole, clear of the drive holes and recess wall', () => {
    const l = layoutLabel(font, 'Twinkle Twinkle', 'A', VINTAGE);
    expect(l.text).toBe('TWINKLE TWINKLE');
    expect(l.shortened).toBe(false);
    const holes = [0, 1, 2, 3].map((k) => [VINTAGE.driveHoleOffset * Math.cos(Math.PI / 2 * k + Math.PI / 2), VINTAGE.driveHoleOffset * Math.sin(Math.PI / 2 * k + Math.PI / 2)]);
    for (const [x, y] of pts(l)) {
      const r = Math.hypot(x, y);
      expect(r).toBeLessThan(VINTAGE.recessD / 2 - 0.5);
      expect(r).toBeGreaterThan(VINTAGE.centerHoleD / 2 + 0.5);
      for (const [hx, hy] of holes) expect(Math.hypot(x - hx, y - hy)).toBeGreaterThan(VINTAGE.driveHoleD / 2 + 0.3);
    }
    // Title above the hole, side letter below it.
    const title = l.contours.slice(0, l.titleContours).flat(), letter = l.contours.slice(l.titleContours).flat();
    expect(Math.min(...title.map(([, y]) => y))).toBeGreaterThan(-12);
    expect(Math.max(...letter.map(([, y]) => y))).toBeLessThan(-VINTAGE.centerHoleD / 2);
  });

  it('shrinks long titles, then shortens them with an ellipsis', () => {
    const mid = layoutLabel(font, 'Mary Had a Little Lamb', 'B', VINTAGE);
    expect(mid.shortened).toBe(false);
    expect(mid.capHeight).toBeGreaterThanOrEqual(TITLE_CAP_MIN);
    // Wrapped further round, it must still miss the side letter below the hole.
    const letter = mid.contours.slice(mid.titleContours).flat();
    const lx = letter.map(([x]) => x), ly = letter.map(([, y]) => y);
    const [x0, x1, y0, y1] = [Math.min(...lx) - 1, Math.max(...lx) + 1, Math.min(...ly) - 1, Math.max(...ly) + 1];
    for (const [x, y] of mid.contours.slice(0, mid.titleContours).flat()) expect(x > x0 && x < x1 && y > y0 && y < y1).toBe(false);
    const long = layoutLabel(font, 'The Quick Brown Fox Jumps Over The Lazy Dog Twice', 'A', VINTAGE);
    expect(long.shortened).toBe(true);
    expect(long.text.endsWith('…')).toBe(true);
    expect(long.capHeight).toBeCloseTo(TITLE_CAP_MIN, 5);
  });

  it('puts the maker’s initials between the centre hole and the title', () => {
    const plain = layoutLabel(font, 'Ode to Joy', 'A', VINTAGE);
    const signed = layoutLabel(font, 'Ode to Joy', 'A', VINTAGE, 'll');
    const extra = signed.contours.slice(plain.contours.length).flat();
    expect(extra.length).toBeGreaterThan(0);
    const titleInner = Math.min(...signed.contours.slice(0, signed.titleContours).flat().map(([x, y]) => Math.hypot(x, y)));
    for (const [x, y] of extra) {
      expect(y).toBeGreaterThan(VINTAGE.centerHoleD / 2 + 0.5);
      expect(Math.hypot(x, y)).toBeLessThan(titleInner - 1);
    }
  });

  it('engraves side B’s title into the flat back of a one-piece record', async () => {
    const { ENGRAVE_DEPTH } = await import('../src/label');
    const label = layoutLabel(font, 'Mary Had a Little Lamb', 'B', VINTAGE).contours;
    const sides = (l?: [number, number][][]) => [{ song: songs[0], repeats: 1 }, { song: songs[1], repeats: 1, label: l }] as RecordSpec['sides'];
    const [plain] = await buildRecord(spec({ layout: 'one-piece', bottomRecess: false, sides: sides() }));
    const [m] = await buildRecord(spec({ layout: 'one-piece', bottomRecess: false, sides: sides(label) }));
    expect(m.genus).toBe(5);
    expect(m.volume).toBeLessThan(plain.volume - 2);
    expect(m.bbox.min[2]).toBeCloseTo(0, 6); // nothing sticks out below the back
    const p = m.positions;
    let floor = false;
    for (let i = 2; i < p.length; i += 3) if (Math.abs(p[i] - ENGRAVE_DEPTH) < 1e-3 && Math.hypot(p[i - 2], p[i - 1]) < VINTAGE.recessD / 2) floor = true;
    expect(floor).toBe(true);
  });

  it('prints raised lettering that stays below the record surface', async () => {
    const label = layoutLabel(font, 'Ode to Joy', 'A', VINTAGE).contours;
    const blank = (await buildRecord(spec({ layout: 'single', sides: [{ song: songs[2], repeats: 1 }, { song: null, repeats: 1 }] })))[0];
    const [m] = await buildRecord(spec({ layout: 'single', sides: [{ song: songs[2], repeats: 1, label }, { song: null, repeats: 1 }] }));
    expect(m.genus).toBe(5);
    expect(m.volume).toBeGreaterThan(blank.volume + 5);
    expect(m.bbox.max[2]).toBeCloseTo(VINTAGE.thickness, 3);
    // Lettering tops sit at the label floor plus the raise.
    const top = VINTAGE.thickness - VINTAGE.recessDepth + labelRaise(VINTAGE);
    const p = m.positions;
    let found = false;
    for (let i = 2; i < p.length; i += 3) if (Math.abs(p[i] - top) < 1e-3 && Math.hypot(p[i - 2], p[i - 1]) < VINTAGE.recessD / 2) found = true;
    expect(found).toBe(true);
  });
});

describe('transposing', () => {
  it('names the key and the note heard', () => {
    expect(keyName(0)).toBe('C major / A minor');
    expect(keyName(3)).toBe('E♭ major / C minor');
    expect(keyName(-1)).toBe('B major / G♯ minor');
    expect(midiName(60)).toBe('C4');
    expect(midiName(59)).toBe('B3');
  });
});

describe('loop playback', () => {
  const events = [{ tick: 0, midi: 60 }, { tick: 6, midi: 64 }];
  const at = (from: number, to: number, start = 0) => eventsBetween(events, 10, start, from, to).map((e) => [e.tick, e.midi]);

  it('wraps round the loop and starts from the cursor', () => {
    expect(at(0, 20)).toEqual([[0, 60], [6, 64], [10, 60], [16, 64]]);
    expect(at(0, 10, 5)).toEqual([[1, 64], [5, 60]]);
  });

  it('plays every note once however the time is sliced', () => {
    const sliced: number[][] = [];
    for (let t = 0; t < 30; t += 0.7) sliced.push(...at(t, t + 0.7));
    expect(sliced.filter(([t]) => t < 30)).toEqual(at(0, 30));
  });
});
