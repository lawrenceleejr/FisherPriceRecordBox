// Piano-roll editor drawn in SVG. Rows are comb tines (highest at top),
// columns are steps. Ink is spent on the notes; the grid is hairlines.
//
// Layout inside the host:
//   overview  – the whole song at a glance, with a box for the visible part
//               (shown only when the roll is wider than the screen)
//   scroller  – horizontally scrolling area holding
//     labels  – note names, sticky on the left
//     grid    – the editable steps

import { crowdedSteps, NOTE_NAMES, STEPS_PER_BAR, STEPS_PER_BEAT, type Song } from './songs';

const SVG = 'http://www.w3.org/2000/svg';
const el = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}) => {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
};

/**
 * 'paint': press and drag paints pins (mouse default).
 * 'tap':   drag scrolls the page and the roll; a tap toggles one pin (touch default).
 */
export type RollMode = 'paint' | 'tap';

export interface PianoRollOptions {
  onChange(song: Song): void;
  /** Called once at the start of each click or drag, before anything changes. */
  onBegin(): void;
  onNote(note: number): void;
}

const coarse = () => window.matchMedia?.('(pointer: coarse)').matches ?? false;
const TAP_SLOP = 10; // px a finger may move and still count as a tap

export class PianoRoll {
  private song: Song | null = null;
  private overview: SVGSVGElement;
  private overviewBox: SVGRectElement = el('rect');
  private overviewHead: SVGLineElement = el('line');
  private scroller: HTMLDivElement;
  private labels: SVGSVGElement;
  private svg: SVGSVGElement;
  private notesLayer: SVGGElement = el('g');
  private playhead: SVGLineElement = el('line');
  private labelW = 34;
  private rowH = 18;
  private cellW = 20;
  private axisH = 18;
  private overviewRowH = 3;
  private painting: boolean | null = null;
  private lastCell = '';
  private tap: { id: number; x: number; y: number; cell: [number, number] } | null = null;
  mode: RollMode = coarse() ? 'tap' : 'paint';

  constructor(private host: HTMLElement, private opts: PianoRollOptions) {
    this.overview = el('svg', { class: 'roll-overview', 'aria-label': 'Whole song overview' });
    this.scroller = document.createElement('div');
    this.scroller.className = 'roll-scroll';
    const inner = document.createElement('div');
    inner.className = 'roll-inner';
    this.labels = el('svg', { class: 'roll-labels', 'aria-hidden': 'true' });
    this.svg = el('svg', { class: 'roll', role: 'grid', 'aria-label': 'Piano roll' });
    inner.append(this.labels, this.svg);
    this.scroller.append(inner);
    host.append(this.overview, this.scroller);

    this.svg.addEventListener('pointerdown', (e) => this.down(e));
    this.svg.addEventListener('pointermove', (e) => this.move(e));
    this.svg.addEventListener('pointerup', (e) => this.up(e));
    this.svg.addEventListener('pointercancel', () => (this.tap = null));
    window.addEventListener('pointerup', () => (this.painting = null));
    this.scroller.addEventListener('scroll', () => this.updateOverviewBox(), { passive: true });
    this.overview.addEventListener('pointerdown', (e) => this.overviewDrag(e));
    this.overview.addEventListener('pointermove', (e) => e.buttons && this.overviewDrag(e));
    new ResizeObserver(() => this.render()).observe(host);
    this.applyMode();
  }

  setSong(song: Song | null): void {
    this.song = song;
    this.render();
  }

  setMode(mode: RollMode): void {
    this.mode = mode;
    this.applyMode();
  }

  private applyMode(): void {
    this.svg.classList.toggle('mode-tap', this.mode === 'tap');
    this.svg.classList.toggle('mode-paint', this.mode === 'paint');
  }

