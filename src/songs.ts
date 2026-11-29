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

/**
 * Parse a whitespace-separated step list. Each token is one step:
 *   "C5"      one note
 *   "C5+C4"   several notes at once
 *   "." "-"   a rest
 */
export function parseSteps(name: string, text: string): Song {
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  const song = emptySong(name, tokens.length);
  tokens.forEach((tok, step) => {
    if (tok === '.' || tok === '-') return;
    for (const n of tok.split('+')) {
      const idx = NOTE_NAMES.indexOf(n.toUpperCase());
      if (idx < 0) throw new Error(`"${n}" is not on the comb (${NOTE_NAMES.join(' ')})`);
      song.grid[idx][step] = true;
    }
  });
  return song;
}

/** Inverse of parseSteps. */
export function formatSteps(song: Song): string {
  const out: string[] = [];
  for (let s = 0; s < song.length; s++) {
    const notes = NOTE_NAMES.filter((_, i) => song.grid[i][s]);
    out.push(notes.length ? notes.reverse().join('+') : '.');
  }
  return out.join(' ');
}

// Public-domain tunes arranged for the 16-note comb (one step per beat).
const PRESET_TEXT: [string, string][] = [
  ['Twinkle Twinkle',
    'C5 C5 G5 G5 A5 A5 G5 . F5 F5 E5 E5 D5 D5 C5 . ' +
    'G5 G5 F5 F5 E5 E5 D5 . G5 G5 F5 F5 E5 E5 D5 .'],
  ['Mary Had a Little Lamb',
    'E5 D5 C5 D5 E5 E5 E5 . D5 D5 D5 . E5 G5 G5 . ' +
    'E5 D5 C5 D5 E5 E5 E5 E5 D5 D5 E5 D5 C5 . . .'],
  ['Ode to Joy',
    'E5 E5 F5 G5 G5 F5 E5 D5 C5 C5 D5 E5 E5 . D5 D5 ' +
    'E5 E5 F5 G5 G5 F5 E5 D5 C5 C5 D5 E5 D5 . C5 C5'],
  ['Frère Jacques',
    'C5 D5 E5 C5 C5 D5 E5 C5 E5 F5 G5 . E5 F5 G5 . ' +
    'G5 A5 G5 F5 E5 . C5 . G5 A5 G5 F5 E5 . C5 .'],
  ['London Bridge',
    'G5 A5 G5 F5 E5 F5 G5 . D5 E5 F5 . E5 F5 G5 . ' +
    'G5 A5 G5 F5 E5 F5 G5 . D5 . G5 . E5 C5 . .'],
  ['Brahms’ Lullaby',
    'E5 E5 G5 . E5 E5 G5 . E5 G5 C6 B5 A5 A5 G5 . ' +
    'D5 E5 F5 D5 D5 E5 F5 . D5 F5 B5 A5 G5 B5 C6 .'],
  ['Hot Cross Buns',
    'E5 D5 C5 . E5 D5 C5 . C5 C5 D5 D5 E5 D5 C5 .'],
  ['Arpeggios',
    'C4+E5 G5 C6 G5 G3+D5 G5 B5 G5 A4+C5 E5 A5 E5 G3+B4 D5 G5 D5'],
];

export function presetSongs(): Song[] {
  return PRESET_TEXT.map(([name, text]) => parseSteps(name, text));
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
