// Standard MIDI File (SMF) import and export, so songs can be edited in a DAW.
//
// Export: one track, 4/4, the tempo the record plays at, one note per pin
// (a sixteenth long, or shorter if the same tine plays again sooner). Swing and
// nudges are written as real timing.
// Import: every note-on in every track and channel. Times are rounded to the
// editor's quarter-step resolution. Pitches are fitted to the comb: the file is
// transposed by whatever interval lands the most notes exactly on comb pitches,
// and any remaining notes move to the nearest comb pitch.

import {
  emptySong, MAX_STEPS, normalize, songTicks, soundingNotes, STEPS_PER_BAR, TICKS_PER_STEP, type Song,
} from './songs';

/** MIDI ticks per quarter note in exported files. */
export const PPQ = 960;
const TICKS_PER_QUARTER = TICKS_PER_STEP * 4; // editor ticks per quarter note
const MIDI_PER_TICK = PPQ / TICKS_PER_QUARTER;
/** Editor ticks -> whole MIDI ticks (~0.8 ms at the default tempo). */
const toMidi = (ticks: number) => Math.round(ticks * MIDI_PER_TICK);
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const midiName = (m: number) => `${NAMES[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}`;

// ---------------------------------------------------------------- writing

function vlq(n: number): number[] {
  const out = [n & 0x7f];
  while ((n >>= 7)) out.unshift((n & 0x7f) | 0x80);
  return out;
}

const u32 = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
const u16 = (n: number) => [(n >>> 8) & 0xff, n & 0xff];
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0) & 0x7f);

/**
 * @param combMidis MIDI note number of each comb tine, low to high.
 * @param secondsPerStep How long one sixteenth lasts on the record.
 */
export function songToMidi(song: Song, combMidis: number[], secondsPerStep: number): Uint8Array {
  const notes = soundingNotes(song);
  const total = songTicks(song);
  const sixteenth = toMidi(TICKS_PER_STEP);

  type Ev = { at: number; order: number; bytes: number[] };
  const events: Ev[] = [];
  const name = ascii(song.name.normalize('NFKD').replace(/[^\x20-\x7e]/g, '')).slice(0, 120);
  events.push({ at: 0, order: 0, bytes: [0xff, 0x03, ...vlq(name.length), ...name] });
  const usPerQuarter = Math.round(secondsPerStep * 4 * 1e6);
  events.push({ at: 0, order: 0, bytes: [0xff, 0x51, 0x03, (usPerQuarter >> 16) & 0xff, (usPerQuarter >> 8) & 0xff, usPerQuarter & 0xff] });
  events.push({ at: 0, order: 0, bytes: [0xff, 0x58, 0x04, 0x04, 0x02, 0x18, 0x08] });

  for (const n of notes) {
    const key = combMidis[n.p];
    const start = toMidi(n.t);
    // Until the same tine sounds again (the record wraps), at most a sixteenth.
    const next = notes.find((m) => m.p === n.p && m.t > n.t) ?? notes.find((m) => m.p === n.p);
    const gap = next && next !== n ? toMidi((next.t - n.t + total) % total || total) : Infinity;
    const len = Math.max(1, Math.min(sixteenth, gap - 1, toMidi(total) - start));
    events.push({ at: start, order: 2, bytes: [0x90, key, 96] });
    events.push({ at: start + len, order: 1, bytes: [0x80, key, 0] });
  }
  // End the track at the end of the pattern so the clip keeps its length.
  const end = Math.max(toMidi(total), ...events.map((e) => e.at));
  events.push({ at: end, order: 3, bytes: [0xff, 0x2f, 0x00] });
  events.sort((a, b) => a.at - b.at || a.order - b.order);

  const track: number[] = [];
  let last = 0;
  for (const e of events) {
    track.push(...vlq(e.at - last), ...e.bytes);
    last = e.at;
  }
  return new Uint8Array([
    ...ascii('MThd'), ...u32(6), ...u16(0), ...u16(1), ...u16(PPQ),
    ...ascii('MTrk'), ...u32(track.length), ...track,
  ]);
}

// ---------------------------------------------------------------- reading

export interface ParsedMidi {
  ppq: number;
  /** Absolute MIDI tick, note number, channel. */
  notes: { tick: number; key: number; ch: number }[];
  /** Tick of the last end-of-track. */
  endTick: number;
  trackName: string | null;
  /** Microseconds per quarter note of the first tempo event, if any. */
  tempo: number | null;
}

