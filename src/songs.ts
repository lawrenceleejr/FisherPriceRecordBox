// Songs are patterns of pins on the 16 tines of the music-box comb.
//
// A note is a pitch (0 = G3 … 15 = D6, the comb's tines from low to high) and
// a time in ticks. The grid is in sixteenth-note *steps*; each step is split
// into TICKS_PER_STEP ticks, fine enough to place a note anywhere in time
// (about 0.8 ms, or under 0.01 mm on the disc, at the default tempo).
// Swing is a per-song setting that delays off-beat notes when they sound;
// the stored notes stay on the grid so swing can be changed or removed.

export const NOTE_NAMES = [
  'G3', 'C4', 'D4', 'E4', 'G4', 'A4', 'B4', 'C5',
  'D5', 'E5', 'F5', 'G5', 'A5', 'B5', 'C6', 'D6',
];
export const NOTE_COUNT = NOTE_NAMES.length;
/** Longest song: 16 bars of 4/4 in sixteenths. All of it fits on one turn of the record. */
export const MAX_STEPS = 256;
/**
 * Ticks per sixteenth-note step. 1920 divides evenly by 2, 3, 4, 5, 6, 8, 10,
 * 12, 15, 16, 32, 64 and 128, so every nudge size and common fraction is exact.
 */
export const TICKS_PER_STEP = 1920;
/** Resolution of the first note-list format (quarter steps). */
const LEGACY_TICKS_PER_STEP = 4;
/** Steps in one beat: the grid is in sixteenth notes. */
export const STEPS_PER_BEAT = 4;
/** Steps in one 4/4 bar. */
export const STEPS_PER_BAR = 16;
/** Default steps per revolution: 8 bars of 4/4 in sixteenths. */
export const STEPS_PER_REV = 128;

export interface Note {
  /** Pitch index, 0 (G3) … 15 (D6). */
  p: number;
  /** Time in ticks from the start of the pattern. */
  t: number;
}

export interface Swing {
  /** Swing pairs of eighth notes or of sixteenth notes. */
  unit: 8 | 16;
  /** How late the off-beat note sounds, in ticks. 0 = straight. */
  amount: number;
}

export interface Song {
  id: string;
  name: string;
  /** Number of sixteenth steps in one loop of the pattern. */
  length: number;
  /** Sorted by time then pitch; never two notes with the same p and t. */
  notes: Note[];
  swing?: Swing;
}

export function newId(): string {
  return Math.random().toString(36).slice(2, 10);
}

export function emptySong(name = 'Untitled', length = STEPS_PER_REV): Song {
  return { id: newId(), name, length, notes: [] };
}

export const songTicks = (song: Song) => song.length * TICKS_PER_STEP;

const byTime = (a: Note, b: Note) => a.t - b.t || a.p - b.p;

/**
 * Put notes in canonical form: inside the pattern (times wrap, since the
 * record is a circle), on the comb, sorted, without duplicates.
 */
export function normalize(song: Song): Song {
  const total = songTicks(song);
  const seen = new Set<string>();
  const notes: Note[] = [];
  for (const n of song.notes) {
    const t = ((Math.round(n.t) % total) + total) % total;
    const p = Math.round(n.p);
    if (p < 0 || p >= NOTE_COUNT) continue;
    const key = `${p}:${t}`;
    if (seen.has(key)) continue;
    seen.add(key);
    notes.push({ p, t });
  }
  notes.sort(byTime);
  song.notes = notes;
  return song;
}

export function cloneSong(song: Song, overrides: Partial<Song> = {}): Song {
  return {
    ...song,
    notes: song.notes.map((n) => ({ ...n })),
    swing: song.swing ? { ...song.swing } : undefined,
    ...overrides,
  };
}

/** Change a song's length, keeping existing pins that still fit. */
export function resize(song: Song, length: number): Song {
  length = Math.max(1, Math.min(MAX_STEPS, Math.round(length)));
  const total = length * TICKS_PER_STEP;
  return { ...cloneSong(song), length, notes: song.notes.filter((n) => n.t < total).map((n) => ({ ...n })) };
}

export function pinCount(song: Song): number {
  return song.notes.length;
}

export function sameNotes(a: Song, b: Song): boolean {
  return (
    a.length === b.length &&
    a.notes.length === b.notes.length &&
    a.notes.every((n, i) => n.p === b.notes[i].p && n.t === b.notes[i].t)
  );
}

// ---------------------------------------------------------------- swing & timing

