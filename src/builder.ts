// Asks the worker for record meshes, and remembers the last build.

import type { MeshData } from './geometry';
import type { RecordSpec } from './record';

interface Waiting { resolve(m: MeshData[]): void; reject(e: Error): void }

let worker: Worker | null = null;
let nextId = 1;
const waiting = new Map<number, Waiting>();
let last: { key: string; meshes: Promise<MeshData[]> } | null = null;

function start(): Worker {
  const w = new Worker(new URL('./build.worker.ts', import.meta.url), { type: 'module' });
  w.onmessage = ({ data }: MessageEvent<{ id: number; meshes?: MeshData[]; error?: string }>) => {
    const p = waiting.get(data.id);
    waiting.delete(data.id);
    if (data.meshes) p?.resolve(data.meshes);
    else p?.reject(new Error(data.error ?? 'the build stopped'));
  };
  w.onerror = (e) => {
    for (const p of waiting.values()) p.reject(new Error(e.message || 'the builder could not start'));
    waiting.clear();
    worker = null; // try a fresh one next time
  };
  return w;
}

/** Build the meshes for a record; the same record twice in a row is built once. */
export function build(spec: RecordSpec): Promise<MeshData[]> {
  const key = JSON.stringify(spec);
  if (last?.key === key) return last.meshes;
  worker ??= start();
  const id = nextId++;
  const meshes = new Promise<MeshData[]>((resolve, reject) => waiting.set(id, { resolve, reject }));
  last = { key, meshes };
  meshes.catch(() => { if (last?.meshes === meshes) last = null; });
  worker.postMessage({ id, spec });
  return meshes;
}
