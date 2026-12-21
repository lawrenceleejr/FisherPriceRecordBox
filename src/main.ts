import './style.css';
import fontUrl from '@fontsource/nunito/files/nunito-latin-900-normal.woff?url';
import { parse as parseFont, type Font } from 'opentype.js';
import { INITIALS_MAX, labelRaise, layoutLabel, type LabelLayout } from './label';
import wasmUrl from 'manifold-3d/manifold.wasm?url';
import { audioTime, pluck, playLoop, setVoice, unlockAudio, VOICES, voiceId, type Playback } from './audio';
import { buildRecord, type MeshData } from './geometry';
import { PianoRoll, type Clip, type RollMode } from './pianoRoll';
import { Keyboard } from './keyboard';
import { applyOverrides, profileById, PROFILES, validateProfile, type Overrides, type Profile } from './profiles';
import { LAYOUTS, MIN_GAP_MM, sideStats, tooCloseNotes, type Layout, type RecordSpec, type SideSpec } from './record';
import { RecordView } from './recordView';
import {
  cloneSong, crowdedTimes, emptySong, formatSteps, fromFpr, fromLibraryFile, fromSongFile, hasOffGridNotes,
  isLegacyPreset, MAX_SIMULTANEOUS, newId, NOTE_NAMES, parseSteps, pinCount, positionLabel, presetSongs, resize,
  sameNotes, songTicks, soundingNotes, STEPS_PER_BEAT, STEPS_PER_REV, swingFromPercent, swingPercent, TICKS_PER_STEP, toFpr,
  toLibraryFile, toSongFile, type Note, type Song, type SongFile, type Swing,
} from './songs';
import { isTauri, pickFile, saveBytes, saveText } from './platform';
import { midiToSong, songToMidi } from './midi';
import { toBinaryStl } from './stl';

// ------------------------------------------------------------------ state

interface SideState { songId: string | null; repeats: number }
interface State {
  songs: Song[];
  editingId: string;
  sides: [SideState, SideState];
  profileId: string;
  overrides: Overrides;
  layout: Layout;
  bottomRecess: boolean;
  reverse: boolean;
  /** Raised song titles on the centre labels. */
  labels: boolean;
  /** Maker's initials on side A's label. */
  initials: string;
  /** Version of the defaults this state was saved with. */
  defaultsVersion?: number;
}

/** Bumped when a default changes in a way saved work should pick up once. */
const DEFAULTS_VERSION = 2;

const STORE_KEY = 'fp-record-box/v2';
const LEGACY_STORE_KEY = 'fp-record-box/v1';

// A song fills the whole revolution by default; short patterns repeat to fill it.
const defaultRepeats = (len: number) => Math.max(1, Math.round(STEPS_PER_REV / len));

function defaultState(): State {
  const songs = presetSongs();
  return {
    songs,
    editingId: songs[0].id,
    sides: [
      { songId: songs[0].id, repeats: defaultRepeats(songs[0].length) },
      { songId: songs[1].id, repeats: defaultRepeats(songs[1].length) },
    ],
    profileId: 'vintage',
    overrides: {},
    layout: 'one-piece',
    bottomRecess: false,
    reverse: false,
    labels: true,
    initials: 'LL',
    defaultsVersion: DEFAULTS_VERSION,
  };
}

function parseStored(raw: string): State {
  const s = JSON.parse(raw) as State & { songs: unknown };
  const songs = fromLibraryFile({ format: 'fp-record-box', version: 1, songs: s.songs });
  // Library files drop ids; restore them positionally.
  const ids = (s as unknown as { ids?: string[] }).ids ?? [];
  songs.forEach((song, i) => (song.id = ids[i] ?? song.id));
  const st: State = { ...defaultState(), ...s, songs };
  if (!songs.some((x) => x.id === st.editingId)) st.editingId = songs[0]?.id;
  // Work saved before one-piece became the default, still on the old default (halves), moves over once.
  if ((s.defaultsVersion ?? 1) < 2 && s.layout === 'halves') st.layout = 'one-piece';
  st.defaultsVersion = DEFAULTS_VERSION;
  return st;
}

/**
 * Upgrade work saved by the first release (one step per beat, short loops):
 * start from the new full-length presets, keep every song the user made or
 * changed, and keep their player and print settings.
 */
function migrateV1(raw: string): State {
  const old = parseStored(raw);
  const fresh = defaultState();
  const kept = old.songs.filter((x) => !isLegacyPreset(x));
  const st: State = {
    ...fresh,
    songs: [...fresh.songs, ...kept],
    profileId: old.profileId,
    overrides: old.overrides,
    layout: old.layout,
    bottomRecess: old.bottomRecess,
    reverse: old.reverse,
  };
  old.sides.forEach((side, i) => {
    if (kept.some((x) => x.id === side.songId)) st.sides[i] = side;
  });
  if (kept.some((x) => x.id === old.editingId)) st.editingId = old.editingId;
  return st;
}

function load(): State {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) {
      const st = parseStored(raw);
      return st.songs.length ? st : defaultState();
    }
    const v1 = localStorage.getItem(LEGACY_STORE_KEY);
    return v1 ? migrateV1(v1) : defaultState();
  } catch {
    return defaultState();
  }
}

let state = load();

function save(): void {
  try {
    const lib = toLibraryFile(state.songs);
    localStorage.setItem(
      STORE_KEY,
      JSON.stringify({ ...state, songs: lib.songs, ids: state.songs.map((s) => s.id) }),
    );
  } catch {
    /* storage unavailable: keep working in memory */
  }
}

const songById = (id: string | null) => state.songs.find((s) => s.id === id) ?? null;
const editing = () => songById(state.editingId)!;
const profile = (): Profile => applyOverrides(profileById(state.profileId), state.overrides);
// Centre-label lettering, laid out once the font has loaded (cached per title and label size).
let labelFont: Font | null = null;
const labelCache = new Map<string, LabelLayout>();
function labelFor(i: number): LabelLayout | null {
  if (!labelFont || !state.labels) return null;
  const p = profile();
  const name = songById(state.sides[i].songId)?.name ?? '';
  const initials = i === 0 ? state.initials : '';
  const key = JSON.stringify([name, i, initials, p.centerHoleD, p.driveHoleD, p.driveHoleOffset, p.recessD]);
  let layout = labelCache.get(key);
  if (!layout) {
    layout = layoutLabel(labelFont, name, i ? 'B' : 'A', p, initials);
    labelCache.set(key, layout);
  }
  return layout;
}
fetch(fontUrl)
  .then((r) => r.arrayBuffer())
  .then((buf) => {
    labelFont = parseFont(buf);
    invalidate();
    renderRecord();
  })
  .catch(() => { /* labels are optional: records still build without them */ });

const sideSpec = (i: number): SideSpec => ({
  song: songById(state.sides[i].songId),
  repeats: state.sides[i].repeats,
  label: labelFor(i)?.contours,
});

function recordSpec(): RecordSpec {
  return {
    profile: profile(),
    layout: state.layout,
    sides: [sideSpec(0), sideSpec(1)],
    bottomRecess: state.bottomRecess,
    reverse: state.reverse,
    segments: 360,
  };
}

