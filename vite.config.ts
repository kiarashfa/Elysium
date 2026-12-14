import { resolve } from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  base: '/Elysium/',
  build: {
    target: 'esnext',
    chunkSizeWarningLimit: 2048,
    rolldownOptions: {
      // 404.html is a second page: GitHub Pages serves it for any address that does not exist.
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        '404': resolve(import.meta.dirname, '404.html'),
      },
    },
  },
});
