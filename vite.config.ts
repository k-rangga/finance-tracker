import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';

const isSingleFile = process.env.SINGLEFILE === '1';

// Code-split web builds (Vercel / Node) so initial mobile parse stays lean;
// keep single-file inline mode for Google Apps Script HTML hosting (`SINGLEFILE=1`).
export default defineConfig({
  plugins: [react(), ...(isSingleFile ? [viteSingleFile()] : [])],
  base: isSingleFile ? './' : '/',
  build: isSingleFile
    ? undefined
    : {
        rollupOptions: {
          output: {
            manualChunks(id) {
              if (id.includes('node_modules/three') || id.includes('node_modules/@types/three')) {
                return 'vendor-three';
              }
              if (id.includes('node_modules/@tiptap')) {
                return 'vendor-tiptap';
              }
              return undefined;
            },
          },
        },
      },
  server: {
    port: 3000,
    host: '0.0.0.0',
    hmr: false,
  },
});
