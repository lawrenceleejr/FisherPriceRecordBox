import { defineConfig } from 'vitest/config';

// GitHub Pages serves the site from /<repo>/; Tauri and local dev use '/'.
export default defineConfig(({ command }) => ({
  base: process.env.PAGES_BASE ?? (command === 'build' ? './' : '/'),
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
