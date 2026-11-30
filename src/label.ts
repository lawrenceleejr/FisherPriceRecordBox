// Centre-label lettering, like the originals: the song title in raised capitals
// arched over the centre hole, and the side letter below it.
//
// The layout is computed once as polygons in millimetres (record coordinates,
// y up, as seen with that face up) and used both for the STL and the on-screen
// drawing, so the preview shows exactly what will print.

import type { Font, PathCommand } from 'opentype.js';
import type { Profile } from './profiles';

export type Point = [number, number];
export type Contour = Point[];

export interface LabelLayout {
  /** Glyph outlines; fill with the non-zero rule. Title first, then the side letter. */
  contours: Contour[];
  /** Number of contours belonging to the title; the rest are the side letter. */
  titleContours: number;
  /** The text actually set on the arc (upper-cased, maybe shortened). */
  text: string;
  /** Cap height used for the title, mm. */
  capHeight: number;
  /** True if the title had to be shortened to fit. */
  shortened: boolean;
}

/** Height the lettering stands above the label floor. */
export function labelRaise(p: Profile): number {
  return Math.min(0.6, p.recessDepth - 0.3);
}

export const TITLE_CAP_MAX = 4.6;
/** Below this the strokes get too thin for a 0.4 mm nozzle. */
export const TITLE_CAP_MIN = 3.0;
const SIDE_CAP = 4.2;
/** Maker's initials: small, like the catalogue mark on the originals, but still printable. */
const INITIALS_CAP = 3.0;
export const INITIALS_MAX = 6;
/** Depth of lettering engraved into a flat face (a label that faces the print bed). */
export const ENGRAVE_DEPTH = 0.4;
/** Arc the title may span, degrees: like the originals at first, wrapping further for long titles. */
const SWEEP = 200;
const SWEEP_LONG = 290;
/** Cap height below which a title wraps further round rather than shrinking. */
const TITLE_CAP_COMFORT = 3.6;
const TRACKING = 0.06; // extra letter spacing, in ems

function capRatio(font: Font): number {
  const os2 = font.tables.os2 as { sCapHeight?: number } | undefined;
  return (os2?.sCapHeight || font.unitsPerEm * 0.7) / font.unitsPerEm;
}

/** Characters the font can draw (others are dropped rather than shown as boxes). */
function drawable(font: Font, text: string): string {
  return [...text].filter((c) => c === ' ' || font.charToGlyphIndex(c) > 0).join('');
}

/** Flatten an opentype path (y down) into closed polygons (y up), in font-size units. */
function flatten(commands: PathCommand[]): Contour[] {
  const out: Contour[] = [];
  let cur: Contour = [];
  let x = 0, y = 0;
  const push = (px: number, py: number) => cur.push([px, -py]);
  for (const c of commands) {
    switch (c.type) {
      case 'M':
        if (cur.length > 2) out.push(cur);
        cur = [];
        x = c.x; y = c.y;
        push(x, y);
        break;
      case 'L':
        x = c.x; y = c.y;
        push(x, y);
        break;
      case 'Q': {
        const n = 6;
        for (let i = 1; i <= n; i++) {
          const t = i / n, u = 1 - t;
          push(u * u * x + 2 * u * t * c.x1 + t * t * c.x, u * u * y + 2 * u * t * c.y1 + t * t * c.y);
        }
        x = c.x; y = c.y;
        break;
      }
      case 'C': {
        const n = 8;
        for (let i = 1; i <= n; i++) {
          const t = i / n, u = 1 - t;
          push(
            u * u * u * x + 3 * u * u * t * c.x1 + 3 * u * t * t * c.x2 + t * t * t * c.x,
            u * u * u * y + 3 * u * u * t * c.y1 + 3 * u * t * t * c.y2 + t * t * t * c.y,
          );
        }
        x = c.x; y = c.y;
        break;
      }
      case 'Z':
        if (cur.length > 2) out.push(cur);
        cur = [];
        break;
    }
  }
  if (cur.length > 2) out.push(cur);
  // Drop a repeated closing point.
  for (const ct of out) {
    const a = ct[0], b = ct[ct.length - 1];
    if (ct.length > 3 && Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-9) ct.pop();
  }
  return out;
}

/** Advance widths of each character at a font size, including tracking. */
function advances(font: Font, text: string, size: number): number[] {
  return [...text].map((c) => font.getAdvanceWidth(c, size) + TRACKING * size);
}