export function parseMidi(bytes: Uint8Array): ParsedMidi {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = 0;
  const str = (n: number) => String.fromCharCode(...bytes.subarray(pos, pos + n));
  const need = (n: number) => {
    if (pos + n > bytes.length) throw new Error('The MIDI file is cut short.');
  };
  need(14);
  if (str(4) !== 'MThd') throw new Error('Not a MIDI file (no MThd header).');
  const hlen = v.getUint32(4);
  const ntrks = v.getUint16(10);
  const division = v.getUint16(12);
  if (division & 0x8000) throw new Error('MIDI files timed in SMPTE frames are not supported; export with bars and beats.');
  const ppq = division;
  pos = 8 + hlen;

  const out: ParsedMidi = { ppq, notes: [], endTick: 0, trackName: null, tempo: null };
  for (let tr = 0; tr < ntrks && pos + 8 <= bytes.length; tr++) {
    const id = str(4);
    const len = v.getUint32(pos + 4);
    pos += 8;
    const end = Math.min(bytes.length, pos + len);
    if (id !== 'MTrk') {
      pos = end;
      continue;
    }
    const readVlq = () => {
      let n = 0;
      for (let i = 0; i < 4; i++) {
        need(1);
        const b = bytes[pos++];
        n = (n << 7) | (b & 0x7f);
        if (!(b & 0x80)) return n;
      }
      return n;
    };
    let tick = 0;
    let status = 0;
    while (pos < end) {
      tick += readVlq();
      need(1);
      let b = bytes[pos];
      if (b & 0x80) {
        status = b;
        pos++;
      } else if (!status) {
        throw new Error('Corrupt MIDI track (data without a status byte).');
      }
      b = status;
      if (b === 0xff) {
        need(1);
        const type = bytes[pos++];
        const l = readVlq();
        need(l);
        if (type === 0x03 && out.trackName === null && l) out.trackName = str(l).trim() || null;
        if (type === 0x51 && l === 3 && out.tempo === null) out.tempo = (bytes[pos] << 16) | (bytes[pos + 1] << 8) | bytes[pos + 2];
        if (type === 0x2f) out.endTick = Math.max(out.endTick, tick);
        pos += l;
        status = 0;
      } else if (b === 0xf0 || b === 0xf7) {
        const l = readVlq();
        pos += l;
        status = 0;
      } else {
        const kind = b & 0xf0;
        const nData = kind === 0xc0 || kind === 0xd0 ? 1 : 2;
        need(nData);
        const d1 = bytes[pos], d2 = nData === 2 ? bytes[pos + 1] : 0;
        pos += nData;
        if (kind === 0x90 && d2 > 0) out.notes.push({ tick, key: d1, ch: b & 0x0f });
      }
    }
    pos = end;
  }
  return out;
}

export interface MidiImport {
  song: Song;
  /** Plain-language notes about what had to change. */
  report: string[];
}

/**
 * Turn a MIDI file into a song for the given comb (MIDI numbers low to high).
 * With `secondsPerRev`, the report also says how the record's fixed speed
 * changes the tempo (a whole song always plays in one turn).
 */
