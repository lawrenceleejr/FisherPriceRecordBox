import './style.css';
import fontUrl from '@fontsource/nunito/files/nunito-latin-900-normal.woff?url';
import { parse as parseFont, type Font } from 'opentype.js';
import { INITIALS_MAX, labelRaise, layoutLabel, type LabelLayout } from './label';
import { audioTime, pluck, playLoop, setMixing, setVoice, unlockAudio, VOICES, voiceId, type LoopEvent, type Playback } from './audio';
import { build } from './builder';
import type { MeshData } from './geometry';
import { PianoRoll, type Clip, type RollMode } from './pianoRoll';
import { Keyboard } from './keyboard';
import { applyOverrides, profileById, PROFILES, validateProfile, type Overrides, type Profile } from './profiles';
import { LAYOUTS, MIN_GAP_MM, sideStats, tooCloseNotes, type Layout, type RecordSpec, type SideSpec } from './record';
import { RecordView } from './recordView';
import {
  cloneSong, crowdedTimes, emptySong, formatSteps, fromFpr, fromLibraryFile, fromSongFile, hasOffGridNotes,
  isLegacyPreset, keyName, MAX_SIMULTANEOUS, midiName, newId, NOTE_NAMES, parseSteps, pinCount, positionLabel, presetSongs, resize,
  sameNotes, songTicks, soundingNotes, STEPS_PER_BEAT, STEPS_PER_REV, swingFromPercent, swingPercent, TICKS_PER_STEP, toFpr,
  toLibraryFile, toSongFile, type Note, type Song, type SongFile, type Swing,
} from './songs';
import { isTauri, pickFile, saveBytes, saveText } from './platform';
import { midiToSong, songToMidi } from './midi';
import { toBinaryStl } from './stl';
import { askConfirm, askText, hideToast, hydrateIcons, setIcon, toast } from './ui';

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

hydrateIcons();
/** Touch screens get the app layout: one section at a time, controls at the bottom. */
const touch = window.matchMedia?.('(pointer: coarse)').matches ?? false;

const $ = <T extends HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector(sel) as T;
const songSelect = $<HTMLSelectElement>('#song-select');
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
    updatePlayback();
    renderRollWarning();
    invalidate();
    renderRecord();
    save();
  },
  onNote: (n) => pluck(profile().notes[n].midi + heardShift()),
  onBegin: () => checkpoint(),
  onSelect: (sel) => renderSelectionBar(sel),
  onCursor: () => renderSelectionBar(),
  height: () => rollRoom(),
  tooClose: (song) => tooCloseNotes(profile(), { song, repeats: repeatsFor(song) }),
});

