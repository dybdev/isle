import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Tauri expects a fixed dev port and a non-clearing terminal.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  server: { port: 1420, strictPort: true, watch: { ignored: ['**/src-tauri/**'] } },
  build: {
    target: 'es2022',
    sourcemap: false,
    // Two overlay windows, two pages: the island (index.html) and the dock (dock.html).
    rollupOptions: { input: { island: 'index.html', dock: 'dock.html', settings: 'settings.html' } },
  },
});