/** Ticks spanned by a swung pair (two eighths = a beat, two sixteenths = half a beat). */
export const swingPair = (unit: Swing['unit']) => (unit === 8 ? 2 : 1) * 2 * TICKS_PER_STEP;

/** Swing is shown as the share of the pair the first note gets: 50% is straight. */
export const SWING_MIN = 50;
export const SWING_MAX = 85;

export function swingPercent(sw: Swing | undefined): number {
  if (!sw?.amount) return 50;
  const pair = swingPair(sw.unit);
  return ((pair / 2 + sw.amount) / pair) * 100;
}

export function swingFromPercent(unit: Swing['unit'], percent: number): Swing | undefined {
  const pct = Math.max(SWING_MIN, Math.min(SWING_MAX, percent));
  const amount = Math.round(((pct - 50) / 100) * swingPair(unit));
  return amount > 0 ? { unit, amount } : undefined;
}

/** The tick at which a stored note actually sounds, after swing. */
export function soundTick(song: Song, t: number): number {
  const sw = song.swing;
  if (!sw || !sw.amount) return t;
  const pair = swingPair(sw.unit);
  return t % pair === pair / 2 ? (t + sw.amount) % songTicks(song) : t;
}

/** Notes as they sound and as they are pinned: swing applied, sorted, de-duplicated. */
export function soundingNotes(song: Song): Note[] {
  const total = songTicks(song);
  const seen = new Set<string>();
  const out: Note[] = [];
  for (const n of song.notes) {
    const t = soundTick(song, n.t) % total;
    const key = `${n.p}:${t}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ p: n.p, t });
  }
  return out.sort(byTime);
}

const VULGAR: Record<string, string> = { '1/2': '½', '1/4': '¼', '3/4': '¾', '1/8': '⅛', '3/8': '⅜', '5/8': '⅝', '7/8': '⅞' };

/** A fraction of a step as text: ½, 3/16, 1/32 … or a decimal when it is not a simple fraction. */
export function stepFraction(ticks: number): string {
  for (const den of [2, 4, 8, 16, 32, 64, 128]) {
    const num = (ticks * den) / TICKS_PER_STEP;
    if (Number.isInteger(num)) return VULGAR[`${num}/${den}`] ?? `${num}/${den}`;
  }
  const v = ticks / TICKS_PER_STEP;
  return v < 0.01 ? v.toFixed(3) : v.toFixed(2);
}

/** Musical position of a tick: bar.beat.sixteenth, plus a fraction when off the grid. */
export function positionLabel(t: number): string {
  const step = Math.floor(t / TICKS_PER_STEP);
  const frac = t % TICKS_PER_STEP;
  const bar = Math.floor(step / STEPS_PER_BAR) + 1;
  const beat = Math.floor((step % STEPS_PER_BAR) / STEPS_PER_BEAT) + 1;
  const six = (step % STEPS_PER_BEAT) + 1;
  return `${bar}.${beat}.${six}${frac ? ` +${stepFraction(frac)}` : ''}`;
}

// ---------------------------------------------------------------- text format

const fmtSteps = (ticks: number) => String(+(ticks / TICKS_PER_STEP).toFixed(4));

/**
 * Parse a whitespace-separated list of events. Each token is
 *   "C5"      one note          "C5+C4"  several notes at once
 *   "."       a rest
 * optionally followed by ":n", how many sixteenth steps until the next event
 * (default 1; any decimal, e.g. C5:1.5 or C5:0.97). Pins have no length, so
 * "C5:4" is a pin followed by three steps of silence.
 * With `fill` (in steps), a shorter pattern is repeated (or padded) to that length.
 */
export function parseSteps(name: string, text: string, fill?: number): Song {
  const events: { notes: number[]; ticks: number }[] = [];
  for (const tok of text.trim().split(/\s+/).filter(Boolean)) {
    const [body, lenStr] = tok.split(':');
    const len = lenStr === undefined ? 1 : Number(lenStr);
    const ticks = len * TICKS_PER_STEP;
    if (!Number.isFinite(len) || Math.round(ticks) < 1)
      throw new Error(`"${tok}" has a bad length; use a number of steps, e.g. C5:4 or C5:1.5`);
    const notes: number[] = [];
    if (body !== '.' && body !== '-') {
      for (const n of body.split('+')) {
        const idx = NOTE_NAMES.indexOf(n.toUpperCase());
        if (idx < 0) throw new Error(`"${n}" is not on the comb (${NOTE_NAMES.join(' ')})`);
        notes.push(idx);
      }
    }
    events.push({ notes, ticks: Math.round(ticks) });
  }
  const patternTicks = events.reduce((n, e) => n + e.ticks, 0);
  const patternSteps = Math.ceil(patternTicks / TICKS_PER_STEP);
  if (patternSteps > MAX_STEPS) throw new Error(`That is ${patternSteps} steps; the most is ${MAX_STEPS}.`);
  const length = Math.max(1, fill && fill > patternSteps ? fill : patternSteps);
  const song = emptySong(name, length);
  const fillTicks = length * TICKS_PER_STEP;
  const tile = fill && patternTicks && fillTicks % patternTicks === 0 ? fillTicks / patternTicks : 1;
  for (let k = 0; k < tile; k++) {
    let t = k * patternTicks;
    for (const e of events) {
      for (const p of e.notes) song.notes.push({ p, t });
      t += e.ticks;
    }
  }
  return normalize(song);
}

/** Inverse of parseSteps (swing is not part of the text). */
export function formatSteps(song: Song): string {
  const total = songTicks(song);
  const times = [...new Set(song.notes.map((n) => n.t))].sort((a, b) => a - b);
  const out: string[] = [];
  const token = (body: string, ticks: number) =>
    out.push(ticks === TICKS_PER_STEP ? body : `${body}:${fmtSteps(ticks)}`);
  if (!times.length) return `.:${song.length}`;
  if (times[0] > 0) token('.', times[0]);
  times.forEach((t, i) => {
    const body = song.notes.filter((n) => n.t === t).map((n) => NOTE_NAMES[n.p]).reverse().join('+');
    token(body, (i + 1 < times.length ? times[i + 1] : total) - t);
  });
  return out.join(' ');
}

// ---------------------------------------------------------------- presets

// Public-domain tunes arranged for the 16-note comb, in sixteenth-note steps
// (C5:4 is a quarter note). Each fills one revolution of 8 bars.
const PRESET_TEXT: [string, string][] = [
  ['Twinkle Twinkle',
    'C5:4 C5:4 G5:4 G5:4 A5:4 A5:4 G5:8 F5:4 F5:4 E5:4 E5:4 D5:4 D5:4 C5:8 ' +
    'G5:4 G5:4 F5:4 F5:4 E5:4 E5:4 D5:8 G5:4 G5:4 F5:4 F5:4 E5:4 E5:4 D5:8'],
  ['Mary Had a Little Lamb',
    'E5:4 D5:4 C5:4 D5:4 E5:4 E5:4 E5:8 D5:4 D5:4 D5:8 E5:4 G5:4 G5:8 ' +
    'E5:4 D5:4 C5:4 D5:4 E5:4 E5:4 E5:4 E5:4 D5:4 D5:4 E5:4 D5:4 C5:16'],
  ['Ode to Joy',
    'E5:4 E5:4 F5:4 G5:4 G5:4 F5:4 E5:4 D5:4 C5:4 C5:4 D5:4 E5:4 E5:6 D5:2 D5:8 ' +
    'E5:4 E5:4 F5:4 G5:4 G5:4 F5:4 E5:4 D5:4 C5:4 C5:4 D5:4 E5:4 D5:6 C5:2 C5:8'],
  ['Frère Jacques',
    'C5:4 D5:4 E5:4 C5:4 C5:4 D5:4 E5:4 C5:4 E5:4 F5:4 G5:8 E5:4 F5:4 G5:8 ' +
    'G5:2 A5:2 G5:2 F5:2 E5:4 C5:4 G5:2 A5:2 G5:2 F5:2 E5:4 C5:4 C5:4 G4:4 C5:8 C5:4 G4:4 C5:8'],
  ['London Bridge',
    'G5:6 A5:2 G5:4 F5:4 E5:4 F5:4 G5:8 D5:4 E5:4 F5:8 E5:4 F5:4 G5:8 ' +
    'G5:6 A5:2 G5:4 F5:4 E5:4 F5:4 G5:8 D5:8 G5:8 E5:4 C5:8 .:4'],
  ['Jingle Bells',
    'E5:4 E5:4 E5:8 E5:4 E5:4 E5:8 E5:4 G5:4 C5:6 D5:2 E5:16 ' +
    'F5:4 F5:4 F5:6 F5:2 F5:4 E5:4 E5:4 E5:2 E5:2 E5:4 D5:4 D5:4 E5:4 D5:8 G5:8'],
  ['Hot Cross Buns',
    'E5:4 D5:4 C5:8 E5:4 D5:4 C5:8 C5:2 C5:2 C5:2 C5:2 D5:2 D5:2 D5:2 D5:2 E5:4 D5:4 C5:8'],
  ['Arpeggios',
    'C4+E5:2 G5:2 C6:2 G5:2 G3+D5:2 G5:2 B5:2 G5:2 A4+C5:2 E5:2 A5:2 E5:2 G3+B4:2 D5:2 G5:2 D5:2'],
];

export function presetSongs(): Song[] {
  return PRESET_TEXT.map(([name, text]) => parseSteps(name, text, STEPS_PER_REV));
}

// The first release used one step per beat. Used to tell untouched old presets
// apart from the user's own songs when upgrading saved work.
const LEGACY_PRESET_TEXT = [
  'C5 C5 G5 G5 A5 A5 G5 . F5 F5 E5 E5 D5 D5 C5 . G5 G5 F5 F5 E5 E5 D5 . G5 G5 F5 F5 E5 E5 D5 .',
  'E5 D5 C5 D5 E5 E5 E5 . D5 D5 D5 . E5 G5 G5 . E5 D5 C5 D5 E5 E5 E5 E5 D5 D5 E5 D5 C5 . . .',
  'E5 E5 F5 G5 G5 F5 E5 D5 C5 C5 D5 E5 E5 . D5 D5 E5 E5 F5 G5 G5 F5 E5 D5 C5 C5 D5 E5 D5 . C5 C5',
  'C5 D5 E5 C5 C5 D5 E5 C5 E5 F5 G5 . E5 F5 G5 . G5 A5 G5 F5 E5 . C5 . G5 A5 G5 F5 E5 . C5 .',
  'G5 A5 G5 F5 E5 F5 G5 . D5 E5 F5 . E5 F5 G5 . G5 A5 G5 F5 E5 F5 G5 . D5 . G5 . E5 C5 . .',
  'E5 E5 G5 . E5 E5 G5 . E5 G5 C6 B5 A5 A5 G5 . D5 E5 F5 D5 D5 E5 F5 . D5 F5 B5 A5 G5 B5 C6 .',
  'E5 D5 C5 . E5 D5 C5 . C5 C5 D5 D5 E5 D5 C5 .',
  'C4+E5 G5 C6 G5 G3+D5 G5 B5 G5 A4+C5 E5 A5 E5 G3+B4 D5 G5 D5',
];
let legacy: Song[] | null = null;

/** True for a song identical to one of the first release's presets. */
export function isLegacyPreset(song: Song): boolean {
  legacy ??= LEGACY_PRESET_TEXT.map((t) => parseSteps('', t));
  return legacy.some((l) => sameNotes(l, song));
}

// ---------------------------------------------------------------- files

/** A song as stored in files and browser storage. Version 1 used `rows`. */
export interface SongFile {
  name: string;
  length: number;
  /** Ticks per step of `notes` and `swing` (version 3; version 2 files used 4). */
  ticksPerStep?: number;
  /** [pitch, tick] pairs (version 2+). */
  notes?: [number, number][];
  /** [unit, amount in ticks] (version 2+). */
  swing?: [number, number];
  /** One '+'/'-' string per pitch, one char per step (version 1). */
  rows?: string[];
}

export interface LibraryFile {
  format: 'fp-record-box';
  version: 1 | 2 | 3;
  songs: SongFile[];
}

export function toSongFile(s: Song): SongFile {
  const f: SongFile = { name: s.name, length: s.length, ticksPerStep: TICKS_PER_STEP, notes: s.notes.map((n) => [n.p, n.t]) };
  if (s.swing?.amount) f.swing = [s.swing.unit, s.swing.amount];
  return f;
}

export function fromSongFile(s: SongFile): Song {
  const length = Math.max(1, Math.min(MAX_STEPS, Number(s.length) | 0));
  const song = emptySong(String(s.name ?? 'Imported'), length);
  // Older files counted time in coarser ticks; scale them to this resolution.
  const scale = TICKS_PER_STEP / (Number(s.ticksPerStep) > 0 ? Number(s.ticksPerStep) : LEGACY_TICKS_PER_STEP);
  if (Array.isArray(s.notes)) {
    song.notes = s.notes.map(([p, t]) => ({ p: Number(p), t: Math.round(Number(t) * scale) }));
  } else if (Array.isArray(s.rows)) {
    s.rows.slice(0, NOTE_COUNT).forEach((row, p) => {
      for (let k = 0; k < length; k++) if (row[k] === '+') song.notes.push({ p, t: k * TICKS_PER_STEP });
    });
  }
  if (Array.isArray(s.swing) && (s.swing[0] === 8 || s.swing[0] === 16) && s.swing[1] > 0) {
    const unit = s.swing[0] as Swing['unit'];
    const max = swingFromPercent(unit, SWING_MAX)!.amount;
    song.swing = { unit, amount: Math.min(max, Math.round(s.swing[1] * scale)) };
  }
  return normalize(song);
}

export function toLibraryFile(songs: Song[]): LibraryFile {
  return { format: 'fp-record-box', version: 3, songs: songs.map(toSongFile) };
}

export function fromLibraryFile(data: unknown): Song[] {
  const f = data as LibraryFile;
  if (!f || f.format !== 'fp-record-box' || !Array.isArray(f.songs))
    throw new Error('Not a Record Box song file.');
  return f.songs.map(fromSongFile);
}

/**
 * Fred Murphy's .fpr format (also used by other record makers): sixteen rows of
 * '+'/'-', lowest note first, followed by an optional title line.
 */
export function fromFpr(text: string, fallbackName = 'Imported'): Song {
  const lines = text.split(/\r?\n/);
  const rows = lines.filter((l) => /^[+-]+$/.test(l.trim())).map((l) => l.trim());
  if (rows.length < NOTE_COUNT) throw new Error('An .fpr file needs 16 rows of + and -.');
  const title = lines.find((l) => l.trim() && !/^[+-]+$/.test(l.trim()))?.trim();
  const length = Math.min(MAX_STEPS, Math.max(...rows.slice(0, NOTE_COUNT).map((r) => r.length)));
  return fromSongFile({ name: title || fallbackName, length, rows: rows.slice(0, NOTE_COUNT) });
}

/** .fpr has whole steps only, so swing and nudges are rounded to the nearest step. */
export function toFpr(song: Song): string {
  const rows = Array.from({ length: NOTE_COUNT }, () => new Array<string>(song.length).fill('-'));
  for (const n of soundingNotes(song)) rows[n.p][Math.round(n.t / TICKS_PER_STEP) % song.length] = '+';
  return rows.map((r) => r.join('')).join('\n') + '\n' + song.name;
}

/** True if exporting to .fpr would move any note. */
export function hasOffGridNotes(song: Song): boolean {
  return soundingNotes(song).some((n) => n.t % TICKS_PER_STEP !== 0);
}

// ---------------------------------------------------------------- transposing

const PITCHES = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'];
// Minor keys are usually written with sharps here (G♯ minor, not A♭ minor).
const MINOR_KEYS = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'B♭', 'B'];
const pitchClass = (n: number, names = PITCHES) => names[((n % 12) + 12) % 12];

/** Name of a MIDI note, e.g. 63 → E♭4. */
export const midiName = (midi: number): string => `${pitchClass(midi)}${Math.floor(midi / 12) - 1}`;

/** The keys the comb's notes (C major / A minor) sound in when shifted by some semitones. */
export const keyName = (semitones: number): string => `${pitchClass(semitones)} major / ${pitchClass(semitones + 9, MINOR_KEYS)} minor`;

// ---------------------------------------------------------------- polyphony

/**
 * Scans of original discs show chords of three routinely and up to six pins in
 * one line (Blue Danube), so only bigger chords are flagged.
 */
export const MAX_SIMULTANEOUS = 6;

/** Notes closer together than this (⅛ step, ~25 ms at the default tempo) count as one chord. */
export const CHORD_WINDOW = TICKS_PER_STEP / 8;

/**
 * Chords that ask for more simultaneous notes than the player seems to manage:
 * groups of notes sounding within CHORD_WINDOW of the group's first note.
 * `t` is the first note's sounding tick.
 */
export function crowdedTimes(song: Song, limit = MAX_SIMULTANEOUS): { t: number; notes: number[] }[] {
  const groups: { t: number; notes: number[] }[] = [];
  for (const n of soundingNotes(song)) {
    const g = groups[groups.length - 1];
    if (g && n.t - g.t < CHORD_WINDOW) g.notes.push(n.p);
    else groups.push({ t: n.t, notes: [n.p] });
  }
  return groups.filter((g) => g.notes.length > limit);
}

/** True if a note sounding at tick `t` belongs to a crowded chord. */
export function inCrowd(crowded: { t: number }[], t: number): boolean {
  return crowded.some((c) => t >= c.t && t - c.t < CHORD_WINDOW);
}
