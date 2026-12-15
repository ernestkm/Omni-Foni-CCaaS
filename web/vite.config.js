import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:18080',
      '/auth': 'http://127.0.0.1:18081',
      '/platform': {
        target: 'http://127.0.0.1:18100',
        rewrite: (path) => path.replace(/^\/platform/, ''),
      },
      '/ai': {
        target: 'http://127.0.0.1:18101',
        rewrite: (path) => path.replace(/^\/ai/, ''),
      },
      '/pbx': {
        target: 'http://127.0.0.1:18105',
        rewrite: (path) => path.replace(/^\/pbx/, ''),
      },
      '/ws': {
        target: 'ws://127.0.0.1:7444',
        ws: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
});