// Piano-roll tools: Draw, Select, and (touch screens) Scroll.
const MODE_KEY = 'fp-record-box/roll-mode';
const rollHow = $('#roll-how');
function setRollMode(mode: RollMode): void {
  if (mode === 'tap' && !touch) mode = 'paint';
  roll.setMode(mode);
  document.querySelectorAll<HTMLInputElement>('input[name=roll-mode]').forEach((r) => (r.checked = r.value === mode));
  rollHow.textContent =
    mode === 'select'
      ? touch
        ? 'Drag a box around pins to select them. Double-tap an empty cell to add one.'
        : 'Drag a box around pins to select them, then drag them or use the arrow keys. Double-click an empty cell to add one.'
      : mode === 'tap'
        ? 'Tap a cell to add a pin. Tap a pin to select it. Swipe to scroll.'
        : touch
          ? 'Drag across cells to add pins. Drag a pin to move it.'
          : 'Click a cell to add a pin, drag a pin to move it, double-click to delete it. Click the bar numbers to choose where Play starts.';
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

/** Semitones added to what the editor and keyboard play, while the keyboard is open. */
let transpose = 0;
const heardShift = () => ($('#kb-host').hidden ? 0 : transpose);

let playback: Playback | null = null;
let playingWhat: string | null = null;
let playingSong: string | null = null;

function stopPlayback(): void {
  playback?.stop();
  playback = null;
  playingWhat = null;
  playingSong = null;
  showPlaying(playSongBtn, false);
  sideEls.forEach((f) => showPlaying($('.side-play', f), false));
}

function showPlaying(btn: HTMLElement, on: boolean): void {
  setIcon(btn, on ? 'stop' : 'play');
  const txt = btn.querySelector('.txt');
  if (txt) txt.textContent = on ? 'Stop' : 'Play';
  else btn.setAttribute('aria-label', btn.getAttribute('aria-label')!.replace(/^(Play|Stop)/, on ? 'Stop' : 'Play'));
}

const loopEvents = (song: Song, shift: number): LoopEvent[] =>
  soundingNotes(song).map((n) => ({ tick: n.t, midi: profile().notes[n.p].midi + shift }));

/** Edits are heard while the song plays. */
function updatePlayback(): void {
  const song = songById(playingSong);
  if (song) playback?.update(loopEvents(song, playingWhat === 'editor' ? heardShift() : 0));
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
  // The editor plays from the cursor; a record side plays from the start of the turn.
  const from = sideIndex === null && song.id === state.editingId ? roll.cursor : 0;
  // One clock for the sound, the roll's playhead and the turning record, so they never drift apart.
  const ticksPerTurn = p.secondsPerRev / (secs / TICKS_PER_STEP);
  playback = playLoop(loopEvents(song, sideIndex === null ? heardShift() : 0), songTicks(song), secs / TICKS_PER_STEP, (t, played) => {
    if (t < 0) {
      roll.setPlayhead(-1);
      recordViews.forEach((v) => v.setPosition(-1, state.reverse));
      return;
    }
    if (song.id === state.editingId) roll.setPlayhead(t);
    if (sideIndex !== null) recordViews[sideIndex].setPosition((played / ticksPerTurn) % 1, state.reverse);
  }, from);
  playingSong = song.id;
  playingWhat = what;
  showPlaying(sideIndex === null ? playSongBtn : $('.side-play', sideEls[sideIndex]), true);
}

playSongBtn.onclick = () => play('editor', editing(), null);

// iPhones and iPads: play over other apps' music (the default), or ignore the silent switch.
const MIX_KEY = 'fp-record-box/mix';
const mixBox = $<HTMLInputElement>('#mix');
const isIOS = touch && ('audioSession' in navigator || /iP(hone|ad|od)/.test(navigator.userAgent));
$('#mix-row').hidden = !isIOS;
try { mixBox.checked = localStorage.getItem(MIX_KEY) !== 'off'; } catch { /* storage unavailable */ }
setMixing(mixBox.checked);
mixBox.onchange = () => {
  stopPlayback();
  setMixing(mixBox.checked);
  try { localStorage.setItem(MIX_KEY, mixBox.checked ? 'on' : 'off'); } catch { /* ignore */ }
};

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
  if (e.code !== 'Space' || e.repeat || document.querySelector('dialog[open]')) return;
  const t = e.target as HTMLElement;
  // Someone moving by keyboard presses the focused control; after a mouse click Space still plays.
  const control = t.closest?.('button, summary, a, input, select, textarea');
  const typing = control?.matches('input:not([type=radio], [type=checkbox], [type=range]), textarea, select');
  if (!typing && !(control && control.matches(':focus-visible'))) {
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
  if (summary) lines.push(`More than ${MAX_SIMULTANEOUS} notes at once (red) at ${summary}. That is more than on any original disc measured, so some may not sound.`);
  if (tight)
    lines.push(tight > 1
      ? `${tight} pins (amber) follow the same note too closely and will blur into one. Move or delete them.`
      : 'One pin (amber) follows the same note too closely and will blur into one. Move or delete it.');
  $('#roll-warning').textContent = lines.join(' ');
}

function renderEditor(): void {
  const s = editing();
  songOptions(songSelect, s.id, false);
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
async function renameSong(): Promise<void> {
  const s = editing();
  const name = await askText({ title: 'Rename song', value: s.name, ok: 'Rename', label: 'Song name' });
  if (!name || name === s.name) return;
  checkpoint();
  editing().name = name;
  invalidate();
  renderAll();
}
$<HTMLButtonElement>('#rename-song').onclick = () => void renameSong();
songLength.onchange = () => {
  const n = parseInt(songLength.value, 10);
  if (!Number.isFinite(n)) return void (songLength.value = String(editing().length));
  stopPlayback();
  const before = pinCount(editing());
  checkpoint();
  const next = resize(editing(), n);
  replaceSong(next);
  const lost = before - pinCount(next);
  if (lost > 0) toast(`${lost} pin${lost > 1 ? 's' : ''} past the new end removed.`, { label: 'Undo', run: undo });
  renderEditor();
  invalidate();
  renderRecord();
  save();
};
$<HTMLButtonElement>('#new-song').onclick = () => {
  stopPlayback();
  checkpoint();
  melodyStatus.textContent = '';
  const s = emptySong(`Song ${state.songs.length + 1}`, STEPS_PER_REV);
  state.songs.push(s);
  state.editingId = s.id;
  renderAll();
  toast(`“${s.name}” is ready for pins.`, { label: 'Name it', run: () => void renameSong() });
};
$<HTMLButtonElement>('#dup-song').onclick = () => {
  checkpoint();
  stopPlayback();
  const src = editing();
  const s = cloneSong(src, { id: newId(), name: `${src.name} (copy)` });
  state.songs.splice(state.songs.indexOf(src) + 1, 0, s);
  state.editingId = s.id;
  renderAll();
  toast(`Now editing “${s.name}”.`);
};
$<HTMLButtonElement>('#clear-song').onclick = () => {
  const s = editing();
  if (!pinCount(s)) return;
  checkpoint();
  s.notes = [];
  invalidate();
  renderAll();
  updatePlayback();
  toast('All pins removed.', { label: 'Undo', run: undo });
};
$<HTMLButtonElement>('#del-song').onclick = () => {
  const s = editing();
  if (state.songs.length === 1) return toast('This is your only song. Add another before deleting it.');
  stopPlayback();
  checkpoint();
  state.songs = state.songs.filter((x) => x !== s);
  state.sides.forEach((side) => {
    if (side.songId === s.id) side.songId = null;
  });
  state.editingId = state.songs[0].id;
  invalidate();
  renderAll();
  toast(`“${s.name}” deleted.`, { label: 'Undo', run: undo });
};
$<HTMLButtonElement>('#apply-text').onclick = () => {
  try {
    const parsed = parseSteps(editing().name, songText.value);
    stopPlayback();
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
    showView('melody');
    melodyStatus.textContent = report.join(' ');
    toast(`Imported ${what}.`, { label: 'Undo', run: () => { melodyStatus.textContent = ''; undo(); } });
  } catch (err) {
    melodyStatus.textContent = '';
    toast(`Could not import ${f.name}: ${(err as Error).message}`, undefined, 'error');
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

// The ⋯ menu, and on phones the song settings, close on a choice, a tap outside or Escape.
const songMenu = $<HTMLDetailsElement>('#song-menu');
const settings = $('#song-settings');
const settingsBtn = $<HTMLButtonElement>('#settings-btn');
const scrim = $('#scrim');
function closeSheets(): void {
  songMenu.open = false;
  settings.classList.remove('open');
  settingsBtn.setAttribute('aria-expanded', 'false');
  scrim.hidden = true;
}
songMenu.addEventListener('toggle', () => {
  if (touch) scrim.hidden = !songMenu.open && !settings.classList.contains('open');
});
settingsBtn.onclick = () => {
  closeSheets();
  settings.classList.add('open');
  settingsBtn.setAttribute('aria-expanded', 'true');
  scrim.hidden = false;
};
scrim.onclick = closeSheets;
document.addEventListener('click', (e) => {
  if (songMenu.open && !songMenu.contains(e.target as Node)) songMenu.open = false;
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || (!songMenu.open && scrim.hidden)) return;
  const back = songMenu.open ? $('summary', songMenu) : settingsBtn;
  closeSheets();
  back.focus();
  e.stopImmediatePropagation();
});
$('#song-menu-items').addEventListener('click', (e) => {
  if ((e.target as HTMLElement).closest('button')) closeSheets();
});

const help = $<HTMLDialogElement>('#help');
const showHelp = () => {
  help.showModal();
  help.scrollTop = 0;
};
$<HTMLButtonElement>('#help-btn').onclick = showHelp;
$<HTMLButtonElement>('#help-btn-menu').onclick = showHelp;
$<HTMLButtonElement>('.help-close').onclick = () => help.close();
help.addEventListener('click', (e) => e.target === help && help.close());

$<HTMLButtonElement>('#export-midi').onclick = async () => {
  const s = editing();
  await saveBytes(`${s.name}.mid`, songToMidi(s, profile().notes.map((n) => n.midi), stepSeconds(s)), 'audio/midi');
};
$<HTMLButtonElement>('#export-fpr').onclick = async () => {
  const s = editing();
  if (hasOffGridNotes(s) && !(await askConfirm({ title: 'Round to whole steps?', message: 'An .fpr file only holds whole steps, so swing and nudged pins will move to the nearest one. Your song here stays as it is.', ok: 'Export' }))) return;
  await saveText(`${s.name}.fpr`, toFpr(s));
};
$<HTMLButtonElement>('#export-json').onclick = async () => {
  await saveText('record-box-songs.json', JSON.stringify(toLibraryFile(state.songs), null, 1), 'application/json');
};

// ------------------------------------------------------------------ selection & nudging

const selInfo = $('#sel-info');
/** Copied pins, kept across songs for this visit. */
let clipboard: Clip | null = null;

function renderSelectionBar(sel: Note[] = roll.selected()): void {
  // The controls appear only when there is something for them to act on.
  document.querySelectorAll<HTMLElement>('#sel-bar .for-sel').forEach((b) => (b.hidden = !sel.length));
  const paste = $<HTMLButtonElement>('#sel-paste');
  paste.hidden = !clipboard && !sel.length;
  paste.disabled = !clipboard;
  $('#dock').classList.toggle('has-pins', sel.length > 0);
  $('#dock').classList.toggle('has-clip', !!clipboard);
  if (!sel.length) {
    const { p } = roll.keyPosition;
    selInfo.textContent = `Cursor ${positionLabel(roll.cursor)}${roll.byKeyboard ? ` · ${NOTE_NAMES[p]}` : ''}`;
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
    selInfo.textContent = `${NOTE_NAMES[n.p]} at ${positionLabel(t)}${off ? ` +${ms} ms` : ''}`;
  } else {
    selInfo.textContent = `${sel.length} pins selected`;
  }
  $<HTMLButtonElement>('#sel-snap').disabled = !sel.some((n) => n.t % TICKS_PER_STEP);
}

/** Nudge sizes in ticks. */
const FINE = TICKS_PER_STEP / 32;
const FINEST = TICKS_PER_STEP / 128;
// "Move by" sets both what the arrows do and what a dragged pin snaps to.
const snapSelect = $<HTMLSelectElement>('#snap');
snapSelect.onchange = () => (roll.snap = Math.round(Number(snapSelect.value) * TICKS_PER_STEP));
document.querySelectorAll<HTMLButtonElement>('#sel-bar button[data-dir], #sel-bar button[data-dp]').forEach((b) => {
  b.onclick = () => roll.moveSelection(Number(b.dataset.dir ?? 0) * roll.snap, Number(b.dataset.dp ?? 0));
});
$<HTMLButtonElement>('#sel-snap').onclick = () => roll.snapSelection();
$<HTMLButtonElement>('#sel-delete').onclick = () => roll.deleteSelection();
$<HTMLButtonElement>('#sel-all').onclick = () => roll.selectAll();
$<HTMLButtonElement>('#sel-none').onclick = () => roll.clearSelection();

function copyPins(cut: boolean): void {
  const clip = cut ? roll.cut() : roll.copy();
  if (!clip) return;
  clipboard = clip;
  toast(`${clip.notes.length} pin${clip.notes.length > 1 ? 's' : ''} ${cut ? 'cut' : 'copied'}. ${touch ? 'Tap' : 'Click'} the bar numbers to choose where to paste.`);
  renderSelectionBar();
}
function pastePins(): void {
  if (!clipboard) return;
  roll.paste(clipboard);
  toast(`Pasted. Paste again to continue at ${positionLabel(roll.cursor)}.`);
}
$<HTMLButtonElement>('#sel-copy').onclick = () => copyPins(false);
$<HTMLButtonElement>('#sel-cut').onclick = () => copyPins(true);
$<HTMLButtonElement>('#sel-paste').onclick = pastePins;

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
  updatePlayback();
  invalidate();
  renderRecord();
}
swingSlider.oninput = applySwing;
swingSlider.onchange = () => {
  swingCheckpointed = false;
  songText.value = formatSteps(editing());
  renderRollWarning();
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
    if (!Number.isFinite(n) || n < 1) return void (reps.value = String(state.sides[i].repeats));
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
        ? `Each side is one turn of the record: ${fmtSecs(p.secondsPerRev)} a side, ${fmtSecs(p.secondsPerRev * 2)} in all.`
        : `This single-sided record is one turn: ${fmtSecs(p.secondsPerRev)}.`,
    ),
    Object.assign(document.createElement('span'), {
      className: 'hint',
      textContent: `A song always fills the turn, so 8 bars play at about ${Math.round((15 * 128) / p.secondsPerRev)} BPM and 16 bars at ${Math.round((15 * 256) / p.secondsPerRev)}.`,
    }),
  );
}

