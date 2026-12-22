// Small interface helpers: icons, toasts and in-app dialogs.
// Native alert/confirm/prompt are avoided: they look foreign on a phone and do
// not all exist in the desktop app's web view.

// ------------------------------------------------------------------ icons

/** 24×24 line icons, drawn with the text colour. */
const ICONS: Record<string, string> = {
  play: '<path d="M8 5.2v13.6L19 12z" fill="currentColor"/>',
  stop: '<rect x="6.5" y="6.5" width="11" height="11" rx="1.5" fill="currentColor"/>',
  undo: '<path d="M9 14 4.5 9.5 9 5"/><path d="M4.5 9.5H14a5 5 0 0 1 0 10h-3"/>',
  redo: '<path d="m15 14 4.500-4.500L15 5"/><path d="M19.500 9.500H10a5 5 0 0 0 0 10h3"/>',
  more: '<g fill="currentColor" stroke="none"><circle cx="5.500" cy="12" r="1.700"/><circle cx="12" cy="12" r="1.700"/><circle cx="18.500" cy="12" r="1.700"/></g>',
  plus: '<path d="M12 5.500v13M5.500 12h13"/>',
  minus: '<path d="M5.500 12h13"/>',
  close: '<path d="m6.500 6.500 11 11M17.500 6.500l-11 11"/>',
  help: '<circle cx="12" cy="12" r="8.500"/><path d="M9.700 9.600a2.400 2.400 0 1 1 3.500 2.200c-.8.400-1.200.9-1.200 1.800"/><path d="M12 16.500v.01"/>',
  keys: '<rect x="3.500" y="5.500" width="17" height="13" rx="1.500"/><path d="M9.200 13v5.500M14.800 13v5.500"/><path d="M7.800 5.500h2.800V13H7.800zM13.400 5.500h2.800V13h-2.800z" fill="currentColor"/>',
  draw: '<path d="m5 19 .9-3.900L16 5l3 3L8.900 18.100z"/><path d="m14 7 3 3"/>',
  select: '<rect x="4.500" y="4.500" width="15" height="15" rx="1.500" stroke-dasharray="3.200 2.600"/>',
  scroll: '<path d="M4 12h16M7.500 8.500 4 12l3.500 3.500M16.500 8.500 20 12l-3.500 3.500"/>',
  sliders: '<path d="M4 8h8.500M17.500 8H20M4 16h2.500M11.500 16H20"/><circle cx="15" cy="8" r="2.400"/><circle cx="9" cy="16" r="2.400"/>',
  copy: '<rect x="9" y="9" width="10.500" height="10.500" rx="1.500"/><path d="M15 9V6a1.500 1.500 0 0 0-1.500-1.500H6A1.500 1.500 0 0 0 4.500 6v7.500A1.500 1.500 0 0 0 6 15h3"/>',
  cut: '<circle cx="6.500" cy="6.800" r="2.300"/><circle cx="6.500" cy="17.200" r="2.300"/><path d="M8.400 8.200 19.500 18M8.400 15.800 19.500 6"/>',
  paste: '<path d="M8.500 5.500H7A1.500 1.500 0 0 0 5.500 7v11.500A1.500 1.500 0 0 0 7 20h10a1.500 1.500 0 0 0 1.500-1.500V7A1.500 1.500 0 0 0 17 5.500h-1.500"/><rect x="8.500" y="3.500" width="7" height="4" rx="1"/>',
  trash: '<path d="M4.500 7h15M9.500 7V4.500h5V7M6.500 7l.8 12.500h9.400L17.500 7M10.200 10.500v5.500M13.800 10.500v5.500"/>',
  snap: '<path d="M4.500 9.500h15M4.500 14.500h15M9.500 4.500v15M14.500 4.500v15"/>',
  up: '<path d="m6.500 14.500 5.500-5.500 5.500 5.500"/>',
  down: '<path d="m6.500 9.500 5.500 5.500 5.500-5.500"/>',
  left: '<path d="M14 6.500 8.500 12l5.500 5.500"/>',
  right: '<path d="m10 6.500 5.500 5.500-5.500 5.500"/>',
  flip: '<path d="M4.500 11a7.600 7.600 0 0 1 13.300-3.800L19.500 9"/><path d="M19.500 4.500V9H15"/><path d="M19.500 13a7.600 7.600 0 0 1-13.300 3.800L4.500 15"/><path d="M4.500 19.500V15H9"/>',
  download: '<path d="M12 4.500v10.500M7.500 11l4.500 4.500 4.500-4.500M5 19.500h14"/>',
  save: '<path d="M7 4.500h10V20l-5-3.800L7 20z"/>',
};

