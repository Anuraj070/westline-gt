import { defineConfig } from 'vite';
import { westlineRaceServerPlugin } from './src/network/raceServerPlugin.ts';

export default defineConfig({
  plugins: [westlineRaceServerPlugin()],
  server: {
    host: true,
    port: 5173,
    strictPort: false,
  },
  preview: {
    host: true,
    port: 4173,
    strictPort: false,
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 950,
  },
});
