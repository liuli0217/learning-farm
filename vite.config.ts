import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * dist/ has to work as plain static files, including opened straight off the disk
 * (`file://…/dist/index.html`): Chrome refuses a `<script type="module">` there, which would
 * leave a blank page. The build is one chunk with no `import.meta` and no dynamic `import()`,
 * so the entry can be loaded as a classic deferred script instead. The rewrite only happens
 * when that stays true — otherwise the module tag is left alone (and served pages still work).
 */
function classicEntry(): Plugin {
  return {
    name: 'classic-entry',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const chunks = Object.values(bundle).filter((f) => f.type === 'chunk');
      const needsModules = chunks.some((c) => /\bimport\.meta\b|\bimport\s*\(/.test(c.code));
      const html = Object.values(bundle).find(
        (f) => f.type === 'asset' && f.fileName.endsWith('.html'),
      );
      if (needsModules || !html || html.type !== 'asset') return;
      html.source = String(html.source).replace(
        /<script type="module" crossorigin src="([^"]+)"><\/script>/g,
        '<script defer src="$1"></script>',
      );
    },
  };
}

// Static, relative-path build so dist/ can be served from any folder (Cloudflare Pages,
// a subdirectory, a file server) or opened from disk. Nothing is fetched at runtime.
export default defineConfig({
  base: './',
  plugins: [react(), classicEntry()],
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    target: 'es2020',
    chunkSizeWarningLimit: 2000,
    // One file: a classic script cannot import a sibling chunk.
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
  server: {
    host: true,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8787',
        changeOrigin: false,
      },
    },
  },
});