export function icon(name: string): SVGSVGElement {
  const t = document.createElement('template');
  t.innerHTML =
    '<svg class="i" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" ' +
    `stroke-width="1.700" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] ?? ''}</svg>`;
  return t.content.firstElementChild as SVGSVGElement;
}

/** Put (or replace) the icon at the front of an element. */
export function setIcon(el: Element, name: string): void {
  el.querySelector(':scope > svg.i')?.remove();
  el.prepend(icon(name));
}

/** Give every element with data-icon its icon. */
export function hydrateIcons(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>('[data-icon]').forEach((el) => setIcon(el, el.dataset.icon!));
}

// ------------------------------------------------------------------ toasts

let toastTimer = 0;

/**
 * A short message near the bottom of the screen. With an action (usually Undo)
 * it stays a little longer. A new message replaces the last.
 */
export function toast(message: string, action?: { label: string; run(): void }, tone: 'info' | 'error' = 'info'): void {
  const el = document.getElementById('toast')!;
  clearTimeout(toastTimer);
  const text = document.createElement('span');
  text.textContent = message;
  el.replaceChildren(text);
  el.classList.toggle('error', tone === 'error');
  if (action) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = action.label;
    b.onclick = () => {
      hideToast();
      action.run();
    };
    el.append(b);
  }
  el.classList.add('show');
  // Long enough to read: about 60 ms a character, at least 3 s.
  toastTimer = window.setTimeout(hideToast, Math.max(action ? 6000 : 3000, message.length * 60));
}

export function hideToast(): void {
  clearTimeout(toastTimer);
  document.getElementById('toast')!.classList.remove('show');
}

// ------------------------------------------------------------------ dialogs

interface AskOptions {
  title: string;
  message?: string;
  /** Show a text field with this value, and resolve with what was typed. */
  value?: string;
  label?: string;
  ok: string;
}

function open({ title, message, value, label, ok }: AskOptions): Promise<string | null> {
  const dlg = document.createElement('dialog');
  dlg.className = 'ask';
  dlg.setAttribute('aria-labelledby', 'ask-title');
  const form = document.createElement('form');
  form.method = 'dialog';
  const h = Object.assign(document.createElement('h2'), { id: 'ask-title', textContent: title });
  form.append(h);
  if (message) form.append(Object.assign(document.createElement('p'), { textContent: message }));
  let input: HTMLInputElement | null = null;
  if (value !== undefined) {
    input = Object.assign(document.createElement('input'), { type: 'text', value, maxLength: 60, required: true });
    input.setAttribute('aria-label', label ?? title);
    input.setAttribute('autocomplete', 'off');
    form.append(input);
  }
  const row = Object.assign(document.createElement('div'), { className: 'ask-actions' });
  const cancel = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Cancel' });
  cancel.onclick = () => dlg.close('');
  const yes = Object.assign(document.createElement('button'), { type: 'submit', textContent: ok, value: 'ok', className: 'primary' });
  row.append(cancel, yes);
  form.append(row);
  dlg.append(form);
  document.body.append(dlg);
  // A click on the dimmed page behind cancels.
  dlg.addEventListener('click', (e) => e.target === dlg && dlg.close(''));
  return new Promise((resolve) => {
    dlg.addEventListener('close', () => {
      const answer = dlg.returnValue === 'ok' ? (input ? input.value.trim() || null : '') : null;
      dlg.remove();
      resolve(answer);
    });
    dlg.showModal();
    input?.select();
  });
}

/** Ask for a line of text; null if cancelled or left empty. */
export const askText = (o: { title: string; value: string; ok: string; label?: string; message?: string }): Promise<string | null> => open(o);

/** Ask a yes/no question. */
export const askConfirm = async (o: { title: string; message?: string; ok: string }): Promise<boolean> =>
  (await open(o)) !== null;