// ------------------------------------------------------------------ dom

const $ = <T extends HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector(sel) as T;
const songSelect = $<HTMLSelectElement>('#song-select');
const songName = $<HTMLInputElement>('#song-name');
const songLength = $<HTMLInputElement>('#song-length');
const songText = $<HTMLTextAreaElement>('#song-text');
const textError = $<HTMLSpanElement>('#text-error');
const playSongBtn = $<HTMLButtonElement>('#play-song');
const sideEls = [...document.querySelectorAll<HTMLElement>('.side')];
const recordViews = sideEls.map((f) => new RecordView($('.record-host', f)));
const buildStatus = $<HTMLSpanElement>('#build-status');

const roll = new PianoRoll($('#roll-host'), {
  onChange: () => {
    songText.value = formatSteps(editing());
    renderRollWarning();
    invalidate();
    renderRecord();
    save();
  },
  onNote: (n) => pluck(profile().notes[n].midi),
  onBegin: () => checkpoint(),
  onSelect: (sel) => renderSelectionBar(sel),
  onCursor: () => renderSelectionBar(),
  tooClose: (song) => tooCloseNotes(profile(), { song, repeats: repeatsFor(song) }),
});

// Piano-roll tools: Draw, Select, and (touch screens) Scroll.
const MODE_KEY = 'fp-record-box/roll-mode';
const rollHow = $('#roll-how');
const isTouch = () => window.matchMedia?.('(pointer: coarse)').matches ?? false;
function setRollMode(mode: RollMode): void {
  if (mode === 'tap' && !isTouch()) mode = 'paint';
  roll.setMode(mode);
  document.querySelectorAll<HTMLInputElement>('input[name=roll-mode]').forEach((r) => (r.checked = r.value === mode));
  const touch = isTouch();
  const where = touch ? 'with the buttons at the bottom' : 'with the bar above or the arrow keys';
  rollHow.textContent =
    mode === 'select'
      ? (touch
          ? 'Drag over empty space to select pins with a box; tap pins to add or remove them; double-tap an empty cell to add a pin. '
          : 'Drag over empty space to select pins with a box (Shift adds to the selection); click empty space to deselect; double-click an empty cell to add a pin. ') +
        `Drag selected pins to move them all, or nudge them ${where}.`
      : mode === 'tap'
        ? 'Swipe to scroll. Tap an empty cell to add a pin; tap pins to select them, then nudge or delete them with the buttons at the bottom. Drag the strip above to jump; pinch or use − / + to zoom.'
        : touch
          ? 'Drag across empty cells to add pins; drag a pin to move it. Use Select for a selection box, Scroll to move around.'
          : 'Click an empty cell to add a pin (drag to add more). Click a pin to select it, Shift-click to add to the selection, ' +
            'Shift-drag to box-select (or use Select, V), drag to move. Double-click or right-click a pin to delete it.';
}
try {
  const saved = localStorage.getItem(MODE_KEY);
  setRollMode(saved === 'tap' || saved === 'paint' || saved === 'select' ? saved : roll.mode);
} catch {
  setRollMode(roll.mode);
}
// B: Draw, V: Select (as in many DAWs), unless typing.
document.addEventListener('keydown', (e) => {
  const t = e.target;
  if (e.ctrlKey || e.metaKey || e.altKey || t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement) return;
  const mode = e.key === 'b' || e.key === 'B' ? 'paint' : e.key === 'v' || e.key === 'V' ? 'select' : null;
  if (!mode) return;
  setRollMode(mode);
  try { localStorage.setItem(MODE_KEY, mode); } catch { /* ignore */ }
});
document.querySelectorAll<HTMLInputElement>('input[name=roll-mode]').forEach((r) => {
  r.onchange = () => {
    setRollMode(r.value as RollMode);
    try { localStorage.setItem(MODE_KEY, r.value); } catch { /* ignore */ }
  };
});

// ------------------------------------------------------------------ playback

// Phones only let audio start inside a tap; unlock on the first one anywhere.
// pointerup counts as a tap for audio on iOS, so the very first key press after
// returning to the page is heard too.
for (const type of ['touchend', 'pointerup', 'click', 'keydown'] as const)
  document.addEventListener(type, () => unlockAudio(), { capture: true, passive: true });
// Leaving the page (switching app, locking the phone) stops playback; iOS
// suspends audio then, and the sound restarts on the next tap.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) stopPlayback();
});

let playback: Playback | null = null;
let playingWhat: string | null = null;

function stopPlayback(): void {
  playback?.stop();
  playback = null;
  playingWhat = null;
  playSongBtn.textContent = 'Play';
  sideEls.forEach((f) => ($('.side-play', f).textContent = 'Play'));
}

/** Seconds per step for a song: from the side it is on, else a 64-step revolution. */
function stepSeconds(song: Song): number {
  const p = profile();
  const side = state.sides.find((s) => s.songId === song.id);
  const repeats = side ? side.repeats : defaultRepeats(song.length);
  return p.secondsPerRev / (song.length * repeats);
}

