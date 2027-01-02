import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react(), {
    name: 'production-files-only',
    apply: 'build',
    generateBundle() {
      // Inspect the actual module graph, so an accidental runtime import of a test fails CI.
      const forbidden = /(?:\.(?:test|spec)\.[cm]?[jt]sx?$|\/src\/test\/|\/node_modules\/(?:vitest|@vitest|@testing-library)\/)/;
      for (const id of this.getModuleIds()) {
        if (forbidden.test(id.split('?')[0])) {
          this.error(`Development-only module in production: ${id}`);
        }
      }
    },
  }],
  build: {
    chunkSizeWarningLimit: 1000, // kB; three.js is larger than the default of 500
  },
  server: {
    port: 5173,
    strictPort: true,
  },
});
