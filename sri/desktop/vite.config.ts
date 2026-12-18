import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Tauri expects a fixed port and relative asset paths.
  server: { port: 1420, strictPort: true },
  base: './',
  // ONNX Runtime Web finds its .wasm next to its own module; pre-bundling would move it.
  optimizeDeps: { exclude: ['onnxruntime-web'] },
  test: { environment: 'node' },
});
