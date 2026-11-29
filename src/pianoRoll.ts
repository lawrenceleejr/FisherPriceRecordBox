// Piano-roll editor drawn in SVG. Rows are comb tines (highest at top),
// columns are steps. Ink is spent on the notes; the grid is hairlines.

import { crowdedSteps, NOTE_NAMES, type Song } from './songs';

const SVG = 'http://www.w3.org/2000/svg';
const el = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}) => {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
};

export interface PianoRollOptions {
  onChange(song: Song): void;
  /** Called once at the start of each click or drag, before anything changes. */
  onBegin(): void;
  onNote(note: number): void;
}

export class PianoRoll {
  private song: Song | null = null;
  private svg: SVGSVGElement;
  private notesLayer: SVGGElement;
  private playhead: SVGLineElement;
  private labelW = 34;
  private rowH = 18;
  private cellW = 20;
  private axisH = 18;
  private painting: boolean | null = null;
  private lastCell = '';

  constructor(private host: HTMLElement, private opts: PianoRollOptions) {
    this.svg = el('svg', { class: 'roll', role: 'grid', 'aria-label': 'Piano roll' });
    this.notesLayer = el('g');
    this.playhead = el('line', { class: 'playhead', visibility: 'hidden' });
    host.append(this.svg);
    this.svg.addEventListener('pointerdown', (e) => this.down(e));
    this.svg.addEventListener('pointermove', (e) => this.move(e));
    window.addEventListener('pointerup', () => (this.painting = null));
    new ResizeObserver(() => this.render()).observe(host);
  }

  setSong(song: Song | null): void {
    this.song = song;
    this.render();
  }

  /** Fractional step for the playhead, or −1 to hide it. */
  setPlayhead(step: number): void {
    if (!this.song || step < 0) {
      this.playhead.setAttribute('visibility', 'hidden');
      return;
    }
    const x = this.labelW + step * this.cellW;
    this.playhead.setAttribute('x1', String(x));
    this.playhead.setAttribute('x2', String(x));
    this.playhead.setAttribute('visibility', 'visible');
  }

  render(): void {
    const s = this.song;
    this.svg.replaceChildren();
    if (!s) return;
    const avail = Math.max(200, this.host.clientWidth - 2);
    this.cellW = Math.max(9, Math.min(28, (avail - this.labelW) / s.length));
    const rows = NOTE_NAMES.length;
    const w = this.labelW + s.length * this.cellW;
    const h = rows * this.rowH + this.axisH;
    this.svg.setAttribute('width', String(w));
    this.svg.setAttribute('height', String(h));
    this.svg.setAttribute('viewBox', `0 0 ${w} ${h}`);

    const grid = el('g', { class: 'grid' });
    // Horizontal hairlines between tines; a firmer line under each C (octave floor).
    for (let r = 0; r <= rows; r++) {
      const y = r * this.rowH;
      const noteAbove = rows - r; // index of the note whose row ends at y
      const octave = r === rows || NOTE_NAMES[noteAbove]?.startsWith('C');
      grid.append(el('line', { x1: this.labelW, x2: w, y1: y, y2: y, class: octave ? 'h8' : 'h' }));
    }
    // Vertical hairlines: every step faint, every 4th firmer.
    for (let c = 0; c <= s.length; c++) {
      const x = this.labelW + c * this.cellW;
      grid.append(el('line', { x1: x, x2: x, y1: 0, y2: rows * this.rowH, class: c % 4 === 0 ? 'v4' : 'v' }));
    }
    this.svg.append(grid);

    // Row labels, direct on the axis.
    const labels = el('g', { class: 'labels' });
    for (let n = 0; n < rows; n++) {
      const y = (rows - 1 - n) * this.rowH + this.rowH / 2;
      const t = el('text', {
        x: this.labelW - 6, y, 'text-anchor': 'end', 'dominant-baseline': 'central',
        class: NOTE_NAMES[n].startsWith('C') ? 'c' : '',
      });
      t.textContent = NOTE_NAMES[n];
      labels.append(t);
    }
    // Step numbers every 4 steps.
    for (let c = 0; c < s.length; c += 4) {
      const t = el('text', { x: this.labelW + c * this.cellW + 2, y: rows * this.rowH + 13, class: 'step' });
      t.textContent = String(c + 1);
      labels.append(t);
    }
    this.svg.append(labels);

    this.notesLayer = el('g', { class: 'notes' });
    this.drawNotes();
    this.svg.append(this.notesLayer);

    this.playhead = el('line', {
      class: 'playhead', y1: 0, y2: rows * this.rowH, visibility: 'hidden',
    });
    this.svg.append(this.playhead);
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
          x1: this.labelW + c * this.cellW + pad,
          x2: this.labelW + (c + 1) * this.cellW - pad,
          y1: rows * this.rowH + 2,
          y2: rows * this.rowH + 2,
        }),
      );
    }
    for (let n = 0; n < rows; n++) {
      for (let c = 0; c < s.length; c++) {
        if (!s.grid[n][c]) continue;
        this.notesLayer.append(
          el('rect', {
            x: this.labelW + c * this.cellW + pad,
            y: (rows - 1 - n) * this.rowH + 3,
            width: this.cellW - 2 * pad,
            height: this.rowH - 6,
            rx: 2,
            class: crowded.has(c) ? 'crowd' : '',
          }),
        );
      }
    }
  }

  private cellAt(e: PointerEvent): [number, number] | null {
    const s = this.song;
    if (!s) return null;
    const rect = this.svg.getBoundingClientRect();
    const x = e.clientX - rect.left - this.labelW;
    const y = e.clientY - rect.top;
    const rows = NOTE_NAMES.length;
    const c = Math.floor(x / this.cellW);
    const r = Math.floor(y / this.rowH);
    if (c < 0 || c >= s.length || r < 0 || r >= rows) return null;
    return [rows - 1 - r, c];
  }

  private down(e: PointerEvent): void {
    const cell = this.cellAt(e);
    if (!cell || !this.song) return;
    e.preventDefault();
    this.svg.setPointerCapture(e.pointerId);
    const [n, c] = cell;
    this.opts.onBegin();
    this.painting = e.shiftKey || e.button === 2 ? false : !this.song.grid[n][c];
    this.lastCell = '';
    this.paint(n, c);
  }

  private move(e: PointerEvent): void {
    if (this.painting === null) return;
    const cell = this.cellAt(e);
    if (cell) this.paint(cell[0], cell[1]);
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
