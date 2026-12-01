import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { generateIcons } from './generate-icons.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const srcDir = path.join(rootDir, 'src');
const distDir = path.join(rootDir, 'dist');

async function main() {
  generateIcons();

  fs.rmSync(distDir, { recursive: true, force: true });
  fs.mkdirSync(distDir, { recursive: true });

  const alias = {
    '@': srcDir,
  };

  // Step B: Build Popup & Options UI pages
  await build({
    configFile: false,
    root: srcDir,
    base: './',
    plugins: [react(), tailwindcss()],
    resolve: { alias },
    build: {
      outDir: distDir,
      emptyOutDir: false,
      sourcemap: false,
      rollupOptions: {
        input: {
          popup: path.join(srcDir, 'popup/index.html'),
          options: path.join(srcDir, 'options/index.html'),
        },
      },
    },
  });

  // Step C: Build Background Service Worker (ES module)
  await build({
    configFile: false,
    root: rootDir,
    resolve: { alias },
    build: {
      outDir: distDir,
      emptyOutDir: false,
      sourcemap: false,
      lib: {
        entry: path.join(srcDir, 'background/index.ts'),
        formats: ['es'],
        fileName: () => 'background.js',
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
        },
      },
    },
  });

  // Step D: Build Content Script (IIFE - zero ES module imports)
  await build({
    configFile: false,
    root: rootDir,
    resolve: { alias },
    build: {
      outDir: distDir,
      emptyOutDir: false,
      sourcemap: false,
      lib: {
        entry: path.join(srcDir, 'content/index.ts'),
        name: 'ContextTranslateContent',
        formats: ['iife'],
        fileName: () => 'content.js',
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
          extend: true,
        },
      },
    },
  });

  // Step E: Copy manifest.json and icons
  fs.copyFileSync(path.join(srcDir, 'manifest.json'), path.join(distDir, 'manifest.json'));
  const iconsOut = path.join(distDir, 'icons');
  fs.mkdirSync(iconsOut, { recursive: true });
  for (const file of fs.readdirSync(path.join(rootDir, 'public', 'icons'))) {
    if (file.endsWith('.png')) {
      fs.copyFileSync(path.join(rootDir, 'public', 'icons', file), path.join(iconsOut, file));
    }
  }

  console.log('Build completed successfully -> dist/');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