/** How long the song being edited lasts on the record. */
function renderSongTime(): void {
  const s = editing();
  const secs = profile().secondsPerRev / repeatsFor(s);
  const bpm = Math.round((15 * s.length * repeatsFor(s)) / profile().secondsPerRev);
  $('#song-time').textContent = `${fmtSecs(secs)}${touch && window.innerWidth <= 700 ? '' : ' on the record'} · ${bpm} BPM`;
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
    $<HTMLInputElement>('.side-repeats', fig).disabled = disabled;
    $<HTMLButtonElement>('.side-play', fig).disabled = disabled || !side.song;
    const title = `${i ? 'B' : 'A'} · ${side.song?.name ?? 'blank'}`;
    recordViews[i].draw(p, disabled ? { song: null, repeats: 1 } : side, disabled ? 'B · flat back' : title, state.reverse);
    const stats = sideStats(p, side);
    const out = $<HTMLParagraphElement>('.stats', fig);
    if (!stats || disabled) {
      out.textContent = disabled ? 'Flat back (single-sided print)' : 'Blank: grooves only';
      return;
    }
    out.textContent =
      `${stats.pins} pins · ${Math.round(60 / (stats.secondsPerStep * STEPS_PER_BEAT))} BPM · ` +
      (st.repeats > 1 ? `${fmtSecs(stats.secondsPerLoop)} × ${st.repeats}` : fmtSecs(stats.secondsPerLoop));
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
      items.push(['warn', `Side ${i ? 'B' : 'A'}: more than ${MAX_SIMULTANEOUS} notes at once at ${crowd}. Some may not sound.`]);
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
      items.push(['info', 'Side B faces the bed, so its title is engraved rather than raised. No supports needed.']);
  }
  if (state.layout === 'one-piece' && state.bottomRecess)
    items.push(['info', `The back recess is a ${fmt(p.recessD, 0)} mm overhang when printed: enable supports for that area.`]);
  const rank = ['error', 'warn', 'info'];
  items.sort((a, b) => rank.indexOf(a[0]) - rank.indexOf(b[0]));
  const ul = $('#warnings');
  ul.replaceChildren(
    ...items.map(([cls, text]) => Object.assign(document.createElement('li'), { className: cls, textContent: text })),
  );
}

