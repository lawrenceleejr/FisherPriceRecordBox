// Top-down drawing of a record face at true proportion: grooves as pale bands,
// pins as dark radial ticks, exactly as they are moulded on the real disc.

import { contoursToPath } from './label';
import type { Profile } from './profiles';
import { pinsForSide, type SideSpec } from './record';

const SVG = 'http://www.w3.org/2000/svg';
const el = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}) => {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
};

export class RecordView {
  readonly svg: SVGSVGElement;
  private arm: SVGLineElement;

  constructor(host: HTMLElement) {
    this.svg = el('svg', { class: 'record', role: 'img' });
    host.append(this.svg);
    this.arm = el('line');
  }

  draw(p: Profile, side: SideSpec, title: string, reverse: boolean): void {
    const R = p.diameter / 2;
    const m = 4;
    this.svg.replaceChildren();
    this.svg.setAttribute('viewBox', `${-R - m} ${-R - m} ${2 * (R + m)} ${2 * (R + m)}`);
    this.svg.setAttribute('aria-label', `Record face: ${title}`);
    // SVG y points down; flip so angles read counter-clockwise like the model.
    const g = el('g', { transform: 'scale(1,-1)' });

    g.append(el('circle', { r: R, class: 'disc' }));
    for (const r of p.grooves)
      g.append(el('circle', { r: r + p.grooveWidth / 2, class: 'groove', 'stroke-width': p.grooveWidth }));
    g.append(el('circle', { r: p.recessD / 2, class: 'recess' }));
    g.append(el('circle', { r: p.centerHoleD / 2, class: 'hole' }));
    for (let i = 0; i < p.driveHoleCount; i++) {
      const a = (i * 2 * Math.PI) / p.driveHoleCount + Math.PI / 2;
      g.append(el('circle', {
        cx: p.driveHoleOffset * Math.cos(a), cy: p.driveHoleOffset * Math.sin(a),
        r: p.driveHoleD / 2, class: 'hole',
      }));
    }

    const pins = el('g', { class: 'pins', 'stroke-width': Math.max(p.pinWidth, 0.6) });
    for (const pin of pinsForSide(p, side, reverse)) {
      const a = (pin.angle * Math.PI) / 180;
      const c = Math.cos(a), s = Math.sin(a);
      pins.append(el('line', { x1: pin.rIn * c, y1: pin.rIn * s, x2: pin.rOut * c, y2: pin.rOut * s }));
    }
    g.append(pins);

    // Centre-label lettering, the exact outlines that will print.
    if (side.label?.length) g.append(el('path', { d: contoursToPath(side.label), class: 'label', 'fill-rule': 'nonzero' }));

    // Start of the loop: a short tick outside the rim at angle 0.
    g.append(el('line', { x1: R + 0.8, x2: R + 3.5, y1: 0, y2: 0, class: 'start' }));

    this.arm = el('line', { class: 'arm', x1: p.grooves[0] - 1, x2: R, y1: 0, y2: 0, visibility: 'hidden' });
    g.append(this.arm);
    this.svg.append(g);

    if (!side.label?.length && title) {
      const label = el('text', { x: 0, y: 13, 'text-anchor': 'middle', class: 'title' });
      label.textContent = title;
      this.svg.append(label);
    }
  }

  /**
   * Show where the comb is reading, as a fraction of a revolution, or hide it with −1.
   * The record turns, but drawing the comb moving over a still record is easier to follow.
   */
  setPosition(fraction: number, reverse: boolean): void {
    if (fraction < 0) {
      this.arm.setAttribute('visibility', 'hidden');
      return;
    }
    const deg = (reverse ? -1 : 1) * fraction * 360;
    this.arm.setAttribute('transform', `rotate(${deg})`);
    this.arm.setAttribute('visibility', 'visible');
  }
}
