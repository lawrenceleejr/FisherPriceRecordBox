// Piano-roll editor drawn in SVG. Rows are comb tines (highest at top),
// columns are sixteenth-note steps. Notes are selectable objects that can sit
// on quarter-steps; ink is spent on the notes, the grid is hairlines.
//
// Layout inside the host:
//   overview  – the whole song at a glance, with a box for the visible part
//               (shown only when the roll is wider than the screen)
//   scroller  – horizontally scrolling area holding
//     labels  – note names, sticky on the left
//     grid    – the ruler (bar numbers) and, below it, the editable steps
//
// Pointer gestures (all tools)
//   click a note            select it (Shift/Ctrl/⌘-click adds or removes)
//   drag a note             move the selection, snapping to the snap setting
//   double-click, right-click or Alt-click a note   delete it
// Draw:   click empty cell adds a note (drag on to add more); Shift-drag empty space box-selects
// Select: drag empty space box-selects (Shift adds); click empty space deselects;
//         double-click an empty cell adds a note
// Scroll (touch): swipes scroll; a tap adds a note or toggles its selection
// Dragging a box or pins near the roll's left/right edge scrolls it.
//
// Keyboard, with the roll focused and nothing selected: ← → move the cursor by a
// step (Shift: a beat), ↑ ↓ pick a tine, Enter adds or removes a pin there.

import {
  crowdedTimes, inCrowd, NOTE_COUNT, NOTE_NAMES, songTicks, soundTick, STEPS_PER_BAR, STEPS_PER_BEAT,
  TICKS_PER_STEP, type Note, type Song,
} from './songs';

const SVG = 'http://www.w3.org/2000/svg';
const el = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}) => {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
};

/**
 * 'paint':  Draw. Press empty space to add notes (drag to add more); drag notes to move them (mouse default).
 * 'select': Press empty space and drag for a selection box; drag notes to move them;
 *           double-click or double-tap an empty cell to add a note.
 * 'tap':    Touch only. Swipes scroll; a tap adds a note or toggles its selection (touch default).
 */
export type RollMode = 'paint' | 'select' | 'tap';

/** Copied pins: pitch and offset from the start of the beat the copy began in. */
export interface Clip {
  notes: { p: number; dt: number }[];
  /** Length in ticks, whole beats, so repeated pastes line up. */
  span: number;
}

export interface PianoRollOptions {
  /** Notes changed (after a gesture or command). */
  onChange(song: Song): void;
  /** Called once before anything changes, so the change can be undone. */
  onBegin(): void;
  onNote(note: number): void;
  onSelect(selected: Note[]): void;
  /** The cursor (where Play starts and Paste lands) moved. */
  onCursor?(tick: number): void;
  /** Height available for the roll (phones: what is left of the screen), or null for the usual row height. */
  height?(): number | null;
  /** Notes to flag as too close to the previous pin on their tine. */
  tooClose?(song: Song): Set<Note>;
}

const coarse = () => window.matchMedia?.('(pointer: coarse)').matches ?? false;
const TAP_SLOP = 10; // px a finger may move and still count as a tap
const DRAG_SLOP = 2; // px before a press on a note becomes a move
const DOUBLE_MS = 350; // two presses on one pin within this delete it

type Drag =
  | { kind: 'paint'; id: number; last: string }
  | { kind: 'move'; id: number; x: number; y: number; scroll: number; orig: Map<Note, Note>; dt: number; dp: number; began: boolean; clicked: Note; additive: boolean }
  | { kind: 'marquee'; id: number; x: number; y: number; rect: SVGRectElement; base: Set<Note>; moved: boolean }
  | { kind: 'scrub'; id: number }
  | { kind: 'tap'; id: number; x: number; y: number; cell: [number, number]; hit: Note | null }
  | { kind: 'pan'; id: number; x: number; scroll: number; samples: { x: number; t: number }[] };

export class PianoRoll {
  private song: Song | null = null;
  private selection = new Set<Note>();
  private overview: SVGSVGElement;
  private overviewBox: SVGRectElement = el('rect');
  private overviewHead: SVGLineElement = el('line');
  private scroller: HTMLDivElement;
  private labels: SVGSVGElement;
  private svg: SVGSVGElement;
  private notesLayer: SVGGElement = el('g');
  private playhead: SVGLineElement = el('line');
  private cursorLine: SVGLineElement = el('line');
  private cursorMark: SVGPathElement = el('path');
  /** Outline of the cell under the mouse in Draw, and of the keyboard's cell. */
  private hover: SVGRectElement = el('rect');
  private keyCell: SVGRectElement = el('rect');
  /** The tine the keyboard is on. */
  private keyPitch = 7;
  /** Where Play starts and Paste lands, in ticks. */
  cursor = 0;
  private labelW = 34;
  private rowH = 18;
  private cellW = 20;
  private axisH = 18;
  private overviewRowH = 3;
  private drag: Drag | null = null;
  private lastPress: { note: Note; time: number } | null = null;
  /** Last press on empty space, for double-click/double-tap to add a note in Select mode. */
  private lastEmpty: { key: string; time: number } | null = null;
  /** Latest pointer move while dragging, and the frame that scrolls when it nears an edge. */
  private lastMove: PointerEvent | null = null;
  private edgeRaf = 0;
  private glide = 0; // animation frame of a momentum scroll
  mode: RollMode = coarse() ? 'tap' : 'paint';
  /** Ticks a dragged note moves in: a step, ½, ¼ … or 1 for free dragging. */
  snap = TICKS_PER_STEP;
  /** Horizontal zoom on top of the fitted cell width. */
  zoom = 1;
  static readonly ZOOM_MIN = 0.5;
  static readonly ZOOM_MAX = 4;
  private onZoom: ((zoom: number) => void) | null = null;
  /** Scroll position to come back to after the roll has been hidden (another view on a phone). */
  private keptScroll = 0;