// ------------------------------------------------------------------ build & export

let viewer: import('./viewer3d').Viewer3D | null = null;
let previewVisible = false;
let previewTimer = 0;

/** The record changed: redraw the 3D view shortly, if it is on screen. */
function invalidate(): void {
  clearTimeout(previewTimer);
  if (previewVisible) previewTimer = window.setTimeout(() => void refreshPreview(), 350);
}

function baseName(): string {
  const a = sideSpec(0).song?.name ?? 'blank';
  const b = state.layout === 'single' ? null : sideSpec(1).song?.name ?? 'blank';
  return b ? `${a} + ${b}` : a;
}

const exportBtn = $<HTMLButtonElement>('#export-stl');
exportBtn.onclick = async () => {
  const errs = validateProfile(profile());
  if (errs.length && !(await askConfirm({ title: 'Export anyway?', message: `The dimensions have problems: ${errs.join(' ')}`, ok: 'Export anyway' }))) return;
  exportBtn.disabled = true;
  buildStatus.textContent = 'Building…';
  try {
    const name = baseName();
    const meshes = await build(recordSpec());
    let saved = 0;
    for (const m of meshes) {
      const ok = await saveBytes(meshes.length > 1 ? `${name} (${m.name}).stl` : `${name}.stl`, toBinaryStl(m), 'model/stl');
      if (!ok) break;
      saved++;
    }
    showBuilt(meshes);
    if (saved) toast(saved > 1 ? `${saved} STL files saved. Print both, flat side down.` : 'STL saved. Open it in your slicer, flat on the bed.');
  } catch (err) {
    buildStatus.textContent = `Build failed: ${(err as Error).message}`;
  } finally {
    exportBtn.disabled = false;
  }
};

