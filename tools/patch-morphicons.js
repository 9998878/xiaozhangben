/* 为 12 枚 Morphicons 老线性分类图标补 A() 局部填充（2.47.1）
 * 这批是 Lucide 风格的旧图标，路径比 v2 块复杂，但画法口径一致：
 * 只填主体封闭面（20%~40% 面积），细节仍走 S() 描边。
 * 跑完必须 node tools/check-icons.cjs 与 node scripts/test.js 全绿。
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const HTML = path.join(ROOT, 'index.html');
const html = fs.readFileSync(HTML, 'utf8');

/* key -> accent 填充 path d（主体封闭面） */
const A = {
  /* 店面：遮阳棚 + 门脸，填门脸主体 */
  store: 'M4 10.95V19a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8.05Z',
  /* 咖啡：杯身 */
  coffee: 'M5 9h14v8a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4Z',
  /* 披萨：整片扇形 */
  pizza: 'M21.964 20.732a1 1 0 0 1-1.232 1.232l-18-5a1 1 0 0 1-.695-1.232A19.68 19.68 0 0 1 15.732 2.037a1 1 0 0 1 1.232.695z',
  /* 货车：货厢 */
  truck: 'M4 4h8a2 2 0 0 1 2 2v12H3a1 1 0 0 1-1-1V6a2 2 0 0 1 2-2Z',
  /* 水滴：整滴 */
  droplet: 'M12 22a7 7 0 0 0 7-7c0-2-1-3.9-3-5.5s-3.5-4-4-6.5c-.5 2.5-2 4.9-4 6.5S5 13 5 15a7 7 0 0 0 7 7',
  /* 楼：楼体 */
  building: 'M6 2h12a2 2 0 0 1 2 2v18H4V4a2 2 0 0 1 2-2Z',
  /* 耳机：头梁弧带 */
  headphones: 'M3 13a9 9 0 0 1 18 0v1H3Z',
  /* 胶片：片格 */
  film: 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z',
  /* 学位帽：帽顶菱形 */
  graduation: 'M21.42 10.922a1 1 0 0 0-.019-1.838L12.83 5.18a2 2 0 0 0-1.66 0L2.6 9.08a1 1 0 0 0 0 1.832l8.57 3.908a2 2 0 0 0 1.66 0z',
  /* 皇冠：冠身 */
  crown: 'M11.562 3.266a.5.5 0 0 1 .876 0L15.39 8.87a1 1 0 0 0 1.516.294L21.183 5.5a.5.5 0 0 1 .798.519l-2.834 10.246a1 1 0 0 1-.956.734H5.81a1 1 0 0 1-.957-.734L2.02 6.02a.5.5 0 0 1 .798-.519l4.276 3.664a1 1 0 0 0 1.516-.294z',
  /* 钻石：整颗 */
  diamond: 'M2.7 10.3a2.41 2.41 0 0 0 0 3.41l7.59 7.59a2.41 2.41 0 0 0 3.41 0l7.59-7.59a2.41 2.41 0 0 0 0-3.41L13.7 2.71a2.41 2.41 0 0 0-3.41 0Z'
};

let changed = 0;
let out = html;
Object.keys(A).forEach(function (key) {
  /* 定位字面量条目：'key': '<path .../>...'，可能跨行 */
  const re = new RegExp("(\\s*'" + key + "':\\s*)('(?:[^'\\\\]|\\\\.)*'(?:\\s*\\+\\s*'(?:[^'\\\\]|\\\\.)*')*)", 'm');
  const m = re.exec(out);
  if (!m) { console.log('MISS ' + key); return; }
  const body = m[2];
  /* A() 放在最前：填充在下、描边在上，描边压住填充边缘 */
  const next = m[1] + "A('" + A[key] + "')\n      + " + body;
  out = out.slice(0, m.index) + next + out.slice(m.index + m[0].length);
  changed += 1;
});

fs.writeFileSync(HTML, out, 'utf8');
console.log('已补 accent 填充：' + changed + ' 枚');