function play(what: string, song: Song, sideIndex: number | null): void {
  const wasSame = playingWhat === what;
  stopPlayback();
  if (wasSame) return;
  const p = profile();
  const repeats = sideIndex === null ? 1 : state.sides[sideIndex].repeats;
  const secs = sideIndex === null ? stepSeconds(song) : p.secondsPerRev / (song.length * repeats);
  const events = soundingNotes(song).map((n) => ({ tick: n.t, midi: p.notes[n.p].midi }));
  // The editor plays from the cursor; a record side plays from the start of the turn.
  const from = sideIndex === null && song.id === state.editingId ? roll.cursor : 0;
  playback = playLoop(events, songTicks(song), secs / TICKS_PER_STEP, (t) => {
    if (t < 0) {
      roll.setPlayhead(-1);
      recordViews.forEach((v) => v.setPosition(-1, state.reverse));
      return;
    }
    if (song.id === state.editingId) roll.setPlayhead(t);
  }, from);
  // The record angle advances continuously regardless of the pattern loop.
  if (sideIndex !== null) {
    const t0 = performance.now();
    const view = recordViews[sideIndex];
    const tick = () => {
      if (playingWhat !== what) return view.setPosition(-1, state.reverse);
      const frac = (((performance.now() - t0) / 1000 - 0.05) / p.secondsPerRev) % 1;
      view.setPosition(Math.max(0, frac), state.reverse);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
  playingWhat = what;
  if (sideIndex === null) playSongBtn.textContent = 'Stop';
  else $('.side-play', sideEls[sideIndex]).textContent = 'Stop';
}

playSongBtn.onclick = () => play('editor', editing(), null);

// Sound for the preview: defaults to Soft (rounded, with a little tin); remembered per device.
// v2: the default changed to Soft, so earlier choices are not carried over.
const SOUND_KEY = 'fp-record-box/sound/v2';
const soundSelect = $<HTMLSelectElement>('#sound');
soundSelect.replaceChildren(...VOICES.map((v) => new Option(v.label, v.id)));
try { setVoice(localStorage.getItem(SOUND_KEY) ?? VOICES[0].id); } catch { /* storage unavailable */ }
soundSelect.value = voiceId();
soundSelect.onchange = () => {
  setVoice(soundSelect.value);
  try { localStorage.setItem(SOUND_KEY, voiceId()); } catch { /* ignore */ }
  // A quick taste of the new sound, unless a song is already playing in it.
  if (!playback) {
    const notes = profile().notes;
    const t0 = audioTime() + 0.03;
    [7, 9, 11, 14].forEach((n, i) => pluck(notes[n].midi, t0 + i * 0.12));
  }
};
document.addEventListener('keydown', (e) => {
  if (e.code === 'Space' && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement)) {
    e.preventDefault();
    play('editor', editing(), null);
  }
});

// ------------------------------------------------------------------ undo / redo
//
// Snapshots of the songs and side choices. checkpoint() is called just before
// any change, so one drag in the piano roll is one undo step.

interface Snapshot { songs: string; editingId: string; sides: string }
const undoStack: Snapshot[] = [];
const redoStack: Snapshot[] = [];
const HISTORY_LIMIT = 200;
const undoBtn = $<HTMLButtonElement>('#undo');
const redoBtn = $<HTMLButtonElement>('#redo');

const snapshot = (): Snapshot => ({
  songs: JSON.stringify(state.songs),
  editingId: state.editingId,
  sides: JSON.stringify(state.sides),
});

function checkpoint(): void {
  undoStack.push(snapshot());
  if (undoStack.length > HISTORY_LIMIT) undoStack.shift();
  redoStack.length = 0;
  renderHistoryButtons();
}

function restore(snap: Snapshot): void {
  stopPlayback();
  state.songs = JSON.parse(snap.songs) as Song[];
  state.editingId = snap.editingId;
  state.sides = JSON.parse(snap.sides) as State['sides'];
  invalidate();
  renderAll();
}

function undo(): void {
  const snap = undoStack.pop();
  if (!snap) return;
  redoStack.push(snapshot());
  restore(snap);
}

function redo(): void {
  const snap = redoStack.pop();
  if (!snap) return;
  undoStack.push(snapshot());
  restore(snap);
}

function renderHistoryButtons(): void {
  undoBtn.disabled = !undoStack.length;
  redoBtn.disabled = !redoStack.length;
}

undoBtn.onclick = undo;
redoBtn.onclick = redo;
document.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
  // Let text fields keep their own undo.
  const t = e.target;
  if (t instanceof HTMLTextAreaElement || (t instanceof HTMLInputElement && t.type === 'text')) return;
  const k = e.key.toLowerCase();
  if (k === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
  else if ((k === 'z' && e.shiftKey) || k === 'y') { e.preventDefault(); redo(); }
});

// ------------------------------------------------------------------ melody editor

function songOptions(select: HTMLSelectElement, selected: string | null, allowNone: boolean): void {
  select.replaceChildren();
  if (allowNone) select.append(new Option('— blank —', ''));
  for (const s of state.songs) select.append(new Option(s.name, s.id));
  select.value = selected ?? '';
}

function chordText(notes: number[]): string {
  return notes.map((n) => NOTE_NAMES[n]).reverse().join('+');
}

function crowdSummary(song: Song): string | null {
  const crowded = crowdedTimes(song);
  if (!crowded.length) return null;
  const list = crowded.slice(0, 4).map((c) => `${positionLabel(c.t)} (${chordText(c.notes)})`).join(', ');
  const more = crowded.length > 4 ? ` and ${crowded.length - 4} more` : '';
  return `${list}${more}`;
}

/** How many times a song repeats per turn: from the side it is on, else the default. */
function repeatsFor(song: Song): number {
  return state.sides.find((x) => x.songId === song.id)?.repeats ?? defaultRepeats(song.length);
}

function renderRollWarning(): void {
  const s = editing();
  const summary = crowdSummary(s);
  const tight = tooCloseNotes(profile(), { song: s, repeats: repeatsFor(s) }).size;
  const lines: string[] = [];
  if (summary)
    lines.push(`More than ${MAX_SIMULTANEOUS} notes at once at ${summary}. The player seems to sound only ` +
      `${MAX_SIMULTANEOUS} tines together: select one of them and nudge it at least ⅛ step (¼ is safer) for a quick strum.`);
  if (tight)
    lines.push(`${tight} pin${tight > 1 ? 's' : ''} (amber) come${tight > 1 ? '' : 's'} so soon after the same note that ` +
      `the two pins all but touch on the disc and will sound as one. At this song length a step is very short on the ` +
      `record; delete or move ${tight > 1 ? 'them' : 'it'}, or shorten the song.`);
  $('#roll-warning').textContent = lines.join(' ');
}

function renderEditor(): void {
  const s = editing();
  songOptions(songSelect, s.id, false);
  songName.value = s.name;
  songLength.value = String(s.length);
  renderSongTime();
  songText.value = formatSteps(s);
  textError.textContent = '';
  renderSwing(s);
  roll.setSong(s);
  renderRollWarning();
}

function replaceSong(next: Song): void {
  state.songs = state.songs.map((s) => (s.id === next.id ? next : s));
}

songSelect.onchange = () => {
  stopPlayback();
  melodyStatus.textContent = '';
  state.editingId = songSelect.value;
  renderEditor();
  save();
};
// A rename is one undo step per visit to the field.
let renameCheckpointed = false;
songName.onfocus = () => (renameCheckpointed = false);
songName.oninput = () => {
  if (!renameCheckpointed) {
    checkpoint();
    renameCheckpointed = true;
  }
  editing().name = songName.value || 'Untitled';
  [...songSelect.options].find((o) => o.value === state.editingId)!.text = editing().name;
  renderRecord();
  save();
};
songLength.onchange = () => {
  const n = parseInt(songLength.value, 10);
  if (!Number.isFinite(n)) return;
  stopPlayback();
  checkpoint();
  const next = resize(editing(), n);
  replaceSong(next);
  renderEditor();
  invalidate();
  renderRecord();
  save();
};
$<HTMLButtonElement>('#new-song').onclick = () => {
  checkpoint();
  const s = emptySong(`Song ${state.songs.length + 1}`, STEPS_PER_REV);
  state.songs.push(s);
  state.editingId = s.id;
  renderAll();
};
$<HTMLButtonElement>('#dup-song').onclick = () => {
  checkpoint();
  const src = editing();
  const s = cloneSong(src, { id: newId(), name: `${src.name} (copy)` });
  state.songs.splice(state.songs.indexOf(src) + 1, 0, s);
  state.editingId = s.id;
  renderAll();
};
$<HTMLButtonElement>('#clear-song').onclick = () => {
  const s = editing();
  if (!pinCount(s)) return;
  checkpoint();
  s.notes = [];
  invalidate();
  renderAll();
};
$<HTMLButtonElement>('#del-song').onclick = () => {
  const s = editing();
  if (state.songs.length === 1) return alert('Keep at least one song.');
  stopPlayback();
  checkpoint();
  state.songs = state.songs.filter((x) => x !== s);
  state.sides.forEach((side) => {
    if (side.songId === s.id) side.songId = null;
  });
  state.editingId = state.songs[0].id;
  invalidate();
  renderAll();
};
$<HTMLButtonElement>('#apply-text').onclick = () => {
  try {
    const parsed = parseSteps(editing().name, songText.value);
    checkpoint();
    replaceSong({ ...parsed, id: state.editingId, swing: editing().swing });
    invalidate();
    renderAll();
  } catch (err) {
    textError.textContent = (err as Error).message;
  }
};
const melodyStatus = $('#melody-status');