function showBuilt(meshes: MeshData[]): void {
  const p = profile();
  const parts = meshes.length > 1 ? `${meshes.length} parts, ` : '';
  buildStatus.textContent = `${parts}${fmt(p.diameter)} mm across, ${fmt(p.thickness)} mm thick`;
}

// The 3D view starts when it first comes on screen, and only follows changes while it is there.
let refreshId = 0;
async function refreshPreview(): Promise<void> {
  const id = ++refreshId;
  const host = $('#viewer-host');
  try {
    const spec = recordSpec();
    const [{ Viewer3D }, meshes] = await Promise.all([import('./viewer3d'), build(spec)]);
    if (id !== refreshId) return;
    viewer ??= new Viewer3D(host);
    viewer.show(meshes);
    $('canvas', host).setAttribute('aria-label', `3D view of the record ${baseName()}`);
    // Glued halves are both shown face up; their backs are blank.
    $('#turn-over').hidden = meshes.length > 1;
    showBuilt(meshes);
  } catch (err) {
    if (id !== refreshId) return;
    buildStatus.textContent = viewer ? `Build failed: ${(err as Error).message}` : 'The 3D view is not available here; the download still works.';
    if (!viewer) $('#viewer').hidden = true;
  }
}
$<HTMLButtonElement>('#turn-over').onclick = () => viewer?.turnOver();
new IntersectionObserver(([e]) => {
  previewVisible = e.isIntersecting;
  if (previewVisible) invalidate();
}).observe($('#viewer'));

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
  labels?: boolean;
  initials?: string;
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
    labels: state.labels,
    initials: state.initials,
  };
}

