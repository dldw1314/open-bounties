import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = new URL('./', import.meta.url);
await build({
  entryPoints: [fileURLToPath(new URL('src/app.mjs', root))],
  outfile: fileURLToPath(new URL('app.js', root)),
  bundle: true,
  minify: true,
  target: 'es2022',
  format: 'esm',
  platform: 'browser',
});
