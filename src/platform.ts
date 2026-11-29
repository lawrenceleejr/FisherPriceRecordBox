// Saving files: a native dialog in the Tauri app, a download in the browser.

export const isTauri = (): boolean =>
  typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

const safeName = (name: string) => name.replace(/[^A-Za-z0-9 _.+()&',-]+/g, '_').slice(0, 120) || 'record';

/** Returns false if the user cancelled a native save dialog. */
export async function saveBytes(name: string, bytes: Uint8Array, mime: string): Promise<boolean> {
  const filename = safeName(name);
  if (isTauri()) {
    const { invoke } = await import('@tauri-apps/api/core');
    const path = await invoke<string | null>('save_file', bytes, { headers: { 'x-filename': filename } });
    return path !== null;
  }
  const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return true;
}

export function saveText(name: string, text: string, mime = 'text/plain'): Promise<boolean> {
  return saveBytes(name, new TextEncoder().encode(text), mime);
}

/** Open a file picker and resolve with the chosen file's text. */
export function pickTextFile(accept: string): Promise<{ name: string; text: string } | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = async () => {
      const f = input.files?.[0];
      resolve(f ? { name: f.name, text: await f.text() } : null);
    };
    input.click();
  });
}