/** Import a song file: MIDI, .fpr or a Record Box .json library. */
async function importFile(f: File): Promise<void> {
  const lower = f.name.toLowerCase();
  const base = f.name.replace(/\.[^.]+$/, '');
  try {
    let imported: Song[];
    let report: string[] = [];
    if (/\.(mid|midi|smf|kar)$/.test(lower)) {
      const r = midiToSong(new Uint8Array(await f.arrayBuffer()), base, profile().notes.map((n) => n.midi), profile().secondsPerRev);
      imported = [r.song];
      report = r.report;
    } else if (lower.endsWith('.json')) {
      imported = fromLibraryFile(JSON.parse(await f.text()));
    } else {
      imported = [fromFpr(await f.text(), base)];
    }
    stopPlayback();
    checkpoint();
    state.songs.push(...imported);
    state.editingId = imported[0].id;
    invalidate();
    renderAll();
    const what = imported.length > 1 ? `${imported.length} songs` : `“${imported[0].name}”`;
    melodyStatus.textContent = `Imported ${what}. ${report.join(' ')}`.trim();
  } catch (err) {
    melodyStatus.textContent = '';
    alert(`Could not import ${f.name}: ${(err as Error).message}`);
  }
}

$<HTMLButtonElement>('#import-song').onclick = async () => {
  const f = await pickFile('.mid,.midi,.json,.fpr,.txt');
  if (f) await importFile(f);
};

// Drop a file anywhere on the page to import it.
document.addEventListener('dragover', (e) => {
  if (![...(e.dataTransfer?.types ?? [])].includes('Files')) return;
  e.preventDefault();
  document.body.classList.add('dropping');
});
document.addEventListener('dragleave', (e) => {
  if (!e.relatedTarget) document.body.classList.remove('dropping');
});
document.addEventListener('drop', (e) => {
  document.body.classList.remove('dropping');
  const f = e.dataTransfer?.files?.[0];
  if (!f) return;
  e.preventDefault();
  void importFile(f);
});

const exportMenu = $<HTMLDetailsElement>('#export-menu');
const songMenu = $<HTMLDetailsElement>('#song-menu');
const closeExportMenu = () => {
  exportMenu.open = false;
  songMenu.open = false;
};
document.addEventListener('click', (e) => {
  for (const m of [exportMenu, songMenu]) if (m.open && !m.contains(e.target as Node)) m.open = false;
});
// Song actions close the phone menu once chosen.
$('#song-menu-items').addEventListener('click', (e) => {
  if ((e.target as HTMLElement).closest('button')) songMenu.open = false;
});
$<HTMLButtonElement>('#export-midi').onclick = async () => {
  closeExportMenu();
  const s = editing();
  await saveBytes(`${s.name}.mid`, songToMidi(s, profile().notes.map((n) => n.midi), stepSeconds(s)), 'audio/midi');
};
$<HTMLButtonElement>('#export-fpr').onclick = async () => {
  closeExportMenu();
  const s = editing();
  if (hasOffGridNotes(s) && !confirm('.fpr files only hold whole steps, so swing and nudged notes will be rounded to the nearest step. Continue?')) return;
  await saveText(`${s.name}.fpr`, toFpr(s));
};
$<HTMLButtonElement>('#export-json').onclick = async () => {
  closeExportMenu();
  await saveText('record-box-songs.json', JSON.stringify(toLibraryFile(state.songs), null, 1), 'application/json');
};

// ------------------------------------------------------------------ selection & nudging

const selInfo = $('#sel-info');
const selButtons = [...document.querySelectorAll<HTMLButtonElement>('#sel-bar button[data-step], #sel-bar button[data-dp], #sel-snap, #sel-delete, #sel-none, #sel-copy, #sel-cut')];

/** Copied pins, kept across songs for this visit. */
let clipboard: Clip | null = null;

function renderSelectionBar(sel: Note[] = roll.selected()): void {
  selButtons.forEach((b) => (b.disabled = !sel.length));
  $<HTMLButtonElement>('#sel-paste').disabled = !clipboard;
  // On phones the dock shows these controls while pins are selected or there is something to paste.
  $('#dock').classList.toggle('has-sel', sel.length > 0 || !!clipboard);
  $('#dock').classList.toggle('has-pins', sel.length > 0);
  if (!sel.length) {
    selInfo.textContent = `Cursor at ${positionLabel(roll.cursor)}`;
    return;
  }
  const s = editing();
  const sounding = (n: Note) => soundingNotes({ ...s, notes: [n] })[0].t;
  if (sel.length === 1) {
    const n = sel[0];
    const t = sounding(n);
    // Off the grid: say how far, in milliseconds at the record's speed.
    const off = t % TICKS_PER_STEP;
    const ms = off ? Math.round((off / TICKS_PER_STEP) * stepSeconds(s) * 1000) : 0;
    selInfo.textContent = `${NOTE_NAMES[n.p]} at ${positionLabel(t)}${off ? ` (${ms} ms late)` : ''}`;
  } else {
    selInfo.textContent = `${sel.length} pins selected`;
  }
  $<HTMLButtonElement>('#sel-snap').disabled = !sel.some((n) => n.t % TICKS_PER_STEP);
}

/** Nudge sizes in ticks. */
const FINE = TICKS_PER_STEP / 32;
const FINEST = TICKS_PER_STEP / 128;
document.querySelectorAll<HTMLButtonElement>('#sel-bar button[data-step], #sel-bar button[data-dp]').forEach((b) => {
  b.onclick = () =>
    roll.moveSelection(Math.round(Number(b.dataset.step ?? 0) * TICKS_PER_STEP), Number(b.dataset.dp ?? 0));
});
$<HTMLButtonElement>('#sel-snap').onclick = () => roll.snapSelection();
$<HTMLButtonElement>('#sel-delete').onclick = () => roll.deleteSelection();
$<HTMLButtonElement>('#sel-all').onclick = () => roll.selectAll();
$<HTMLButtonElement>('#sel-none').onclick = () => roll.clearSelection();

