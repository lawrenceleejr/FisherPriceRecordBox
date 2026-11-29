import { defineConfig } from 'vitest/config';

// Relative asset paths work both on GitHub Pages (/<repo>/) and inside Tauri.
export default defineConfig(({ command }) => ({
  base: command === 'build' ? './' : '/',
  clearScreen: false,
  server: { port: 5173, strictPort: true },
  envPrefix: ['VITE_', 'TAURI_'],
  build: {
    target: 'es2022',
    outDir: 'dist',
    chunkSizeWarningLimit: 1200,
  },
  test: {
    environment: 'node',
  },
}));
