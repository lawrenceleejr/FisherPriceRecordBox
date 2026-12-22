// Builds record meshes off the main thread, so the page never freezes.

import wasmUrl from 'manifold-3d/manifold.wasm?url';
import { buildRecord } from './geometry';
import type { RecordSpec } from './record';

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<{ id: number; spec: RecordSpec }>) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
};

scope.onmessage = async ({ data: { id, spec } }) => {
  try {
    const meshes = await buildRecord(spec, wasmUrl);
    scope.postMessage({ id, meshes }, meshes.flatMap((m) => [m.positions.buffer, m.indices.buffer]));
  } catch (err) {
    scope.postMessage({ id, error: (err as Error).message || String(err) });
  }
};
