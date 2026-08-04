import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { visualizer } from 'rollup-plugin-visualizer';

export default defineConfig({
  plugins: [
    react(),
    visualizer({ open: false, filename: 'dist/stats.html', gzipSize: true, brotliSize: true }),
  ],
  server: {
    host: '0.0.0.0',
    port: 5173,
    proxy: {
      '/api': { target: process.env.BACKEND_PORT ? 'http://localhost:' + process.env.BACKEND_PORT : 'http://localhost:3001', changeOrigin: true, ws: true },
    },
  },
  build: {
    target: 'esnext',
    rollupOptions: {
      output: {
        manualChunks: {
          'react-vendor': ['react', 'react-dom', 'react-router-dom'],
          heroui: [
            '@heroui/button',
            '@heroui/card',
            '@heroui/chip',
            '@heroui/dropdown',
            '@heroui/input',
            '@heroui/modal',
            '@heroui/spinner',
            '@heroui/switch',
            '@heroui/system',
            '@heroui/table',
            '@heroui/tabs',
            '@heroui/theme',
            '@heroui/tooltip',
          ],
          charts: ['recharts'],
        },
      },
    },
  },
});