function copyPins(cut: boolean): void {
  const clip = cut ? roll.cut() : roll.copy();
  if (!clip) return;
  clipboard = clip;
  const beats = clip.span / (TICKS_PER_STEP * STEPS_PER_BEAT);
  melodyStatus.textContent = `${cut ? 'Cut' : 'Copied'} ${clip.notes.length} pin${clip.notes.length > 1 ? 's' : ''} (${beats} beat${beats > 1 ? 's' : ''}). Place the cursor on the ruler and paste.`;
  renderSelectionBar();
}
function pastePins(): void {
  if (!clipboard) return;
  roll.paste(clipboard);
  melodyStatus.textContent = `Pasted; the cursor moved on to ${positionLabel(roll.cursor)}, so paste again to continue.`;
}
$<HTMLButtonElement>('#sel-copy').onclick = () => copyPins(false);
$<HTMLButtonElement>('#sel-cut').onclick = () => copyPins(true);
$<HTMLButtonElement>('#sel-paste').onclick = pastePins;
const snapSelect = $<HTMLSelectElement>('#snap');
// "off" (0) drags freely, one tick at a time.
snapSelect.onchange = () => (roll.snap = Math.max(1, Math.round(Number(snapSelect.value) * TICKS_PER_STEP)));

document.addEventListener('keydown', (e) => {
  const t = e.target;
  if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
    e.preventDefault();
    roll.selectAll();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && !e.altKey) {
    const k = e.key.toLowerCase();
    const has = roll.selected().length > 0;
    if (k === 'c' && has) copyPins(false);
    else if (k === 'x' && has) copyPins(true);
    else if (k === 'v' && clipboard) pastePins();
    else if (k === 'd' && has) roll.duplicate();
    else return;
    e.preventDefault();
    return;
  }
  if (e.key === 'Home') {
    e.preventDefault();
    roll.setCursor(0);
    return;
  }
  if (!roll.selected().length) return;
  const sign = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
  // ← → a step; Shift ¼; Alt/Option 1/32; Alt/Option+Shift 1/128.
  const size = e.altKey ? (e.shiftKey ? FINEST : FINE) : e.shiftKey ? TICKS_PER_STEP / 4 : TICKS_PER_STEP;
  if (sign) roll.moveSelection(sign * size, 0);
  else if (e.key === 'ArrowUp') roll.moveSelection(0, 1);
  else if (e.key === 'ArrowDown') roll.moveSelection(0, -1);
  else if (e.key === 'Delete' || e.key === 'Backspace') roll.deleteSelection();
  else if (e.key === 'Escape') roll.clearSelection();
  else return;
  e.preventDefault();
});

// ------------------------------------------------------------------ swing
//
// A continuous slider: the share of each long–short pair the first note gets.
// Dragging it is one undo step; the roll, the drawings and the sound follow live.

const swingSlider = $<HTMLInputElement>('#swing');
const swingValue = $<HTMLOutputElement>('#swing-value');
const swingUnit = $<HTMLSelectElement>('#swing-unit');

function showSwingValue(pct: number): void {
  swingValue.textContent = pct <= 50.01 ? 'Straight' : `${(Math.round(pct * 2) / 2).toFixed(pct % 1 ? 1 : 0)}%`;
}

function renderSwing(s: Song): void {
  swingUnit.value = String(s.swing?.unit ?? 8);
  const pct = swingPercent(s.swing);
  swingSlider.value = String(pct);
  showSwingValue(pct);
}

let swingCheckpointed = false;
function applySwing(): void {
  const s = editing();
  const unit = Number(swingUnit.value) as Swing['unit'];
  const pct = Number(swingSlider.value);
  if (!swingCheckpointed) {
    checkpoint();
    swingCheckpointed = true;
  }
  s.swing = swingFromPercent(unit, pct);
  showSwingValue(pct);
  roll.setSong(s);
  invalidate();
  renderRecord();
}
swingSlider.oninput = applySwing;
swingSlider.onchange = () => {
  swingCheckpointed = false;
  renderEditor();
  save();
};
swingUnit.onchange = () => {
  if (Number(swingSlider.value) > 50) applySwing();
  swingCheckpointed = false;
  save();
};

// ------------------------------------------------------------------ record

sideEls.forEach((fig, i) => {
  const sel = $<HTMLSelectElement>('.side-song', fig);
  const reps = $<HTMLInputElement>('.side-repeats', fig);
  sel.onchange = () => {
    stopPlayback();
    checkpoint();
    const song = songById(sel.value || null);
    state.sides[i] = { songId: song?.id ?? null, repeats: song ? defaultRepeats(song.length) : 1 };
    invalidate();
    renderRecord();
    save();
  };
  reps.onchange = () => {
    const n = parseInt(reps.value, 10);
    if (!Number.isFinite(n) || n < 1) return;
    stopPlayback();
    checkpoint();
    state.sides[i].repeats = Math.min(16, n);
    invalidate();
    renderRecord();
    save();
  };
  $<HTMLButtonElement>('.side-play', fig).onclick = () => {
    const song = songById(state.sides[i].songId);
    if (song) play(`side${i}`, song, i);
  };
});

const fmt = (x: number, d = 1) => x.toFixed(d);

const fmtSecs = (s: number) =>
  s >= 60 ? `${Math.floor(s / 60)} min${Math.round(s % 60) ? ` ${Math.round(s % 60)} s` : ''}` : `${+s.toFixed(1)} s`;

/** Time on the record: one turn per side. */
function renderRecordTime(): void {
  const p = profile();
  const sides = state.layout === 'single' ? 1 : 2;
  const el = $('#record-time');
  el.replaceChildren(
    document.createTextNode(
      sides === 2
        ? `Each side plays ${fmtSecs(p.secondsPerRev)} (one turn of the record): ${fmtSecs(p.secondsPerRev * 2)} in all.`
        : `This single-sided record plays ${fmtSecs(p.secondsPerRev)} (one turn).`,
    ),
    Object.assign(document.createElement('span'), {
      className: 'hint',
      textContent:
        `A song always takes exactly one turn, so a longer song plays faster: 8 bars ≈ ${Math.round((15 * 128) / p.secondsPerRev)} BPM, ` +
        `16 bars ≈ ${Math.round((15 * 256) / p.secondsPerRev)} BPM. ` +
        'The turn time is an estimate for the vintage player; set Seconds per revolution under Dimensions if yours differs.',
    }),
  );
}

/** How long the song being edited lasts on the record. */
function renderSongTime(): void {
  const s = editing();
  const secs = profile().secondsPerRev / repeatsFor(s);
  const bpm = Math.round((15 * s.length * repeatsFor(s)) / profile().secondsPerRev);
  $('#song-time').textContent = `= ${fmtSecs(secs)} on the record, ${bpm} BPM`;
}