  constructor(private host: HTMLElement, private opts: PianoRollOptions) {
    this.overview = el('svg', { class: 'roll-overview', 'aria-label': 'Whole song overview' });
    this.scroller = document.createElement('div');
    this.scroller.className = 'roll-scroll';
    const inner = document.createElement('div');
    inner.className = 'roll-inner';
    this.labels = el('svg', { class: 'roll-labels', 'aria-hidden': 'true' });
    this.svg = el('svg', {
      class: 'roll', role: 'application', tabindex: 0,
      'aria-label': 'Piano roll. Arrow keys move, Enter adds or removes a pin.', 'aria-describedby': 'sel-info',
    });
    inner.append(this.labels, this.svg);
    this.scroller.append(inner);
    host.append(this.overview, this.scroller);

    this.svg.addEventListener('pointerdown', (e) => this.down(e));
    this.svg.addEventListener('pointermove', (e) => this.move(e));
    this.svg.addEventListener('pointerup', (e) => this.up(e));
    this.svg.addEventListener('pointercancel', () => this.cancel());
    this.svg.addEventListener('contextmenu', (e) => e.preventDefault());
    this.svg.addEventListener('pointerleave', () => this.showHover(null));
    this.svg.addEventListener('focus', () => this.setKeyboard(true));
    this.svg.addEventListener('blur', () => this.setKeyboard(false));
    this.svg.addEventListener('keydown', (e) => this.key(e));
    this.scroller.addEventListener('scroll', () => {
      if (this.scroller.clientWidth) this.keptScroll = this.scroller.scrollLeft;
      this.updateOverviewBox();
    }, { passive: true });
    this.overview.addEventListener('pointerdown', (e) => this.overviewDrag(e));
    this.overview.addEventListener('pointermove', (e) => e.buttons && this.overviewDrag(e));
    let width = 0;
    new ResizeObserver(() => {
      if (host.clientWidth === width) return; // only its width shapes the roll
      width = host.clientWidth;
      this.render();
    }).observe(host);
    this.applyMode();

    // Pinch on the roll zooms the timeline (Safari's gesture events; the page
    // itself does not zoom). Other browsers use the zoom buttons.
    let pinchStart = 1;
    let raf = 0;
    const gesture = (e: Event & { scale?: number; clientX?: number }) => {
      e.preventDefault();
      if (e.type === 'gesturestart') pinchStart = this.zoom;
      else if (e.scale) {
        const z = pinchStart * e.scale;
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(() => this.setZoom(z, e.clientX));
      }
    };
    for (const t of ['gesturestart', 'gesturechange', 'gestureend'])
      this.scroller.addEventListener(t, gesture as EventListener, { passive: false });
  }

  /** Listen for zoom changes (from pinches or calls). */
  onZoomChange(cb: (zoom: number) => void): void {
    this.onZoom = cb;
  }

  /** Zoom the timeline, keeping the step under `anchorX` (or the middle) in place. */
  setZoom(zoom: number, anchorX?: number): void {
    zoom = Math.max(PianoRoll.ZOOM_MIN, Math.min(PianoRoll.ZOOM_MAX, zoom));
    if (Math.abs(zoom - this.zoom) < 1e-3) return;
    const sc = this.scroller;
    const rect = sc.getBoundingClientRect();
    const ax = anchorX === undefined ? (sc.clientWidth + this.labelW) / 2 : anchorX - rect.left;
    const step = (sc.scrollLeft + ax - this.labelW) / this.cellW;
    this.zoom = zoom;
    this.render();
    sc.scrollLeft = step * this.cellW - (ax - this.labelW);
    this.updateOverviewBox();
    this.onZoom?.(zoom);
  }

  // ---------------------------------------------------------------- public API

  setSong(song: Song | null): void {
    if (song !== this.song) {
      this.selection.clear();
      if (song?.id !== this.song?.id) this.cursor = 0;
    }
    this.song = song;
    // Drop selected notes that no longer exist (after undo, text edits…).
    if (song) for (const n of this.selection) if (!song.notes.includes(n)) this.selection.delete(n);
    this.render();
    this.emitSelect();
  }

  setMode(mode: RollMode): void {
    this.mode = mode;
    this.applyMode();
  }

  selected(): Note[] {
    return this.song ? this.song.notes.filter((n) => this.selection.has(n)) : [];
  }

  selectAll(): void {
    if (!this.song) return;
    this.selection = new Set(this.song.notes);
    this.drawNotes();
    this.emitSelect();
  }

  clearSelection(): void {
    this.selection.clear();
    this.drawNotes();
    this.emitSelect();
  }

  /** Move the selection by `dt` ticks and `dp` tines. Returns false if it would leave the comb. */
  moveSelection(dt: number, dp: number): boolean {
    const sel = this.selected();
    if (!this.song || !sel.length || (!dt && !dp)) return false;
    if (sel.some((n) => n.p + dp < 0 || n.p + dp >= NOTE_COUNT)) return false;
    this.opts.onBegin();
    const total = songTicks(this.song);
    for (const n of sel) {
      n.t = (((n.t + dt) % total) + total) % total;
      n.p += dp;
    }
    if (dp && sel.length === 1) this.opts.onNote(sel[0].p);
    this.settle();
    return true;
  }

