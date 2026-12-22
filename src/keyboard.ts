// A small multitouch keyboard with just the music box's notes, in two rows
// (low notes on the bottom row, high notes on the top row).
//
// Every finger is tracked separately (pointer events), so chords work, and
// sliding a finger across keys plays each key it enters, like a glissando.
// Touch on a phone captures the pointer to the first key it touched, so the
// key under a moving finger is found with elementFromPoint.

export interface KeyNote {
  name: string;
}

export class Keyboard {
  readonly el: HTMLDivElement;
  private keys: HTMLDivElement[] = [];
  /** Which key each active pointer is on. */
  private active = new Map<number, number>();
  /** How many pointers (and computer keys) hold each key down. */
  private held = new Map<number, number>();

  constructor(notes: KeyNote[], private onNote: (index: number) => void) {
    this.el = document.createElement('div');
    this.el.className = 'kb';
    this.el.setAttribute('role', 'group');
    this.el.setAttribute('aria-label', 'Music box keyboard');
    const half = Math.ceil(notes.length / 2);
    // Top row: the high half; bottom row: the low half.
    for (const [from, to] of [[half, notes.length], [0, half]]) {
      const row = document.createElement('div');
      row.className = 'kb-row';
      for (let i = from; i < to; i++) {
        const key = document.createElement('div');
        key.className = 'kb-key' + (notes[i].name.startsWith('C') ? ' kb-c' : '');
        key.dataset.index = String(i);
        key.setAttribute('role', 'button');
        key.setAttribute('aria-label', notes[i].name);
        key.append(
          Object.assign(document.createElement('span'), { textContent: notes[i].name }),
          Object.assign(document.createElement('small'), { className: 'kb-heard' }),
        );
        this.keys[i] = key;
        row.append(key);
      }
      this.el.append(row);
    }
    this.el.addEventListener('pointerdown', (e) => this.down(e));
    this.el.addEventListener('pointermove', (e) => this.move(e));
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
      this.el.addEventListener(t, (e) => this.up(e));
    // No long-press menu, text selection or double-tap zoom on the keys.
    this.el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  /** Under each key, the note it is heard as when transposed; null when it sounds as named. */
  setHeard(names: string[] | null): void {
    this.el.classList.toggle('transposed', !!names);
    this.keys.forEach((key, i) => {
      key.querySelector('small')!.textContent = names?.[i] ?? '';
      const name = key.querySelector('span')!.textContent!;
      key.setAttribute('aria-label', names ? `${name}, sounds ${names[i]}` : name);
    });
  }

  private keyAt(x: number, y: number): number | null {
    const hit = document.elementFromPoint(x, y)?.closest<HTMLElement>('.kb-key');
    return hit && this.el.contains(hit) ? Number(hit.dataset.index) : null;
  }

  /** Press a key (play it and light it). Also used for the computer keyboard. */
  press(i: number): void {
    this.held.set(i, (this.held.get(i) ?? 0) + 1);
    this.keys[i]?.classList.add('down');
    this.onNote(i);
  }

  release(i: number): void {
    const n = (this.held.get(i) ?? 1) - 1;
    if (n > 0) this.held.set(i, n);
    else {
      this.held.delete(i);
      this.keys[i]?.classList.remove('down');
    }
  }

  private down(e: PointerEvent): void {
    const i = this.keyAt(e.clientX, e.clientY);
    if (i === null) return;
    e.preventDefault();
    this.active.set(e.pointerId, i);
    this.press(i);
  }

  private move(e: PointerEvent): void {
    const prev = this.active.get(e.pointerId);
    if (prev === undefined) return;
    const i = this.keyAt(e.clientX, e.clientY);
    if (i === prev) return;
    this.release(prev);
    if (i === null) this.active.set(e.pointerId, -1);
    else {
      this.active.set(e.pointerId, i);
      this.press(i);
    }
  }

  private up(e: PointerEvent): void {
    const prev = this.active.get(e.pointerId);
    if (prev === undefined) return;
    this.active.delete(e.pointerId);
    if (prev >= 0) this.release(prev);
  }
}
