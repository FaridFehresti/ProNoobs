import { defineConfig } from 'vite';

const backend = 'http://localhost:3000';
export default defineConfig({
  base: '/dashboard/',
  server: { proxy: { '/api': backend, '/auth': backend, '/uploads': backend } },
  build: {
    rollupOptions: {
      onwarn(warning, warn) {
        if (warning.code === 'MODULE_LEVEL_DIRECTIVE' && warning.id?.includes('@mantine')) return;
        warn(warning);
      },
      output: { manualChunks: { react: ['react', 'react-dom'] } },
    },
  },
});
