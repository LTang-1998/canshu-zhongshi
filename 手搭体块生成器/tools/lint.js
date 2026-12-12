/* 常量约定检查：颜色的十六进制字面量只允许出现在 params.js（结构配色、素模色）
 * 和 viewer.js（查看器常量）里，别处要颜色就从 HS.KINDS / HS.MONO_COLOR / V 取。
 * 用法：node tools/lint.js
 */
'use strict';
const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '..', 'src');
const ALLOWED = new Set(['params.js', 'viewer.js']);
const COLOR = /0x[0-9a-fA-F]{6}\b/;

const hits = [];
for (const file of fs.readdirSync(SRC)) {
  if (!file.endsWith('.js') || ALLOWED.has(file)) continue;
  fs.readFileSync(path.join(SRC, file), 'utf8').split('\n').forEach((line, i) => {
    if (COLOR.test(line)) hits.push(`${file}:${i + 1}: ${line.trim()}`);
  });
}

if (hits.length) {
  console.error('颜色字面量出现在不该出现的地方：');
  for (const h of hits) console.error('  ' + h);
  process.exit(1);
}
console.log('检查通过：颜色字面量只在 params.js 与 viewer.js 的常量里。');
