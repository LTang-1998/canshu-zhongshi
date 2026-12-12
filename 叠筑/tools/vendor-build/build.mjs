// 用法：node build.mjs <输出文件路径>
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const outfile = process.argv[2];
if (!outfile) {
  console.error('用法：node build.mjs <输出文件路径>');
  process.exit(1);
}

await build({
  entryPoints: [path.join(here, 'entry.js')],
  bundle: true,
  format: 'iife',
  globalName: 'THREE',
  minify: true,
  legalComments: 'inline',
  target: ['es2020'],
  outfile,
  logLevel: 'info',
});
