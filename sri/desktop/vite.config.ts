import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Tauri expects a fixed port and relative asset paths.
  server: { port: 1420, strictPort: true },
  base: './',
  test: { environment: 'node' },
});