export function midiToSong(bytes: Uint8Array, fallbackName: string, combMidis: number[], secondsPerRev?: number): MidiImport {
  const m = parseMidi(bytes);
  if (!m.notes.length) throw new Error('The MIDI file has no notes.');
  const report: string[] = [];

  // Times: MIDI ticks -> editor ticks (quarter steps).
  const scale = TICKS_PER_QUARTER / m.ppq;
  let rounded = 0;
  const timed = m.notes.map((n) => {
    const exact = n.tick * scale;
    const t = Math.round(exact);
    if (Math.abs(exact - t) > 0.05) rounded++;
    return { t, key: n.key };
  });
  if (rounded) report.push(`${rounded} note${rounded > 1 ? 's' : ''} rounded to the nearest ¼ step.`);

  // Pitch: pick the transposition that lands the most notes on the comb.
  const comb = new Set(combMidis);
  let best = 0, bestScore = -1;
  for (let shift = -24; shift <= 24; shift++) {
    const score = timed.filter((n) => comb.has(n.key + shift)).length;
    if (score > bestScore || (score === bestScore && Math.abs(shift) < Math.abs(best))) {
      best = shift;
      bestScore = score;
    }
  }
  if (best) report.push(`Transposed ${best > 0 ? 'up' : 'down'} ${Math.abs(best)} semitone${Math.abs(best) > 1 ? 's' : ''} to fit the comb.`);
  const lo = combMidis[0], hi = combMidis[combMidis.length - 1];
  const moved = new Map<string, number>();
  const pitchIndex = (key: number): number => {
    let k = key + best;
    const exact = combMidis.indexOf(k);
    if (exact >= 0) return exact;
    while (k < lo) k += 12;
    while (k > hi) k -= 12;
    let idx = 0;
    combMidis.forEach((c, i) => {
      if (Math.abs(c - k) < Math.abs(combMidis[idx] - k)) idx = i;
    });
    const label = `${midiName(key + best)}→${midiName(combMidis[idx])}`;
    moved.set(label, (moved.get(label) ?? 0) + 1);
    return idx;
  };

  // Length: whole bars covering the notes (and the clip end), at most a full turn.
  const lastT = Math.max(...timed.map((n) => n.t), Math.round(m.endTick * scale) - 1);
  const steps = Math.ceil((lastT + 1) / TICKS_PER_STEP / STEPS_PER_BAR) * STEPS_PER_BAR;
  const length = Math.max(STEPS_PER_BAR, Math.min(MAX_STEPS, steps));
  const limit = length * TICKS_PER_STEP;
  const dropped = timed.filter((n) => n.t >= limit).length;
  if (dropped)
    report.push(`${dropped} note${dropped > 1 ? 's' : ''} after bar ${MAX_STEPS / STEPS_PER_BAR} left out: a record holds at most ${MAX_STEPS / STEPS_PER_BAR} bars per turn.`);

  // The record turns at a fixed speed, so the song's length sets its tempo.
  if (secondsPerRev) {
    const fileBpm = 60e6 / (m.tempo ?? 500000); // MIDI's default is 120 BPM
    // One sixteenth lasts secondsPerRev / length; a beat is four of them.
    const recordBpm = (15 * length) / secondsPerRev;
    const bars = length / STEPS_PER_BAR;
    const ratio = recordBpm / fileBpm;
    if (Math.abs(ratio - 1) > 0.03)
      report.push(
        `${bars} bar${bars > 1 ? 's' : ''} fill one ${Math.round(secondsPerRev)} s turn of the record, so it plays at about ` +
        `${Math.round(recordBpm)} BPM (the file is ${Math.round(fileBpm)} BPM, so ${ratio > 1 ? `${ratio.toFixed(1)}× faster` : `${(1 / ratio).toFixed(1)}× slower`}).`,
      );
  }

  const name = (m.trackName && !/^(track|midi|untitled)\b/i.test(m.trackName) ? m.trackName : fallbackName).slice(0, 60);
  const song = emptySong(name || 'Imported', length);
  song.notes = timed.filter((n) => n.t < limit).map((n) => ({ p: pitchIndex(n.key), t: n.t }));
  const before = song.notes.length;
  normalize(song);
  // The same tine twice within ⅛ step would be two pins touching on the disc: keep the first.
  const near = TICKS_PER_STEP / 8;
  const lastAt = new Map<number, number>();
  const kept = song.notes.filter((n) => {
    const prev = lastAt.get(n.p);
    if (prev !== undefined && n.t - prev < near) return false;
    lastAt.set(n.p, n.t);
    return true;
  });
  const nearDupes = song.notes.length - kept.length;
  song.notes = kept;
  if (moved.size) {
    const list = [...moved].map(([k, c]) => (c > 1 ? `${k} ×${c}` : k)).slice(0, 6).join(', ');
    const count = [...moved.values()].reduce((a, b) => a + b, 0);
    report.push(`${count} note${count > 1 ? 's' : ''} not on the comb moved to the nearest comb note (${list}${moved.size > 6 ? ', …' : ''}).`);
  }
  const merged = before - song.notes.length;
  if (merged)
    report.push(`${merged} repeated note${merged > 1 ? 's' : ''} merged${nearDupes ? ' (the same note again less than ⅛ step later; one pin plays them both)' : ''}.`);
  return { song, report };
}
