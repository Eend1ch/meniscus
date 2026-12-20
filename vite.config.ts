import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  // iOS Safari 15+ and Android Chrome are first-class targets: lower newer syntax for them.
  build: { target: ['es2020', 'safari15', 'chrome100', 'edge100', 'firefox100'], assetsInlineLimit: 0 },
  server: { host: '127.0.0.1', port: 5173 },
  preview: { host: '127.0.0.1', port: 4173 },
});
