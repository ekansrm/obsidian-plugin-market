import { build } from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));

await build({
  entryPoints: [path.join(root, 'src', 'main.ts')],
  bundle: true,
  external: ['obsidian'],
  format: 'cjs',
  target: 'es2018',
  platform: 'browser',
  outfile: path.join(root, 'main.js'),
  sourcemap: false,
  logLevel: 'info',
});
