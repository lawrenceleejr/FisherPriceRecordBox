import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

/** Fill the service worker with this build's file list, so the first visit caches the whole app. */
function precache(): Plugin {
  let dir = '';
  return {
    name: 'record-box-precache',
    apply: 'build',
    configResolved: (c) => { dir = join(c.root, c.build.outDir); },
    closeBundle() {
      const files = (readdirSync(dir, { recursive: true, withFileTypes: true }))
        .filter((f) => f.isFile())
        .map((f) => join(f.parentPath, f.name).slice(dir.length + 1).replaceAll('\\', '/'))
        .filter((f) => f !== 'sw.js' && !f.endsWith('.map'))
        .sort();
      const hash = createHash('sha256');
      for (const f of files) hash.update(f).update(readFileSync(join(dir, f)));
      const list = ['./', ...files.filter((f) => f !== 'index.html').map((f) => `./${f}`)];
      const sw = join(dir, 'sw.js');
      writeFileSync(sw, readFileSync(sw, 'utf8')
        .replace('[/*ASSETS*/]', JSON.stringify(list))
        .replace('/*VERSION*/', hash.digest('hex').slice(0, 12)));
    },
  };
}

// Relative asset paths work both on GitHub Pages (/<repo>/) and inside Tauri.
export default defineConfig(({ command }) => ({
  base: command === 'build' ? './' : '/',
  plugins: [precache()],
  clearScreen: false,
  server: { port: 5173, strictPort: true },
  envPrefix: ['VITE_', 'TAURI_'],
  worker: { format: 'es' as const },
  build: {
    target: 'es2022',
    outDir: 'dist',
    chunkSizeWarningLimit: 1200,
  },
  test: {
    environment: 'node',
  },
}));