export function layoutLabel(font: Font, title: string, side: 'A' | 'B', p: Profile, initials = ''): LabelLayout {
  const ratio = capRatio(font);
  const contours: Contour[] = [];

  // Room for the title: above the centre hole, inside the drive holes and the recess wall.
  const rTop = Math.min(p.driveHoleOffset - p.driveHoleD / 2 - 0.8, p.recessD / 2 - 0.9);
  const rFloor = p.centerHoleD / 2 + 1.5;

  let text = drawable(font, title.toUpperCase().replace(/\s+/g, ' ').trim());
  let shortened = false;
  let cap = Math.min(TITLE_CAP_MAX, (rTop - rFloor) * 0.45);
  let sweep = SWEEP;
  const fits = (t: string, h: number) => {
    const size = h / ratio;
    const width = advances(font, t, size).reduce((a, b) => a + b, 0) - TRACKING * size;
    const rb = rTop - h;
    return { width, rb, ok: width <= (rb * sweep * Math.PI) / 180 };
  };
  if (text) {
    // Shrink a little, then wrap further round the hole, then shrink to the
    // printable minimum, and only then shorten.
    let f = fits(text, cap);
    while (!f.ok && cap > TITLE_CAP_COMFORT) {
      cap = Math.max(TITLE_CAP_COMFORT, cap * 0.96);
      f = fits(text, cap);
    }
    if (!f.ok) {
      sweep = SWEEP_LONG;
      cap = TITLE_CAP_MAX;
      f = fits(text, cap);
      while (!f.ok && cap > TITLE_CAP_MIN) {
        cap = Math.max(TITLE_CAP_MIN, cap * 0.96);
        f = fits(text, cap);
      }
    }
    while (!f.ok && text.length > 1) {
      text = text.slice(0, -1).trimEnd();
      shortened = true;
      f = fits(`${text}…`, cap);
    }
    if (shortened) text = `${text}…`;

    const size = cap / ratio;
    const adv = advances(font, text, size);
    const rb = rTop - cap;
    const total = adv.reduce((a, b) => a + b, 0) - TRACKING * size;
    // Centred on the top of the label, reading clockwise.
    let along = -total / 2;
    [...text].forEach((ch, i) => {
      const a = adv[i] - TRACKING * size;
      const mid = along + a / 2;
      const theta = Math.PI / 2 - mid / rb;
      const out: Point = [Math.cos(theta), Math.sin(theta)];
      const tan: Point = [Math.sin(theta), -Math.cos(theta)];
      for (const ct of flatten(font.getPath(ch, -a / 2, 0, size).commands)) {
        contours.push(ct.map(([u, v]) => [(rb + v) * out[0] + u * tan[0], (rb + v) * out[1] + u * tan[1]]));
      }
      along += adv[i];
    });
  }

  const titleContours = contours.length;

  // Side letter, upright, below the centre hole.
  const sideSize = SIDE_CAP / ratio;
  const w = font.getAdvanceWidth(side, sideSize);
  const top = -(p.centerHoleD / 2 + 2);
  for (const ct of flatten(font.getPath(side, -w / 2, 0, sideSize).commands))
    contours.push(ct.map(([u, v]) => [u, v + top - SIDE_CAP]));

  // Maker's initials, small and upright between the centre hole and the title.
  const init = drawable(font, initials.toUpperCase().replace(/\s+/g, '')).slice(0, INITIALS_MAX);
  if (init) {
    const size = INITIALS_CAP / ratio;
    const adv = advances(font, init, size);
    const width = adv.reduce((a, b) => a + b, 0) - TRACKING * size;
    const base = p.centerHoleD / 2 + 1.8;
    let x = -width / 2;
    [...init].forEach((ch, i) => {
      for (const ct of flatten(font.getPath(ch, x, 0, size).commands)) contours.push(ct.map(([u, v]) => [u, v + base]));
      x += adv[i];
    });
  }

  return { contours, titleContours, text, capHeight: cap, shortened };
}

/** SVG path data for a set of contours. */
export function contoursToPath(contours: Contour[]): string {
  return contours
    .map((ct) => `M${ct.map(([x, y]) => `${x.toFixed(3)},${y.toFixed(3)}`).join('L')}Z`)
    .join('');
}
