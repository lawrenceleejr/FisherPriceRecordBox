// Songs are short repeating patterns on the 16 tines of the music-box comb.
// grid[note][step] is true when a pin plucks `note` at `step`.
// Notes are indexed from lowest (0 = G3) to highest (15 = D6).

export const NOTE_NAMES = [
  'G3', 'C4', 'D4', 'E4', 'G4', 'A4', 'B4', 'C5',
  'D5', 'E5', 'F5', 'G5', 'A5', 'B5', 'C6', 'D6',
];
export const NOTE_COUNT = NOTE_NAMES.length;
export const MAX_STEPS = 128;

export interface Song {
  id: string;
  name: string;
  /** Number of steps in one loop of the pattern. */
  length: number;
  grid: boolean[][];
}

export function newId(): string {
  return Math.random().toString(36).slice(2, 10);
}

export function emptyGrid(length: number): boolean[][] {
  return Array.from({ length: NOTE_COUNT }, () => new Array<boolean>(length).fill(false));
}

export function emptySong(name = 'Untitled', length = 16): Song {
  return { id: newId(), name, length, grid: emptyGrid(length) };
}

/** Change a song's length, keeping existing pins that still fit. */
export function resize(song: Song, length: number): Song {
  length = Math.max(1, Math.min(MAX_STEPS, Math.round(length)));
  const grid = song.grid.map((row) =>
    Array.from({ length }, (_, i) => (i < row.length ? row[i] : false)),
  );
  return { ...song, length, grid };
}

export function pinCount(song: Song): number {
  return song.grid.reduce((n, row) => n + row.filter(Boolean).length, 0);
}

/** Steps in one beat: the grid is in sixteenth notes. */
export const STEPS_PER_BEAT = 4;
/** Steps in one 4/4 bar. */
export const STEPS_PER_BAR = 16;
/** Default steps per revolution: 8 bars of 4/4 in sixteenths. */
export const STEPS_PER_REV = 128;

/**
 * Parse a whitespace-separated list of events. Each token is
 *   "C5"      one note          "C5+C4"  several notes at once
 *   "."       a rest
 * optionally followed by ":n", the number of sixteenth steps it lasts
 * (default 1). Pins have no length, so "C5:4" is a pin then three rests.
 * With `fill`, a shorter pattern is repeated (or padded) to that length.
 */
export function parseSteps(name: string, text: string, fill?: number): Song {
  const events: { notes: number[]; len: number }[] = [];
  for (const tok of text.trim().split(/\s+/).filter(Boolean)) {
    const [body, lenStr] = tok.split(':');
    const len = lenStr === undefined ? 1 : parseInt(lenStr, 10);
    if (!Number.isInteger(len) || len < 1) throw new Error(`"${tok}" has a bad length; use e.g. C5:4`);
    const notes: number[] = [];
    if (body !== '.' && body !== '-') {
      for (const n of body.split('+')) {
        const idx = NOTE_NAMES.indexOf(n.toUpperCase());
        if (idx < 0) throw new Error(`"${n}" is not on the comb (${NOTE_NAMES.join(' ')})`);
        notes.push(idx);
      }
    }
    events.push({ notes, len });
  }
  const patternLen = events.reduce((n, e) => n + e.len, 0);
  if (patternLen > MAX_STEPS) throw new Error(`That is ${patternLen} steps; the most is ${MAX_STEPS}.`);
  const length = Math.max(1, fill && fill > patternLen ? fill : patternLen);
  const song = emptySong(name, length);
  const tile = fill && patternLen && fill % patternLen === 0 ? fill / patternLen : 1;
  for (let t = 0; t < tile; t++) {
    let step = t * patternLen;
    for (const e of events) {
      for (const n of e.notes) song.grid[n][step] = true;
      step += e.len;
    }
  }
  return song;
}

/** Inverse of parseSteps, folding rests into the note before them. */
export function formatSteps(song: Song): string {
  const out: string[] = [];
  let s = 0;
  while (s < song.length) {
    const notes = NOTE_NAMES.filter((_, i) => song.grid[i][s]).reverse();
    let len = 1;
    while (s + len < song.length && song.grid.every((row) => !row[s + len])) len++;
    const body = notes.length ? notes.join('+') : '.';
    out.push(len > 1 ? `${body}:${len}` : body);
    s += len;
  }
  return out.join(' ');
}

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
  return legacy.some(
    (l) => l.length === song.length && l.grid.every((row, i) => row.every((v, k) => v === song.grid[i][k])),
  );
}

// ---------------------------------------------------------------- files

export interface LibraryFile {
  format: 'fp-record-box';
  version: 1;
  songs: { name: string; length: number; rows: string[] }[];
}

export function toLibraryFile(songs: Song[]): LibraryFile {
  return {
    format: 'fp-record-box',
    version: 1,
    songs: songs.map((s) => ({
      name: s.name,
      length: s.length,
      rows: s.grid.map((row) => row.map((b) => (b ? '+' : '-')).join('')),
    })),
  };
}

export function fromLibraryFile(data: unknown): Song[] {
  const f = data as LibraryFile;
  if (!f || f.format !== 'fp-record-box' || !Array.isArray(f.songs))
    throw new Error('Not a Record Box song file.');
  return f.songs.map((s) => {
    const length = Math.max(1, Math.min(MAX_STEPS, s.length | 0));
    const song = emptySong(String(s.name ?? 'Imported'), length);
    s.rows.slice(0, NOTE_COUNT).forEach((row, i) => {
      for (let k = 0; k < length; k++) song.grid[i][k] = row[k] === '+';
    });
    return song;
  });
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
  const song = emptySong(title || fallbackName, length);
  rows.slice(0, NOTE_COUNT).forEach((row, i) => {
    for (let k = 0; k < length; k++) song.grid[i][k] = row[k] === '+';
  });
  return song;
}

export function toFpr(song: Song): string {
  return song.grid.map((row) => row.map((b) => (b ? '+' : '-')).join('')).join('\n') + '\n' + song.name;
}

// ---------------------------------------------------------------- polyphony

/**
 * Recordings of the vintage player suggest it sounds at most two tines at the
 * same instant, so chords of three or more are flagged.
 */
export const MAX_SIMULTANEOUS = 2;

/** Steps that ask for more simultaneous notes than the player seems to manage. */
export function crowdedSteps(song: Song, limit = MAX_SIMULTANEOUS): { step: number; notes: number[] }[] {
  const out: { step: number; notes: number[] }[] = [];
  for (let s = 0; s < song.length; s++) {
    const notes: number[] = [];
    for (let n = 0; n < song.grid.length; n++) if (song.grid[n][s]) notes.push(n);
    if (notes.length > limit) out.push({ step: s, notes });
  }
  return out;
}

/**
 * Double the grid resolution (each step becomes a step and a rest) so a note
 * can be nudged by half a step. The tune keeps the same duration per loop.
 */
export function refine(song: Song): Song {
  const length = song.length * 2;
  if (length > MAX_STEPS) return song;
  const grid = song.grid.map((row) => Array.from({ length }, (_, i) => i % 2 === 0 && row[i / 2]));
  return { ...song, length, grid };
}