function loadRecord(r: SavedRecord): void {
  stopPlayback();
  const { profileId, overrides, layout, bottomRecess, reverse, labels, initials } = state;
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
  state.labels = r.labels ?? state.labels;
  state.initials = r.initials ?? state.initials;
  if (state.sides[0].songId) state.editingId = state.sides[0].songId;
  invalidate();
  renderAll();
  toast(`“${r.name}” loaded.`, {
    label: 'Undo',
    run: () => {
      Object.assign(state, { profileId, overrides, layout, bottomRecess, reverse, labels, initials });
      undo();
    },
  });
}

function renderShelf(): void {
  $('#shelf-empty').hidden = shelf.length > 0;
  $('#shelf').replaceChildren(
    ...shelf.map((r, i) => {
      const li = document.createElement('li');
      const load = Object.assign(document.createElement('button'), { type: 'button', className: 'load' });
      load.setAttribute('aria-label', `Load ${r.name}`);
      load.onclick = () => loadRecord(r);
      const thumb = Object.assign(document.createElement('span'), { className: 'thumb' });
      const a = r.sides[0]?.song;
      new RecordView(thumb).draw(
        applyOverrides(profileById(r.profileId), r.overrides),
        { song: a ? fileToSong(a) : null, repeats: r.sides[0]?.repeats ?? 1 }, '', r.reverse,
      );
      const what = Object.assign(document.createElement('span'), { className: 'what' });
      what.append(
        Object.assign(document.createElement('span'), { className: 'name', textContent: r.name }),
        Object.assign(document.createElement('span'), {
          className: 'meta', textContent: `Saved ${new Date(r.savedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}`,
        }),
      );
      load.append(thumb, what);
      const del = Object.assign(document.createElement('button'), { type: 'button', className: 'icon-btn', title: 'Delete' });
      del.setAttribute('aria-label', `Delete ${r.name}`);
      setIcon(del, 'trash');
      del.onclick = () => {
        shelf = shelf.filter((x) => x !== r);
        saveShelf();
        renderShelf();
        toast(`“${r.name}” deleted.`, {
          label: 'Undo',
          run: () => {
            shelf.splice(i, 0, r);
            saveShelf();
            renderShelf();
          },
        });
      };
      li.append(load, del);
      return li;
    }),
  );
}

