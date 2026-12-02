import { cp } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import nodeResolve from '@rollup/plugin-node-resolve';
import babel from '@rollup/plugin-babel';
import { rollupPluginHTML as html } from '@web/rollup-plugin-html';
import { importMetaAssets } from '@web/rollup-plugin-import-meta-assets';
import esbuild from 'rollup-plugin-esbuild';

const dddFonts = fileURLToPath(new URL('./fonts/', import.meta.resolve('@haxtheweb/d-d-d/lib/fonts.js')));
const characterArt = fileURLToPath(new URL('./lib/', import.meta.resolve('@haxtheweb/rpg-character/rpg-character.js')));
const locales = fileURLToPath(new URL('./locales/', import.meta.url));

export default {
  input: 'index.html',
  output: {
    entryFileNames: '[hash].js',
    chunkFileNames: '[hash].js',
    assetFileNames: '[hash][extname]',
    format: 'es',
    dir: 'public',
  },
  preserveEntrySignatures: false,

  plugins: [
    /** Enable using HTML as rollup entrypoint */
    html({
      minify: true,
    }),
    /** Resolve bare module imports */
    nodeResolve(),
    /** Minify JS, compile JS to a lower language target */
    esbuild({
      minify: true,
      target: ['chrome120', 'firefox121', 'edge120', 'safari17.2'],
    }),
    // DDD and the account avatar resolve assets by name at runtime.
    importMetaAssets({ exclude: [
      '**/node_modules/@haxtheweb/d-d-d/lib/fonts.js',
      '**/node_modules/@haxtheweb/rpg-character/rpg-character.js',
    ] }),
    {
      name: 'copy-runtime-assets',
      async writeBundle({ dir }) {
        await Promise.all([
          cp(dddFonts, join(dir, 'fonts'), { recursive: true }),
          cp(characterArt, join(dir, 'lib'), { recursive: true }),
          cp(locales, join(dir, 'locales'), { recursive: true }),
        ]);
      },
    },
    /** Minify html and css tagged template literals */
    babel({
      plugins: [
        [
          'babel-plugin-template-html-minifier',
          {
            modules: { lit: ['html', { name: 'css', encapsulation: 'style' }] },
            failOnError: false,
            strictCSS: true,
            htmlMinifier: {
              collapseWhitespace: true,
              conservativeCollapse: true,
              removeComments: true,
              caseSensitive: true,
              minifyCSS: true,
            },
          },
        ],
      ],
    }),
  ],
};