  /** Fractional step for the playhead, or −1 to hide it. Keeps it in view. */
  setPlayhead(step: number): void {
    if (!this.song || step < 0) {
      this.playhead.setAttribute('visibility', 'hidden');
      this.overviewHead.setAttribute('visibility', 'hidden');
      return;
    }
    const x = step * this.cellW;
    this.playhead.setAttribute('x1', String(x));
    this.playhead.setAttribute('x2', String(x));
    this.playhead.setAttribute('visibility', 'visible');
    const ox = (step / this.song.length) * this.overviewWidth();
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

  render(): void {
    const s = this.song;
    this.svg.replaceChildren();
    this.labels.replaceChildren();
    this.overview.replaceChildren();
    if (!s) return;
    const touch = coarse();
    this.rowH = touch ? 26 : 18;
    const minCell = touch ? 30 : 7;
    const avail = Math.max(200, this.host.clientWidth - 2);
    this.cellW = Math.max(minCell, Math.min(touch ? 40 : 28, (avail - this.labelW) / s.length));
    const rows = NOTE_NAMES.length;
    const w = s.length * this.cellW;
    const h = rows * this.rowH + this.axisH;
    const gridH = rows * this.rowH;
    this.svg.setAttribute('width', String(w));
    this.svg.setAttribute('height', String(h));
    this.svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    this.labels.setAttribute('width', String(this.labelW));
    this.labels.setAttribute('height', String(h));
    this.labels.setAttribute('viewBox', `0 0 ${this.labelW} ${h}`);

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
      const t = el('text', { x: c * this.cellW + 2, y: gridH + 13, class: beat === 1 ? 'step bar' : 'step' });
      t.textContent = beat === 1 ? String(bar) : `${bar}.${beat}`;
      steps.append(t);
    }
    this.svg.append(steps);

    this.notesLayer = el('g', { class: 'notes' });
    this.svg.append(this.notesLayer);
    this.playhead = el('line', { class: 'playhead', y1: 0, y2: gridH, visibility: 'hidden' });
    this.svg.append(this.playhead);
    this.drawNotes();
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
    const sw = W / s.length;
    const crowded = new Set(crowdedSteps(s).map((c) => c.step));
    const g = el('g', { class: 'ov-notes' });
    for (let n = 0; n < rows; n++)
      for (let c = 0; c < s.length; c++)
        if (s.grid[n][c])
          g.append(el('rect', {
            x: c * sw, y: (rows - 1 - n) * this.overviewRowH,
            width: Math.max(1, sw - 0.5), height: this.overviewRowH - 0.6,
            class: crowded.has(c) ? 'crowd' : '',
          }));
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

  private drawNotes(): void {
    const s = this.song!;
    this.notesLayer.replaceChildren();
    const rows = NOTE_NAMES.length;
    const pad = Math.min(2, this.cellW * 0.12);
    // Chords the player probably cannot sound are drawn in the accent colour,
    // with a short bar under the column on the step axis.
    const crowded = new Set(crowdedSteps(s).map((c) => c.step));
    for (const c of crowded) {
      this.notesLayer.append(
        el('line', {
          class: 'crowd',
          x1: c * this.cellW + pad, x2: (c + 1) * this.cellW - pad,
          y1: rows * this.rowH + 2, y2: rows * this.rowH + 2,
        }),
      );
    }
    for (let n = 0; n < rows; n++) {
      for (let c = 0; c < s.length; c++) {
        if (!s.grid[n][c]) continue;
        this.notesLayer.append(
          el('rect', {
            x: c * this.cellW + pad,
            y: (rows - 1 - n) * this.rowH + 3,
            width: this.cellW - 2 * pad,
            height: this.rowH - 6,
            rx: 2,
            class: crowded.has(c) ? 'crowd' : '',
          }),
        );
      }
    }
    this.drawOverview();
  }

  private cellAt(e: PointerEvent): [number, number] | null {
    const s = this.song;
    if (!s) return null;
    const rect = this.svg.getBoundingClientRect();
    const c = Math.floor((e.clientX - rect.left) / this.cellW);
    const r = Math.floor((e.clientY - rect.top) / this.rowH);
    const rows = NOTE_NAMES.length;
    if (c < 0 || c >= s.length || r < 0 || r >= rows) return null;
    return [rows - 1 - r, c];
  }

  private down(e: PointerEvent): void {
    const cell = this.cellAt(e);
    if (!cell || !this.song) return;
    // Touch in tap mode: let the browser scroll; decide on pointerup.
    if (this.mode === 'tap' && e.pointerType !== 'mouse') {
      this.tap = { id: e.pointerId, x: e.clientX, y: e.clientY, cell };
      return;
    }
    e.preventDefault();
    try { this.svg.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    const [n, c] = cell;
    this.opts.onBegin();
    this.painting = e.shiftKey || e.button === 2 ? false : !this.song.grid[n][c];
    this.lastCell = '';
    this.paint(n, c);
  }

  private move(e: PointerEvent): void {
    if (this.tap && e.pointerId === this.tap.id) {
      if (Math.hypot(e.clientX - this.tap.x, e.clientY - this.tap.y) > TAP_SLOP) this.tap = null;
      return;
    }
    if (this.painting === null) return;
    const cell = this.cellAt(e);
    if (cell) this.paint(cell[0], cell[1]);
  }

  private up(e: PointerEvent): void {
    const t = this.tap;
    this.tap = null;
    if (!t || t.id !== e.pointerId || !this.song) return;
    const [n, c] = t.cell;
    this.opts.onBegin();
    this.painting = !this.song.grid[n][c];
    this.lastCell = '';
    this.paint(n, c);
    this.painting = null;
  }

  private paint(n: number, c: number): void {
    const key = `${n}:${c}`;
    if (key === this.lastCell || !this.song) return;
    this.lastCell = key;
    if (this.song.grid[n][c] === this.painting) return;
    this.song.grid[n][c] = this.painting!;
    if (this.painting) this.opts.onNote(n);
    this.drawNotes();
    this.opts.onChange(this.song);
  }
}