function renderRecord(): void {
  renderRecordTime();
  renderSongTime();
  const p = profile();
  const single = state.layout === 'single';
  sideEls.forEach((fig, i) => {
    const side = sideSpec(i);
    const st = state.sides[i];
    songOptions($('.side-song', fig), st.songId, true);
    $<HTMLInputElement>('.side-repeats', fig).value = String(st.repeats);
    const disabled = single && i === 1;
    fig.classList.toggle('disabled', disabled);
    $<HTMLSelectElement>('.side-song', fig).disabled = disabled;
    const title = `${i ? 'B' : 'A'} · ${side.song?.name ?? 'blank'}`;
    recordViews[i].draw(p, disabled ? { song: null, repeats: 1 } : side, disabled ? 'B · flat back' : title, state.reverse);
    const stats = sideStats(p, side);
    const out = $<HTMLParagraphElement>('.stats', fig);
    if (!stats || disabled) {
      out.textContent = disabled ? 'Single-sided record: the back is flat.' : 'No song: grooves only, silent.';
      return;
    }
    const tight = stats.tightestNote >= 0
      ? ` Closest repeated note: ${fmt(stats.tightestGap)} mm (${NOTE_NAMES[stats.tightestNote]}).`
      : '';
    out.textContent =
      `${stats.pins} pins on ${stats.steps} steps. ` +
      `${Math.round(60 / (stats.secondsPerStep * STEPS_PER_BEAT))} quarter notes per minute (${fmt(stats.secondsPerStep, 2)} s per 16th); ` +
      `the tune ${st.repeats > 1 ? `loops every ${fmt(stats.secondsPerLoop)} s` : `takes one ${fmt(stats.secondsPerLoop)} s turn`}.` + tight;
  });
  renderWarnings();
}

// ------------------------------------------------------------------ player & print

function renderPrintOptions(): void {
  const profHost = $('#profiles');
  profHost.replaceChildren(
    ...PROFILES.map((pr) => {
      const l = document.createElement('label');
      l.className = 'radio';
      const r = Object.assign(document.createElement('input'), {
        type: 'radio', name: 'profile', value: pr.id, checked: pr.id === state.profileId,
      });
      r.onchange = () => {
        state.profileId = pr.id;
        state.overrides = {};
        invalidate();
        renderAll();
      };
      l.append(r, ` ${pr.label}`);
      return l;
    }),
  );
  $('#profile-summary').textContent = profileById(state.profileId).summary;

  const layHost = $('#layouts');
  layHost.replaceChildren(
    ...LAYOUTS.map((lay) => {
      const l = document.createElement('label');
      l.className = 'radio';
      const r = Object.assign(document.createElement('input'), {
        type: 'radio', name: 'layout', value: lay.id, checked: lay.id === state.layout,
      });
      r.onchange = () => {
        state.layout = lay.id;
        invalidate();
        renderAll();
      };
      l.append(r, ` ${lay.label}`);
      return l;
    }),
  );
  $('#layout-detail').textContent = LAYOUTS.find((l) => l.id === state.layout)!.detail;
  const br = $<HTMLInputElement>('#bottom-recess');
  br.checked = state.bottomRecess;
  br.disabled = state.layout === 'halves';
  br.parentElement!.classList.toggle('disabled', br.disabled);
  $<HTMLInputElement>('#reverse').checked = state.reverse;
  $<HTMLInputElement>('#labels').checked = state.labels;
  $<HTMLInputElement>('#initials').value = state.initials;
  $<HTMLInputElement>('#initials').disabled = !state.labels;
  renderDims();
}

$<HTMLInputElement>('#bottom-recess').onchange = (e) => {
  state.bottomRecess = (e.target as HTMLInputElement).checked;
  invalidate();
  renderWarnings();
  save();
};
$<HTMLInputElement>('#labels').onchange = (e) => {
  state.labels = (e.target as HTMLInputElement).checked;
  $<HTMLInputElement>('#initials').disabled = !state.labels;
  invalidate();
  renderRecord();
  save();
};
$<HTMLInputElement>('#initials').oninput = (e) => {
  state.initials = (e.target as HTMLInputElement).value.slice(0, INITIALS_MAX);
  invalidate();
  renderRecord();
  save();
};
$<HTMLInputElement>('#reverse').onchange = (e) => {
  state.reverse = (e.target as HTMLInputElement).checked;
  invalidate();
  renderRecord();
  save();
};

const DIMS: { key: keyof Overrides; label: string; unit: string; inch?: boolean; scale?: number }[] = [
  { key: 'diameter', label: 'Record diameter', unit: 'mm', inch: true },
  { key: 'thickness', label: 'Thickness', unit: 'mm', inch: true },
  { key: 'centerHoleD', label: 'Centre hole Ø', unit: 'mm' },
  { key: 'driveHoleD', label: 'Drive hole Ø', unit: 'mm' },
  { key: 'driveHoleOffset', label: 'Drive hole distance from centre', unit: 'mm' },
  { key: 'recessD', label: 'Centre label recess Ø', unit: 'mm' },
  { key: 'recessDepth', label: 'Label recess depth', unit: 'mm' },
  { key: 'grooveDepth', label: 'Groove depth', unit: 'mm' },
  { key: 'pinWidth', label: 'Pin width', unit: 'mm' },
  { key: 'trackScale', label: 'Track radius scale', unit: '%', scale: 100 },
  { key: 'secondsPerRev', label: 'Seconds per revolution (preview tempo)', unit: 's' },
];

function renderDims(): void {
  const base = profileById(state.profileId);
  const host = $('#dim-fields');
  host.replaceChildren(
    ...DIMS.map((d) => {
      const scale = d.scale ?? 1;
      const baseVal = d.key === 'trackScale' ? 1 : (base[d.key as keyof Profile] as number);
      const l = document.createElement('label');
      const input = Object.assign(document.createElement('input'), {
        type: 'number', step: 'any', min: '0',
        placeholder: String(+(baseVal * scale).toFixed(3)),
        value: state.overrides[d.key] !== undefined ? String(+(state.overrides[d.key]! * scale).toFixed(4)) : '',
      });
      const note = document.createElement('span');
      note.className = 'unit';
      const showInch = () => {
        const v = input.value ? parseFloat(input.value) : baseVal;
        note.textContent = d.inch ? `${d.unit} = ${(v / 25.4).toFixed(3)}″` : d.unit;
      };
      showInch();
      input.onchange = () => {
        const v = parseFloat(input.value);
        if (input.value === '' || !Number.isFinite(v)) delete state.overrides[d.key];
        else state.overrides[d.key] = v / scale;
        showInch();
        invalidate();
        renderRecord();
        save();
      };
      const name = document.createElement('span');
      name.textContent = d.label;
      l.append(name, input, note);
      return l;
    }),
  );
}

$<HTMLButtonElement>('#reset-dims').onclick = () => {
  state.overrides = {};
  invalidate();
  renderAll();
};