$<HTMLButtonElement>('#save-record').onclick = async () => {
  const name = await askText({ title: 'Save this record', value: baseName(), ok: 'Save', label: 'Record name' });
  if (!name) return;
  const existing = shelf.findIndex((r) => r.name === name);
  if (existing >= 0 && !(await askConfirm({ title: `Replace “${name}”?`, message: 'A saved record already has this name.', ok: 'Replace' }))) return;
  const rec = currentRecord(name);
  if (existing >= 0) shelf[existing] = rec;
  else shelf.unshift(rec);
  if (saveShelf()) toast(`“${name}” saved in this browser.`);
  else toast('This browser does not let pages store data, so the record will be lost when you leave.', undefined, 'error');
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
const keyboard = new Keyboard(NOTE_NAMES.map((name) => ({ name })), (i) => pluck(profile().notes[i].midi + heardShift()));
kbHost.append(keyboard.el);
function showKeyboard(open: boolean): void {
  kbHost.hidden = !open;
  kbToggle.setAttribute('aria-pressed', String(open));
  updatePlayback();
}
kbToggle.onclick = () => {
  showKeyboard(kbHost.hidden);
  // Once: a phone in silent mode would otherwise just seem broken.
  if (kbHost.hidden || !isIOS || !mixBox.checked) return;
  try {
    if (localStorage.getItem('fp-record-box/mix-hint')) return;
    localStorage.setItem('fp-record-box/mix-hint', '1');
    toast('You can play along with music from other apps. No sound? Take your phone out of silent mode.');
  } catch { /* storage unavailable */ }
};

// Transposing changes only what is heard here, and only while the keyboard (and so
// this control) is on screen; the record always plays the comb's real notes.
const TRANSPOSE_KEY = 'fp-record-box/transpose';
const transposeSelect = $<HTMLSelectElement>('#transpose');
for (let n = 12; n >= -12; n--)
  transposeSelect.append(new Option(`${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n)} · ${keyName(n)}`, String(n)));
function setTranspose(n: number): void {
  transpose = Math.max(-12, Math.min(12, Math.round(n) || 0));
  transposeSelect.value = String(transpose);
  $<HTMLButtonElement>('#transpose-down').disabled = transpose === -12;
  $<HTMLButtonElement>('#transpose-up').disabled = transpose === 12;
  keyboard.setHeard(transpose ? profile().notes.map((x) => midiName(x.midi + transpose)) : null);
  updatePlayback();
  try { localStorage.setItem(TRANSPOSE_KEY, String(transpose)); } catch { /* ignore */ }
}
transposeSelect.onchange = () => {
  setTranspose(Number(transposeSelect.value));
  // After choosing with the mouse, hand the A–K and Q–I keys straight back to the keyboard.
  if (!transposeSelect.matches(':focus-visible')) transposeSelect.blur();
};
$<HTMLButtonElement>('#transpose-down').onclick = () => setTranspose(transpose - 1);
$<HTMLButtonElement>('#transpose-up').onclick = () => setTranspose(transpose + 1);
try { setTranspose(Number(localStorage.getItem(TRANSPOSE_KEY))); } catch { setTranspose(0); }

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

// ------------------------------------------------------------------ app layout on touch screens
//
// The page behaves like an app: it never zooms (the roll zooms instead), shows one
// section at a time, and keeps Play, undo, the selection's controls and the
// section tabs in a dock at the bottom of the screen.

type View = 'melody' | 'record' | 'print';
const tabLinks = [...document.querySelectorAll<HTMLAnchorElement>('#tabs a')];

function showView(view: View): void {
  if (!touch || document.body.dataset.view === view) return;
  stopPlayback();
  hideToast();
  document.body.dataset.view = view;
  tabLinks.forEach((a) => (a.hash === `#${view}` ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  window.scrollTo(0, 0);
}

/** Height left on the screen for the roll, so all 16 notes show at once on a phone. */
function rollRoom(): number | null {
  if (!touch) return null;
  const host = $('#roll-host');
  // The small viewport (browser bars showing), so the rows do not resize as the bars come and go.
  const screen = $('.svh').clientHeight || window.innerHeight;
  const top = host.getBoundingClientRect().top + window.scrollY;
  // The dock without its keyboard: one row of buttons and the tabs.
  return screen - top - 114;
}

function setupPhone(): void {
  if (!touch) return tabLinks.forEach((a) => a.removeAttribute('aria-current'));
  document.body.classList.add('phone');
  document.body.dataset.view = 'melody';
  document.body.append(Object.assign(document.createElement('div'), { className: 'svh' }));

  const dock = $('#dock');
  $('#dock-grid').append(playSongBtn, $('#undo'), $('#redo'), $('#zoom'), $('#kb-toggle'), $('#sel-bar'));
  $('#roll-bar').prepend($('#roll-mode'));
  // The keyboard sits just above Play, under the thumbs; the tabs come last.
  dock.prepend(kbHost);
  dock.append($('#tabs'));
  dock.hidden = false;
  tabLinks.forEach((a) => {
    a.onclick = (e) => {
      e.preventDefault();
      showView(a.hash.slice(1) as View);
    };
  });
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

  // Phones have no room for an introduction, so offer it once.
  try {
    if (!localStorage.getItem('fp-record-box/welcomed')) {
      localStorage.setItem('fp-record-box/welcomed', '1');
      toast('Compose a melody, then 3D print it as a toy record.', { label: 'How it works', run: showHelp });
    }
  } catch { /* storage unavailable */ }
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
