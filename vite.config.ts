import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    base: './',
    publicDir: false as const,
    plugins: [
      react(),
      tailwindcss(),
      // Copies unbundled n-gon static assets into dist/ so classic <script> tags,
      // dynamic script loaders, and level thumbnails resolve in production builds.
      {
        name: 'copy-ngon-static-assets',
        apply: 'build',
        transformIndexHtml(html: string): string {
          return html.replace(/\s+crossorigin(?:="[^"]*")?/gi, '');
        },
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          if (!fs.existsSync(distDir)) return;
          for (const entry of ['js', 'lib', 'img', 'wasm', 'style.css', 'modern.css', 'favicon.ico']) {
            const srcPath = path.resolve(__dirname, entry);
            const destPath = path.resolve(distDir, entry);
            if (fs.existsSync(srcPath)) {
              fs.cpSync(srcPath, destPath, {recursive: true, force: true});
            }
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