  /** Put selected notes back on the nearest whole step. */
  snapSelection(): void {
    const sel = this.selected().filter((n) => n.t % TICKS_PER_STEP !== 0);
    if (!this.song || !sel.length) return;
    this.opts.onBegin();
    const total = songTicks(this.song);
    for (const n of sel) n.t = (Math.round(n.t / TICKS_PER_STEP) * TICKS_PER_STEP) % total;
    this.settle();
  }

  deleteSelection(): void {
    if (!this.song || !this.selection.size) return;
    this.opts.onBegin();
    this.song.notes = this.song.notes.filter((n) => !this.selection.has(n));
    this.selection.clear();
    this.settle();
  }

  /** Move the cursor (where Play starts and Paste lands). */
  setCursor(tick: number): void {
    if (!this.song) return;
    const total = songTicks(this.song);
    this.cursor = ((Math.round(tick) % total) + total) % total;
    this.placeCursor();
    this.opts.onCursor?.(this.cursor);
  }

  private placeCursor(): void {
    const x = (this.cursor / TICKS_PER_STEP) * this.cellW;
    this.cursorLine.setAttribute('x1', String(x));
    this.cursorLine.setAttribute('x2', String(x));
    // A small flag under the bar numbers, right of the line so it is never cut off at the start.
    this.cursorMark.setAttribute('d', `M${x},-7 h7 l-7,7 z`);
    this.placeKeyCell();
  }

  private placeKeyCell(): void {
    const step = Math.floor(this.cursor / TICKS_PER_STEP);
    this.keyCell.setAttribute('x', String(step * this.cellW));
    this.keyCell.setAttribute('y', String((NOTE_COUNT - 1 - this.keyPitch) * this.rowH));
    this.keyCell.setAttribute('width', String(this.cellW));
    this.keyCell.setAttribute('height', String(this.rowH));
  }

  private showHover(cell: [number, number] | null): void {
    this.hover.setAttribute('visibility', cell ? 'visible' : 'hidden');
    if (!cell) return;
    this.hover.setAttribute('x', String(cell[1] * this.cellW));
    this.hover.setAttribute('y', String((NOTE_COUNT - 1 - cell[0]) * this.rowH));
    this.hover.setAttribute('width', String(this.cellW));
    this.hover.setAttribute('height', String(this.rowH));
  }

  /** Scroll sideways just enough to show a tick. */
  private reveal(tick: number): void {
    const sc = this.scroller;
    const x = (tick / TICKS_PER_STEP) * this.cellW;
    const view = sc.clientWidth - this.labelW;
    if (x < sc.scrollLeft) sc.scrollLeft = x - this.cellW;
    else if (x + this.cellW > sc.scrollLeft + view) sc.scrollLeft = x + 2 * this.cellW - view;
  }

  /** What the keyboard is pointing at, for screen readers. */
  get keyPosition(): { p: number; tick: number } {
    return { p: this.keyPitch, tick: Math.floor(this.cursor / TICKS_PER_STEP) * TICKS_PER_STEP };
  }

  /** True while the roll is being used from the keyboard, when its cell is outlined. */
  byKeyboard = false;
  private setKeyboard(on: boolean): void {
    this.byKeyboard = on;
    this.svg.classList.toggle('by-key', on);
  }

