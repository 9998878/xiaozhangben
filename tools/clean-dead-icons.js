/* 一次性清理脚本：删掉 PATHS 字面量里被 v2 块覆盖的死数据定义
 * v2 块是这些 key 的唯一真源，字面量里的旧定义运行时恒被覆盖，解析与传输都是白费。
 * 跑完必须 node scripts/test.js 全绿。
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const HTML = path.join(ROOT, 'index.html');
const html = fs.readFileSync(HTML, 'utf8');

const i1 = html.indexOf('图标 v2：系统分类图标统一双色线性');
const i2 = html.indexOf('图标 v2 结束');
if (i1 < 0 || i2 < 0) { throw new Error('找不到 v2 块'); }
const v2keys = [...html.slice(i1, i2).matchAll(/PATHS\['([a-z0-9-]+)'\]/g)].map((m) => m[1]);

const p1 = html.indexOf('var PATHS = {');
const p2 = html.indexOf('自定义图标库');
if (p1 < 0 || p2 < 0) { throw new Error('找不到 PATHS 字面量'); }
const lit = html.slice(p1, p2);

/* 字面量条目按「行首缩进 + 'key':」切分 */
const lines = lit.split('\n');
const out = [];
let removed = 0, removedChars = 0;
let i = 0;
while (i < lines.length) {
  const line = lines[i];
  const m = /^\s*'([a-z0-9-]+)':/.exec(line);
  if (m && v2keys.includes(m[1])) {
    /* 条目可能跨多行（用 + 续行），吃到以 '],' 或 "'," 收尾的行为止 */
    let j = i;
    let seg = [];
    while (j < lines.length) {
      seg.push(lines[j]);
      const t = lines[j].trim();
      if (/[,;]\s*$/.test(t) && !/\+\s*$/.test(t)) { break; }
      j += 1;
    }
    removedChars += seg.join('\n').length;
    removed += 1;
    i = j + 1;
    continue;
  }
  out.push(line);
  i += 1;
}

const newLit = out.join('\n');
const result = html.slice(0, p1) + newLit + html.slice(p2);
fs.writeFileSync(HTML, result, 'utf8');
console.log('删除死数据条目：' + removed + ' 个');
console.log('释放字符：' + removedChars + '（约 ' + (removedChars / 1024).toFixed(1) + ' KB）');
console.log('index.html：' + html.length + ' → ' + result.length + ' 字符');