function renderWarnings(): void {
  const p = profile();
  const base = profileById(state.profileId);
  const items: [string, string][] = [];
  for (const e of validateProfile(p)) items.push(['error', e]);
  if (!base.playsPins)
    items.push(['warn', 'The 2010+ reissue reportedly plays built-in songs from a chip; the disc only selects which one, so a custom melody is unlikely to sound on it.']);
  if (!base.verified && !Object.keys(state.overrides).length)
    items.push(['warn', 'These reissue dimensions are estimates. Measure one of your records and enter the numbers under Dimensions before printing.']);
  [0, 1].forEach((i) => {
    if (state.layout === 'single' && i === 1) return;
    const st = sideStats(p, sideSpec(i));
    if (st && st.tightestNote >= 0 && st.tightestGap < MIN_GAP_MM)
      items.push(['warn', `Side ${i ? 'B' : 'A'}: two ${NOTE_NAMES[st.tightestNote]} pins are only ${fmt(st.tightestGap)} mm apart, so the tine may not drop back between them. Use fewer repeats per turn or space the notes out.`]);
    const song = sideSpec(i).song;
    const crowd = song && crowdSummary(song);
    if (crowd)
      items.push(['warn', `Side ${i ? 'B' : 'A'}: more than ${MAX_SIMULTANEOUS} notes at once at ${crowd}. The player seems to sound only ${MAX_SIMULTANEOUS} together; nudge one note over a step.`]);
    if (st && st.pins === 0) items.push(['info', `Side ${i ? 'B' : 'A'} has no pins and will be silent.`]);
  });
  if (state.labels) {
    [0, 1].forEach((i) => {
      if (state.layout === 'single' && i === 1) return;
      const l = labelFor(i);
      if (l?.shortened)
        items.push(['info', `Side ${i ? 'B' : 'A'}'s title is too long for the label, so it is printed as “${l.text}”. Rename the song for a shorter label.`]);
    });
    if (labelRaise(p) <= 0.15)
      items.push(['info', 'The label recess is too shallow for raised lettering, so the titles are left off.']);
    else if (state.layout === 'one-piece' && !state.bottomRecess)
      items.push(['info', 'Side B faces the print bed, so its title is engraved into the flat back instead of standing proud. It prints cleanly with no supports.']);
  }
  if (state.layout === 'one-piece' && state.bottomRecess)
    items.push(['info', `The back recess is a ${fmt(p.recessD, 0)} mm overhang when printed: enable supports for that area.`]);
  const ul = $('#warnings');
  ul.replaceChildren(
    ...items.map(([cls, text]) => Object.assign(document.createElement('li'), { className: cls, textContent: text })),
  );
}

// ------------------------------------------------------------------ build & export

let cache: { key: string; meshes: MeshData[] } | null = null;
let viewer: import('./viewer3d').Viewer3D | null = null;

function invalidate(): void {
  cache = null;
  if (viewer) void refreshPreview();
}

async function build(): Promise<MeshData[]> {
  const spec = recordSpec();
  const key = JSON.stringify(spec);
  if (cache?.key === key) return cache.meshes;
  buildStatus.textContent = 'Building…';
  await new Promise((r) => setTimeout(r, 20));
  const t0 = performance.now();
  const meshes = await buildRecord(spec, wasmUrl);
  const tris = meshes.reduce((n, m) => n + m.indices.length / 3, 0);
  buildStatus.textContent = `${meshes.length} part${meshes.length > 1 ? 's' : ''}, ${tris.toLocaleString()} triangles, built in ${Math.round(performance.now() - t0)} ms.`;
  cache = { key, meshes };
  return meshes;
}

function baseName(): string {
  const a = sideSpec(0).song?.name ?? 'blank';
  const b = state.layout === 'single' ? null : sideSpec(1).song?.name ?? 'blank';
  return b ? `${a} + ${b}` : a;
}

$<HTMLButtonElement>('#export-stl').onclick = async () => {
  const errs = validateProfile(profile());
  if (errs.length && !confirm(`The dimensions have problems:\n\n${errs.join('\n')}\n\nExport anyway?`)) return;
  try {
    const meshes = await build();
    for (const m of meshes) {
      const name = meshes.length > 1 ? `${baseName()} (${m.name}).stl` : `${baseName()}.stl`;
      const ok = await saveBytes(name, toBinaryStl(m), 'model/stl');
      if (!ok) break;
    }
  } catch (err) {
    buildStatus.textContent = `Build failed: ${(err as Error).message}`;
  }
};

async function refreshPreview(): Promise<void> {
  if (!viewer) return;
  try {
    viewer.show(await build());
  } catch (err) {
    buildStatus.textContent = `Build failed: ${(err as Error).message}`;
  }
}

$<HTMLButtonElement>('#preview-3d').onclick = async (e) => {
  const btn = e.currentTarget as HTMLButtonElement;
  const host = $('#viewer-host');
  if (viewer) {
    viewer.dispose();
    viewer = null;
    host.hidden = true;
    btn.textContent = '3D preview';
    return;
  }
  host.hidden = false;
  btn.textContent = 'Hide 3D preview';
  const { Viewer3D } = await import('./viewer3d');
  viewer = new Viewer3D(host);
  await refreshPreview();
};

// ------------------------------------------------------------------ saved records

interface SavedRecord {
  id: string;
  name: string;
  savedAt: number;
  sides: { song: SongFile | null; repeats: number }[];
  profileId: string;
  overrides: Overrides;
  layout: Layout;
  bottomRecess: boolean;
  reverse: boolean;
}

const RECORDS_KEY = 'fp-record-box/records/v1';