  private key(e: KeyboardEvent): void {
    const s = this.song;
    if (!s || this.selection.size || e.ctrlKey || e.metaKey || e.altKey) return;
    const { p, tick } = this.keyPosition;
    const jump = TICKS_PER_STEP * (e.shiftKey ? STEPS_PER_BEAT : 1);
    if (e.key === 'ArrowLeft') this.setCursor(tick - jump);
    else if (e.key === 'ArrowRight') this.setCursor(tick + jump);
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      this.keyPitch = Math.max(0, Math.min(NOTE_COUNT - 1, p + (e.key === 'ArrowUp' ? 1 : -1)));
      this.placeKeyCell();
      if (this.keyPitch !== p) this.opts.onNote(this.keyPitch);
      this.opts.onCursor?.(this.cursor);
    } else if (e.key === 'Enter') {
      const step = tick / TICKS_PER_STEP;
      const here = s.notes.find((n) => n.p === p && Math.floor(soundTick(s, n.t) / TICKS_PER_STEP) === step);
      if (here) this.remove(here);
      else {
        this.opts.onBegin();
        this.addAt(p, step);
        this.drawNotes();
        this.opts.onChange(s);
      }
    } else return;
    this.setKeyboard(true);
    this.opts.onCursor?.(this.cursor);
    this.reveal(this.cursor);
    e.preventDefault();
    e.stopPropagation();
  }

  /** Copy the selection as whole beats (keeping nudges), or null if nothing is selected. */
  copy(): Clip | null {
    const sel = this.selected();
    if (!sel.length) return null;
    const beat = TICKS_PER_STEP * STEPS_PER_BEAT;
    const ts = sel.map((n) => n.t);
    const anchor = Math.floor(Math.min(...ts) / beat) * beat;
    const span = Math.max(beat, Math.ceil((Math.max(...ts) - anchor + 1) / beat) * beat);
    return { notes: sel.map((n) => ({ p: n.p, dt: n.t - anchor })), span };
  }

  /** Copy, then delete the selection. */
  cut(): Clip | null {
    const clip = this.copy();
    if (clip) this.deleteSelection();
    return clip;
  }

  /**
   * Paste at a tick (the cursor by default). The pasted pins become the selection
   * and the cursor moves past them, so pasting again continues the pattern.
   * The record is a loop, so pins past the end wrap to the start.
   */
  paste(clip: Clip, at = this.cursor): void {
    if (!this.song || !clip.notes.length) return;
    this.opts.onBegin();
    const total = songTicks(this.song);
    const added = clip.notes.map((c) => ({ p: c.p, t: (at + c.dt) % total }));
    this.song.notes.push(...added);
    this.selection = new Set(added);
    this.settle();
    this.setCursor(at + clip.span);
  }

  /** Paste a copy of the selection straight after it. */
  duplicate(): void {
    const clip = this.copy();
    if (!clip) return;
    const beat = TICKS_PER_STEP * STEPS_PER_BEAT;
    const anchor = Math.floor(Math.min(...this.selected().map((n) => n.t)) / beat) * beat;
    this.paste(clip, anchor + clip.span);
  }

  /** Fractional tick for the playhead, or −1 to hide it. Keeps it in view. */
  setPlayhead(tick: number): void {
    if (!this.song || tick < 0) {
      this.playhead.setAttribute('visibility', 'hidden');
      this.overviewHead.setAttribute('visibility', 'hidden');
      return;
    }
    const x = (tick / TICKS_PER_STEP) * this.cellW;
    this.playhead.setAttribute('x1', String(x));
    this.playhead.setAttribute('x2', String(x));
    this.playhead.setAttribute('visibility', 'visible');
    const ox = (tick / songTicks(this.song)) * this.overviewWidth();
    this.overviewHead.setAttribute('x1', String(ox));
    this.overviewHead.setAttribute('x2', String(ox));
    this.overviewHead.setAttribute('visibility', 'visible');
    // Follow the playhead when the roll is wider than the screen.
    const sc = this.scroller;
    const view = sc.clientWidth - this.labelW;
    if (sc.scrollWidth > sc.clientWidth && (x < sc.scrollLeft || x > sc.scrollLeft + view - this.cellW)) {
      sc.scrollLeft = Math.max(0, x - this.cellW);
    }
  }

  // ---------------------------------------------------------------- drawing

  private applyMode(): void {
    this.svg.classList.toggle('mode-tap', this.mode === 'tap');
    this.svg.classList.toggle('mode-paint', this.mode === 'paint');
    this.svg.classList.toggle('mode-select', this.mode === 'select');
  }

  render(): void {
    const s = this.song;
    if (s && !this.host.clientWidth) return; // hidden: draw when shown again
    this.svg.replaceChildren();
    this.labels.replaceChildren();
    this.overview.replaceChildren();
    if (!s) return;
    const touch = coarse();
    this.axisH = touch ? 28 : 20; // the ruler: a finger-sized target on touch screens
    this.rowH = touch ? 26 : 19;
    const room = this.opts.height?.();
    if (room) {
      // Fill what is left of the screen, within comfortable row heights.
      const strip = NOTE_COUNT * this.overviewRowH + 10;
      this.rowH = Math.max(22, Math.min(34, Math.floor((room - strip - this.axisH) / NOTE_COUNT)));
    }
    const minCell = touch ? 30 : 7;
    const avail = Math.max(200, this.host.clientWidth - 2);
    const fitted = Math.max(minCell, Math.min(touch ? 40 : 28, (avail - this.labelW) / s.length));
    this.cellW = fitted * this.zoom;
    const rows = NOTE_NAMES.length;
    const w = s.length * this.cellW;
    const h = rows * this.rowH + this.axisH + 1; // room for the bottom line
    const gridH = rows * this.rowH;
    this.svg.setAttribute('width', String(w));
    this.svg.setAttribute('height', String(h));
    // The grid starts at y = 0; the ruler sits above it, at negative y.
    this.svg.setAttribute('viewBox', `0 ${-this.axisH} ${w} ${h}`);
    this.labels.setAttribute('width', String(this.labelW));
    this.labels.setAttribute('height', String(h));
    this.labels.setAttribute('viewBox', `0 ${-this.axisH} ${this.labelW} ${h}`);

    const grid = el('g', { class: 'grid' });
    // Horizontal hairlines between tines; a firmer line under each C (octave floor).
    for (let r = 0; r <= rows; r++) {
      const y = r * this.rowH;
      const noteAbove = rows - r; // index of the note whose row ends at y
      const octave = r === rows || NOTE_NAMES[noteAbove]?.startsWith('C');
      grid.append(el('line', { x1: 0, x2: w, y1: y, y2: y, class: octave ? 'h8' : 'h' }));
    }
    // Vertical hairlines: each sixteenth faint, each beat firmer, each bar firmest.
    for (let c = 0; c <= s.length; c++) {
      const x = c * this.cellW;
      const cls = c % STEPS_PER_BAR === 0 ? 'v16' : c % STEPS_PER_BEAT === 0 ? 'v4' : 'v';
      grid.append(el('line', { x1: x, x2: x, y1: 0, y2: gridH, class: cls }));
    }
    this.svg.append(grid);

    // Note names, direct on the axis, in their own sticky column.
    const labels = el('g', { class: 'labels' });
    for (let n = 0; n < rows; n++) {
      const t = el('text', {
        x: this.labelW - 6, y: (rows - 1 - n) * this.rowH + this.rowH / 2,
        'text-anchor': 'end', 'dominant-baseline': 'central',
        class: NOTE_NAMES[n].startsWith('C') ? 'c' : '',
      });
      t.textContent = NOTE_NAMES[n];
      labels.append(t);
    }
    this.labels.append(labels);

    // Bar numbers at the start of each 4/4 bar (beats too when there is room).
    const steps = el('g', { class: 'labels' });
    const beatRoom = this.cellW * STEPS_PER_BEAT >= 34;
    for (let c = 0; c < s.length; c += STEPS_PER_BEAT) {
      const bar = Math.floor(c / STEPS_PER_BAR) + 1;
      const beat = (c % STEPS_PER_BAR) / STEPS_PER_BEAT + 1;
      if (beat !== 1 && !beatRoom) continue;
      const t = el('text', { x: c * this.cellW + 3, y: -9, class: beat === 1 ? 'step bar' : 'step' });
      t.textContent = beat === 1 ? String(bar) : `${bar}.${beat}`;
      steps.append(t);
    }
    this.svg.append(steps);

    this.hover = el('rect', { class: 'hover', visibility: 'hidden' });
    this.notesLayer = el('g', { class: 'notes' });
    this.keyCell = el('rect', { class: 'key-cell' });
    this.svg.append(this.hover, this.notesLayer, this.keyCell);
    // The ruler (bar numbers) sets the cursor; the cursor is a dashed line with a marker on the ruler.
    this.svg.append(el('rect', { class: 'ruler', x: 0, y: -this.axisH, width: w, height: this.axisH }));
    this.cursorLine = el('line', { class: 'cursor', y1: 0, y2: gridH });
    this.cursorMark = el('path', { class: 'cursor-mark' });
    this.svg.append(this.cursorLine, this.cursorMark);
    this.cursor = Math.min(this.cursor, songTicks(s) - 1);
    this.placeCursor();
    this.playhead = el('line', { class: 'playhead', y1: 0, y2: gridH, visibility: 'hidden' });
    this.svg.append(this.playhead);
    this.drawNotes();
    if (this.scroller.scrollLeft !== this.keptScroll) this.scroller.scrollLeft = this.keptScroll;
  }

  /** Left edge (px) of a note as it sounds, i.e. after swing. */
  private noteX(n: Note): number {
    return (soundTick(this.song!, n.t) / TICKS_PER_STEP) * this.cellW;
  }

  private drawNotes(): void {
    const s = this.song!;
    this.notesLayer.replaceChildren();
    const rows = NOTE_NAMES.length;
    const pad = Math.min(2, this.cellW * 0.12);
    // Chords the player probably cannot sound are drawn in the accent colour,
    // with a short bar above them on the ruler.
    const crowded = crowdedTimes(s);
    for (const { t } of crowded) {
      const x = (t / TICKS_PER_STEP) * this.cellW;
      this.notesLayer.append(
        el('line', { class: 'crowd', x1: x + pad, x2: x + this.cellW - pad, y1: -2, y2: -2 }),
      );
    }
    const tight = this.opts.tooClose?.(s) ?? new Set<Note>();
    for (const n of s.notes) {
      const sounding = soundTick(s, n.t);
      const cls = [
        tight.has(n) ? 'tight' : '',
        inCrowd(crowded, sounding) ? 'crowd' : '',
        this.selection.has(n) ? 'sel' : '',
        sounding % TICKS_PER_STEP ? 'off' : '',
      ].join(' ').trim();
      this.notesLayer.append(
        el('rect', {
          x: this.noteX(n) + pad,
          y: (rows - 1 - n.p) * this.rowH + 3,
          width: this.cellW - 2 * pad,
          height: this.rowH - 6,
          rx: 2,
          class: cls,
        }),
      );
    }
    this.drawOverview();
  }

  private overviewWidth(): number {
    return Math.max(100, this.host.clientWidth - 2);
  }

  /** Whole-song strip, drawn only when the roll does not fit on screen. */
  private drawOverview(): void {
    const s = this.song!;
    this.overview.replaceChildren();
    const fits = this.labelW + s.length * this.cellW <= this.host.clientWidth + 1;
    this.overview.style.display = fits ? 'none' : '';
    if (fits) return;
    const W = this.overviewWidth();
    const rows = NOTE_NAMES.length;
    const H = rows * this.overviewRowH;
    this.overview.setAttribute('width', String(W));
    this.overview.setAttribute('height', String(H + 2));
    this.overview.setAttribute('viewBox', `0 -1 ${W} ${H + 2}`);
    const total = songTicks(s);
    const sw = W / s.length;
    const crowded = crowdedTimes(s);
    const g = el('g', { class: 'ov-notes' });
    for (const n of s.notes) {
      const t = soundTick(s, n.t);
      g.append(el('rect', {
        x: (t / total) * W, y: (rows - 1 - n.p) * this.overviewRowH,
        width: Math.max(1, sw - 0.5), height: this.overviewRowH - 0.6,
        class: [inCrowd(crowded, t) ? 'crowd' : '', this.selection.has(n) ? 'sel' : ''].join(' ').trim(),
      }));
    }
    this.overview.append(el('line', { class: 'ov-base', x1: 0, x2: W, y1: H, y2: H }), g);
    this.overviewBox = el('rect', { class: 'ov-view', y: -0.5, height: H + 1 });
    this.overviewHead = el('line', { class: 'ov-head', y1: -1, y2: H + 1, visibility: 'hidden' });
    this.overview.append(this.overviewBox, this.overviewHead);
    this.updateOverviewBox();
  }

  private updateOverviewBox(): void {
    const s = this.song;
    if (!s || this.overview.style.display === 'none') return;
    const W = this.overviewWidth();
    const total = s.length * this.cellW;
    const view = this.scroller.clientWidth - this.labelW;
    this.overviewBox.setAttribute('x', String((this.scroller.scrollLeft / total) * W));
    this.overviewBox.setAttribute('width', String(Math.min(W, (view / total) * W)));
  }

  private overviewDrag(e: PointerEvent): void {
    const s = this.song;
    if (!s) return;
    e.preventDefault();
    if (e.type === 'pointerdown') {
      try { this.overview.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    }
    const rect = this.overview.getBoundingClientRect();
    const frac = (e.clientX - rect.left) / rect.width;
    const view = this.scroller.clientWidth - this.labelW;
    this.scroller.scrollLeft = frac * s.length * this.cellW - view / 2;
  }

  // ---------------------------------------------------------------- editing helpers

  private emitSelect(): void {
    this.opts.onSelect(this.selected());
  }

  /**
   * After notes moved: a moved note replaces any other note it landed on,
   * notes are re-sorted, and listeners are told.
   */
  private settle(): void {
    const s = this.song!;
    const taken = new Map<string, Note>();
    // Selected (moved) notes claim their spots first.
    for (const n of [...s.notes].sort((a, b) => Number(this.selection.has(b)) - Number(this.selection.has(a)))) {
      const key = `${n.p}:${n.t}`;
      if (!taken.has(key)) taken.set(key, n);
    }
    s.notes = s.notes.filter((n) => taken.get(`${n.p}:${n.t}`) === n).sort((a, b) => a.t - b.t || a.p - b.p);
    for (const n of this.selection) if (!s.notes.includes(n)) this.selection.delete(n);
    this.drawNotes();
    this.opts.onChange(s);
    this.emitSelect();
  }

  private local(e: PointerEvent | MouseEvent): { x: number; y: number } {
    const rect = this.svg.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top - this.axisH };
  }

  /** [pitch, step] of the grid cell under the pointer. */
  private cellAt(e: PointerEvent | MouseEvent): [number, number] | null {
    const s = this.song;
    if (!s) return null;
    const { x, y } = this.local(e);
    const c = Math.floor(x / this.cellW);
    const r = Math.floor(y / this.rowH);
    const rows = NOTE_NAMES.length;
    if (c < 0 || c >= s.length || r < 0 || r >= rows) return null;
    return [rows - 1 - r, c];
  }

  /** The note drawn under the pointer, if any. */
  private noteAt(e: PointerEvent | MouseEvent): Note | null {
    const s = this.song;
    if (!s) return null;
    const { x, y } = this.local(e);
    const p = NOTE_NAMES.length - 1 - Math.floor(y / this.rowH);
    let best: Note | null = null;
    for (const n of s.notes) {
      if (n.p !== p) continue;
      const nx = this.noteX(n);
      if (x >= nx && x < nx + this.cellW) best = n; // later notes are drawn on top
    }
    return best;
  }

  /** Add a note on the grid at a cell, unless one already sounds in that cell. */
  private addAt(p: number, step: number): Note | null {
    const s = this.song!;
    const t = step * TICKS_PER_STEP;
    const exists = s.notes.some((n) => n.p === p && Math.floor(soundTick(s, n.t) / TICKS_PER_STEP) === step);
    if (exists) return null;
    const note = { p, t };
    s.notes.push(note);
    s.notes.sort((a, b) => a.t - b.t || a.p - b.p);
    this.opts.onNote(p);
    return note;
  }

  private remove(n: Note): void {
    this.opts.onBegin();
    this.song!.notes = this.song!.notes.filter((x) => x !== n);
    this.selection.delete(n);
    this.settle();
  }

  // ---------------------------------------------------------------- pointer handling

  /** Tick under the pointer, on the nearest whole step, for placing the cursor. */
  private tickAt(e: PointerEvent): number {
    const raw = (this.local(e).x / this.cellW) * TICKS_PER_STEP;
    return Math.max(0, Math.round(raw / TICKS_PER_STEP) * TICKS_PER_STEP);
  }

  private onRuler(e: PointerEvent): boolean {
    return this.local(e).y < 0;
  }

  private down(e: PointerEvent): void {
    cancelAnimationFrame(this.glide);
    this.showHover(null);
    // Take the focus off any text field, so Delete and the arrows act on the pins.
    this.setKeyboard(false);
    this.svg.focus({ preventScroll: true });
    this.setKeyboard(false);
    const s = this.song;
    if (s && this.onRuler(e)) {
      // The ruler places the cursor. With touch in Scroll mode a swipe still scrolls.
      if (this.mode === 'tap' && e.pointerType !== 'mouse') {
        this.drag = { kind: 'tap', id: e.pointerId, x: e.clientX, y: e.clientY, cell: [-1, 0], hit: null };
        return;
      }
      e.preventDefault();
      try { this.svg.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
      this.drag = { kind: 'scrub', id: e.pointerId };
      this.setCursor(this.tickAt(e));
      return;
    }
    const cell = this.cellAt(e);
    if (!s || !cell) return;
    const hit = this.noteAt(e);

    // Touch in tap mode: let the browser scroll; decide on pointerup.
    if (this.mode === 'tap' && e.pointerType !== 'mouse') {
      const { clientX: x, clientY: y } = e;
      this.drag = { kind: 'tap', id: e.pointerId, x, y, cell, hit };
      return;
    }
    e.preventDefault();
    try { this.svg.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }

    // Right-click, Alt-click or a double-click on a pin deletes it. (The browser's own
    // dblclick event does not fire once the first press is captured for dragging.)
    const now = performance.now();
    const double = hit && this.lastPress?.note === hit && now - this.lastPress.time < DOUBLE_MS;
    this.lastPress = hit ? { note: hit, time: now } : null;
    if (hit && (e.button === 2 || e.altKey || double)) {
      this.lastPress = null;
      this.remove(hit);
      return;
    }
    const additive = e.shiftKey || e.ctrlKey || e.metaKey;
    if (hit) {
      if (additive) {
        if (this.selection.has(hit)) this.selection.delete(hit);
        else this.selection.add(hit);
      } else if (!this.selection.has(hit)) {
        this.selection = new Set([hit]);
      }
      this.opts.onNote(hit.p);
      this.drawNotes();
      this.emitSelect();
      if (!this.selection.has(hit)) return;
      const orig = new Map<Note, Note>();
      for (const n of this.selection) orig.set(n, { ...n });
      this.drag = { kind: 'move', id: e.pointerId, x: e.clientX, y: e.clientY, scroll: this.scroller.scrollLeft, orig, dt: 0, dp: 0, began: false, clicked: hit, additive };
      return;
    }
    // Select mode: empty space starts a selection box (Shift/Ctrl/⌘ add to the
    // selection); a double press on an empty cell adds a note instead.
    // Draw mode: Shift-drag gives a box too.
    if (this.mode === 'select') {
      const key = `${cell[0]}:${cell[1]}`;
      const dbl = this.lastEmpty?.key === key && now - this.lastEmpty.time < DOUBLE_MS;
      this.lastEmpty = dbl ? null : { key, time: now };
      if (dbl) {
        this.opts.onBegin();
        const note = this.addAt(cell[0], cell[1]);
        this.selection = new Set(note ? [note] : []);
        this.drawNotes();
        this.opts.onChange(s);
        this.emitSelect();
        return;
      }
    }
    if (this.mode === 'select' || e.shiftKey) {
      const { x, y } = this.local(e);
      const rect = el('rect', { class: 'marquee', x, y, width: 0, height: 0 });
      this.svg.append(rect);
      this.drag = { kind: 'marquee', id: e.pointerId, x, y, rect, base: new Set(additive ? this.selection : []), moved: false };
      // A press without a drag clears the selection (unless adding to it).
      if (!additive && this.selection.size) {
        this.selection = new Set();
        this.drawNotes();
        this.emitSelect();
      }
      return;
    }
    // Empty cell: add a note, select it, and keep adding while dragging.
    this.opts.onBegin();
    const note = this.addAt(cell[0], cell[1]);
    this.selection = new Set(note ? [note] : []);
    this.drag = { kind: 'paint', id: e.pointerId, last: `${cell[0]}:${cell[1]}` };
    this.drawNotes();
    this.opts.onChange(s);
    this.emitSelect();
  }

  private move(e: PointerEvent): void {
    const d = this.drag;
    if (!d && e.pointerType === 'mouse') this.showHover(this.mode === 'paint' && !this.noteAt(e) ? this.cellAt(e) : null);
    if (!d || d.id !== e.pointerId || !this.song) return;
    switch (d.kind) {
      case 'tap': {
        // The browser scrolls the page vertically (touch-action: pan-y). A swipe that is
        // mostly sideways is ours: it scrolls the roll, locked to that axis.
        const dx = e.clientX - d.x, dy = e.clientY - d.y;
        if (Math.hypot(dx, dy) <= TAP_SLOP) return;
        if (Math.abs(dx) > Math.abs(dy)) {
          try { this.svg.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
          this.drag = { kind: 'pan', id: d.id, x: d.x, scroll: this.scroller.scrollLeft, samples: [{ x: e.clientX, t: e.timeStamp }] };
          this.scroller.scrollLeft -= dx;
        } else {
          this.drag = null;
        }
        return;
      }
      case 'scrub':
        this.setCursor(this.tickAt(e));
        return;
      case 'pan': {
        this.scroller.scrollLeft = d.scroll - (e.clientX - d.x);
        d.samples.push({ x: e.clientX, t: e.timeStamp });
        if (d.samples.length > 6) d.samples.shift();
        return;
      }
      case 'paint': {
        const cell = this.cellAt(e);
        if (!cell) return;
        const key = `${cell[0]}:${cell[1]}`;
        if (key === d.last) return;
        d.last = key;
        if (this.addAt(cell[0], cell[1])) {
          this.drawNotes();
          this.opts.onChange(this.song);
        }
        return;
      }
      case 'marquee': {
        this.followEdge(e);
        const { x, y } = this.local(e);
        const x0 = Math.min(x, d.x), x1 = Math.max(x, d.x), y0 = Math.min(y, d.y), y1 = Math.max(y, d.y);
        d.rect.setAttribute('x', String(x0));
        d.rect.setAttribute('y', String(y0));
        d.rect.setAttribute('width', String(x1 - x0));
        d.rect.setAttribute('height', String(y1 - y0));
        if (x1 - x0 > 3 || y1 - y0 > 3) d.moved = true;
        const rows = NOTE_NAMES.length;
        const next = new Set(d.base);
        for (const n of this.song.notes) {
          const nx = this.noteX(n), ny = (rows - 1 - n.p) * this.rowH;
          if (nx < x1 && nx + this.cellW > x0 && ny < y1 && ny + this.rowH > y0) next.add(n);
        }
        this.selection = next;
        this.drawNotes();
        d.rect.remove();
        this.svg.append(d.rect);
        this.emitSelect();
        return;
      }
      case 'move': {
        // Count any scrolling since the press as distance moved.
        const dx = e.clientX - d.x + (this.scroller.scrollLeft - d.scroll), dy = e.clientY - d.y;
        if (d.began) this.followEdge(e);
        if (!d.began && Math.hypot(dx, dy) < DRAG_SLOP) return;
        const total = songTicks(this.song);
        let dt = Math.round(((dx / this.cellW) * TICKS_PER_STEP) / this.snap) * this.snap;
        let dp = -Math.round(dy / this.rowH);
        // Keep every moved note on the comb.
        const ps = [...d.orig.values()].map((n) => n.p);
        dp = Math.max(-Math.min(...ps), Math.min(NOTE_COUNT - 1 - Math.max(...ps), dp));
        dt = ((dt % total) + total) % total;
        if (dt === d.dt && dp === d.dp) return;
        if (!d.began) {
          this.opts.onBegin();
          d.began = true;
        }
        const pitchChanged = dp !== d.dp;
        d.dt = dt;
        d.dp = dp;
        for (const [n, o] of d.orig) {
          n.t = (o.t + dt) % total;
          n.p = o.p + dp;
        }
        if (pitchChanged) this.opts.onNote(d.clicked.p);
        this.drawNotes();
        return;
      }
    }
  }

  /**
   * While a box or pins are dragged near the left or right edge of the roll,
   * scroll it (faster the closer the pointer) so a drag can reach any bar.
   */
  private followEdge(e: PointerEvent): void {
    this.lastMove = e;
    if (this.edgeRaf) return;
    this.edgeRaf = requestAnimationFrame(() => {
      this.edgeRaf = 0;
      const ev = this.lastMove;
      const d = this.drag;
      if (!ev || !d || (d.kind !== 'marquee' && d.kind !== 'move')) return;
      const r = this.scroller.getBoundingClientRect();
      const left = r.left + this.labelW, right = r.right, zone = 36;
      const v = ev.clientX < left + zone ? ev.clientX - (left + zone) : ev.clientX > right - zone ? ev.clientX - (right - zone) : 0;
      if (!v) return;
      const before = this.scroller.scrollLeft;
      this.scroller.scrollLeft += Math.max(-24, Math.min(24, v * 0.5));
      if (this.scroller.scrollLeft !== before) this.move(ev); // re-run the drag; it schedules the next frame
    });
  }

  private stopEdge(): void {
    cancelAnimationFrame(this.edgeRaf);
    this.edgeRaf = 0;
    this.lastMove = null;
  }

  private up(e: PointerEvent): void {
    const d = this.drag;
    if (!d || d.id !== e.pointerId || !this.song) return;
    this.drag = null;
    this.stopEdge();
    switch (d.kind) {
      case 'tap': {
        if (d.cell[0] === -1) {
          this.setCursor(this.tickAt(e));
          return;
        }
        if (d.hit) {
          if (this.selection.has(d.hit)) this.selection.delete(d.hit);
          else this.selection.add(d.hit);
          this.opts.onNote(d.hit.p);
          this.drawNotes();
          this.emitSelect();
        } else {
          this.opts.onBegin();
          const note = this.addAt(d.cell[0], d.cell[1]);
          this.selection = new Set(note ? [note] : []);
          this.drawNotes();
          this.opts.onChange(this.song);
          this.emitSelect();
        }
        return;
      }
      case 'marquee':
        d.rect.remove();
        // In Select, a click on empty space (no box drawn) also places the cursor there.
        if (!d.moved && this.mode === 'select') this.setCursor(this.tickAt(e));
        return;
      case 'scrub':
        return;
      case 'move':
        if (d.began) this.settle();
        else if (!d.additive) {
          // A plain click on a note of a larger selection selects just that note.
          this.selection = new Set([d.clicked]);
          this.drawNotes();
          this.emitSelect();
        }
        return;
      case 'paint':
        return;
      case 'pan':
        this.momentum(d.samples, e.timeStamp);
        return;
    }
  }

  /** Keep a flicked roll gliding and slow it down smoothly, like a native scroll view. */
  private momentum(samples: { x: number; t: number }[], now: number): void {
    const recent = samples.filter((s) => now - s.t < 100);
    if (recent.length < 2) return;
    const a = recent[0], b = recent[recent.length - 1];
    let v = (b.x - a.x) / Math.max(1, b.t - a.t); // px per ms, finger direction
    let last = performance.now();
    const step = (t: number) => {
      const dt = Math.min(40, t - last);
      last = t;
      const before = this.scroller.scrollLeft;
      this.scroller.scrollLeft = before - v * dt;
      v *= Math.pow(0.995, dt);
      if (Math.abs(v) > 0.02 && this.scroller.scrollLeft !== before) this.glide = requestAnimationFrame(step);
    };
    this.glide = requestAnimationFrame(step);
  }

  private cancel(): void {
    const d = this.drag;
    this.drag = null;
    this.stopEdge();
    if (d?.kind === 'marquee') d.rect.remove();
    if (d?.kind === 'move' && d.began) this.settle();
  }

}
