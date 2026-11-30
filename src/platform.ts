// Saving files: a native dialog in the Tauri app, a download in the browser.

export const isTauri = (): boolean =>
  typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/** Letters (any script), digits and a few safe symbols; everything else becomes '_'. */
const safeName = (name: string) =>
  name.replace(/[^\p{L}\p{N} _.+()&',-]+/gu, '_').slice(0, 120) || 'record';
/** Request headers must be ASCII: fold accents (é → e) and drop what remains. */
const asciiName = (name: string) =>
  name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7e]+/g, '_');

/** Returns false if the user cancelled a native save dialog. */
export async function saveBytes(name: string, bytes: Uint8Array, mime: string): Promise<boolean> {
  const filename = safeName(name);
  if (isTauri()) {
    const { invoke } = await import('@tauri-apps/api/core');
    const path = await invoke<string | null>('save_file', bytes, { headers: { 'x-filename': asciiName(filename) } });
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

/** Open a file picker and resolve with the chosen file (or null if cancelled). */
export function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.click();
  });
}