function loadShelf(): SavedRecord[] {
  try {
    const raw = localStorage.getItem(RECORDS_KEY);
    const list = raw ? (JSON.parse(raw) as SavedRecord[]) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

let shelf = loadShelf();

function saveShelf(): boolean {
  try {
    localStorage.setItem(RECORDS_KEY, JSON.stringify(shelf));
    return true;
  } catch {
    return false;
  }
}

const songFile = (song: Song | null): SongFile | null => (song ? toSongFile(song) : null);
const fileToSong = fromSongFile;
const sameSong = (a: Song, b: Song) =>
  a.name === b.name && sameNotes(a, b) &&
  (a.swing?.amount ?? 0) === (b.swing?.amount ?? 0) && (a.swing?.unit ?? 8) === (b.swing?.unit ?? 8);

function currentRecord(name: string): SavedRecord {
  return {
    id: newId(),
    name,
    savedAt: Date.now(),
    sides: [0, 1].map((i) => ({ song: songFile(sideSpec(i).song), repeats: state.sides[i].repeats })),
    profileId: state.profileId,
    overrides: { ...state.overrides },
    layout: state.layout,
    bottomRecess: state.bottomRecess,
    reverse: state.reverse,
  };
}

function loadRecord(r: SavedRecord): void {
  stopPlayback();
  checkpoint();
  r.sides.forEach((side, i) => {
    let id: string | null = null;
    if (side.song) {
      const song = fileToSong(side.song);
      const existing = state.songs.find((s) => sameSong(s, song));
      if (existing) id = existing.id;
      else {
        state.songs.push(song);
        id = song.id;
      }
    }
    state.sides[i] = { songId: id, repeats: Math.max(1, side.repeats | 0) };
  });
  state.profileId = r.profileId;
  state.overrides = { ...r.overrides };
  state.layout = r.layout;
  state.bottomRecess = r.bottomRecess;
  state.reverse = r.reverse;
  if (state.sides[0].songId) state.editingId = state.sides[0].songId;
  invalidate();
  renderAll();
}

function renderShelf(): void {
  const ul = $('#shelf');
  ul.replaceChildren(
    ...shelf.map((r) => {
      const li = document.createElement('li');
      const thumb = Object.assign(document.createElement('button'), {
        type: 'button', className: 'thumb', title: `Load “${r.name}”`,
      });
      const p = applyOverrides(profileById(r.profileId), r.overrides);
      const a = r.sides[0]?.song;
      new RecordView(thumb).draw(p, { song: a ? fileToSong(a) : null, repeats: r.sides[0]?.repeats ?? 1 }, '', r.reverse);
      thumb.onclick = () => loadRecord(r);
      const name = Object.assign(document.createElement('span'), { className: 'name', textContent: r.name });
      const songs = r.sides.map((s, i) => `${i ? 'B' : 'A'}: ${s.song?.name ?? 'blank'}`).join(' · ');
      const meta = Object.assign(document.createElement('span'), {
        className: 'meta',
        textContent: `${songs} · ${new Date(r.savedAt).toLocaleDateString()}`,
      });
      const actions = Object.assign(document.createElement('span'), { className: 'actions' });
      const load = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Load' });
      load.onclick = () => loadRecord(r);
      const del = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Delete' });
      del.onclick = () => {
        if (!confirm(`Delete the saved record “${r.name}”?`)) return;
        shelf = shelf.filter((x) => x.id !== r.id);
        saveShelf();
        renderShelf();
      };
      actions.append(load, del);
      li.append(thumb, name, meta, actions);
      return li;
    }),
  );
}

$<HTMLButtonElement>('#save-record').onclick = () => {
  const name = prompt('Name this record', baseName())?.trim();
  if (!name) return;
  const existing = shelf.findIndex((r) => r.name === name);
  if (existing >= 0 && !confirm(`Replace the saved record “${name}”?`)) return;
  const rec = currentRecord(name);
  if (existing >= 0) shelf[existing] = rec;
  else shelf.unshift(rec);
  if (!saveShelf()) alert('This browser is not allowing pages to store data, so the record could not be saved.');
  renderShelf();
};

// ------------------------------------------------------------------ boot

function renderAll(): void {
  renderEditor();
  renderHistoryButtons();
  renderPrintOptions();
  renderRecord();
  save();
}

// ------------------------------------------------------------------ keyboard
//
// Just the comb's 16 notes, in two rows. Multitouch on phones; on a computer
// the A–K keys play the low row and Q–I the high row while it is open.

const kbHost = $('#kb-host');
const kbToggle = $<HTMLButtonElement>('#kb-toggle');
const keyboard = new Keyboard(NOTE_NAMES.map((name) => ({ name })), (i) => pluck(profile().notes[i].midi));
kbHost.append(keyboard.el);
function showKeyboard(open: boolean): void {
  kbHost.hidden = !open;
  kbToggle.setAttribute('aria-pressed', String(open));
  kbToggle.classList.toggle('on', open);
}
kbToggle.onclick = () => showKeyboard(kbHost.hidden);

const KEY_MAP: Record<string, number> = {};
'asdfghjk'.split('').forEach((c, i) => (KEY_MAP[c] = i));
'qwertyui'.split('').forEach((c, i) => (KEY_MAP[c] = 8 + i));
const typingKeys = new Set<string>();
document.addEventListener('keydown', (e) => {
  if (kbHost.hidden || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
  const t = e.target;
  if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement) return;
  const i = KEY_MAP[e.key.toLowerCase()];
  if (i === undefined || typingKeys.has(e.key.toLowerCase())) return;
  typingKeys.add(e.key.toLowerCase());
  keyboard.press(i);
  e.preventDefault();
});
document.addEventListener('keyup', (e) => {
  const k = e.key.toLowerCase();
  if (!typingKeys.delete(k)) return;
  keyboard.release(KEY_MAP[k]);
});

// ------------------------------------------------------------------ zoom

const ZOOM_KEY = 'fp-record-box/zoom';
const ZOOM_STEPS = [0.5, 0.75, 1, 1.5, 2, 3, 4];
const zoomLevel = $('#zoom-level');
function showZoom(z: number): void {
  zoomLevel.textContent = `${Math.round(z * 100)}%`;
  $<HTMLButtonElement>('#zoom-out').disabled = z <= ZOOM_STEPS[0] + 1e-3;
  $<HTMLButtonElement>('#zoom-in').disabled = z >= ZOOM_STEPS[ZOOM_STEPS.length - 1] - 1e-3;
  try { localStorage.setItem(ZOOM_KEY, String(z)); } catch { /* ignore */ }
}
roll.onZoomChange(showZoom);
$<HTMLButtonElement>('#zoom-in').onclick = () =>
  roll.setZoom(ZOOM_STEPS.find((z) => z > roll.zoom + 1e-3) ?? roll.zoom);
$<HTMLButtonElement>('#zoom-out').onclick = () =>
  roll.setZoom([...ZOOM_STEPS].reverse().find((z) => z < roll.zoom - 1e-3) ?? roll.zoom);
try {
  const z = parseFloat(localStorage.getItem(ZOOM_KEY) ?? '');
  if (Number.isFinite(z)) roll.zoom = Math.max(ZOOM_STEPS[0], Math.min(ZOOM_STEPS[ZOOM_STEPS.length - 1], z));
} catch { /* ignore */ }
showZoom(roll.zoom);

// ------------------------------------------------------------------ phone layout
//
// On touch screens the page behaves like an app: the page never zooms (the
// roll zooms instead), the song actions fold into a ⋯ menu, and Play, undo and
// the nudge controls sit in a dock at the bottom of the screen.

function setupPhone(): void {
  if (!window.matchMedia?.('(pointer: coarse)').matches) return;
  document.body.classList.add('phone');

  const items = $('#song-menu-items');
  const label = (id: string, text: string) => {
    const b = $<HTMLButtonElement>(id);
    b.textContent = text;
    return b;
  };
  items.append(
    label('#new-song', 'New song'),
    label('#dup-song', 'Duplicate song'),
    label('#clear-song', 'Clear all pins'),
    label('#del-song', 'Delete song'),
    label('#import-song', 'Import… (MIDI, .fpr, .json)'),
    $('#export-midi'),
    $('#export-fpr'),
    $('#export-json'),
  );
  songMenu.hidden = false;

  const dock = $('#dock');
  const main = $('#dock-main');
  label('#undo', '↶');
  label('#redo', '↷');
  label('#sel-snap', 'Snap');
  label('#kb-toggle', '🎹');
  main.append($('#play-song'), $('#undo'), $('#redo'), $('#zoom'), $('#kb-toggle'));
  dock.prepend($('#sel-bar'));
  // The keyboard sits just above Play, under the thumbs.
  main.before(kbHost);
  dock.hidden = false;
  // Keep the page's last lines clear of the dock.
  new ResizeObserver(() =>
    document.documentElement.style.setProperty('--dock-h', `${dock.offsetHeight}px`),
  ).observe(dock);

  // Safari ignores maximum-scale for pinches; stop them outside the roll,
  // whose own pinch zooms the timeline.
  for (const t of ['gesturestart', 'gesturechange'])
    document.addEventListener(t, (e) => {
      if (!(e.target as Element).closest?.('.roll-scroll')) e.preventDefault();
    }, { passive: false });
}
setupPhone();

// Installable, offline-capable web app (not needed inside the desktop app).
if (import.meta.env.PROD && 'serviceWorker' in navigator && !isTauri()) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => { /* offline support is optional */ });
  });
}

renderAll();
renderShelf();
