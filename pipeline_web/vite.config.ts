import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: { target: 'es2022', chunkSizeWarningLimit: 1200 },
  // Trip analysis server (pipeline/analysis/server.py); holds the Claude API key, so the browser never sees it.
  server: { proxy: { '/api': 'http://127.0.0.1:8788' } },
  preview: { proxy: { '/api': 'http://127.0.0.1:8788' } },
  test: { environment: 'node' },
} as never);
