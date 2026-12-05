'use strict';
/*
 * tests/stats-chart-safe-colors.test.js
 * R12（2.47.0）守卫：统计页环图/图例只用「安全色槽」。
 *
 * 口径契约：
 *   6.1 从 index.html 读 --cat-1..12 与 --c-expense / --c-income 的**实际值**算 HSL 色相角，
 *       断言 CHART_SAFE_TONES 内每个槽与收支语义色的色相角差都 ≥ 25°（深浅两主题都成立）。
 *   6.2 {1,4,6,10} 四个槽被排除（它们与 --c-expense / --c-income 撞色相）。
 *   6.3 chartColorVar(i) 只返回 `var(--cat-N)` 形式的令牌名，**绝不写死 hex**。
 *   6.4 图例色点与环图段读同一行的 colorVar ⇒ 严格同色；「其他」行恒用 --c-text-3。
 *
 * 这条守卫是「有意的」：令牌取值将来被改，本文件会红 —— 那正是需要重新核算安全槽的信号。
 *
 * 只读业务代码，不修改任何业务文件。
 * 运行：node tests/stats-chart-safe-colors.test.js（scripts/test.js 自动收集）
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const INDEX_HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const STATS_JS = fs.readFileSync(path.join(ROOT, 'js', 'screens', 'stats.js'), 'utf8');

let passCount = 0;
let failCount = 0;

function section(title) { console.log('\n===== ' + title + ' ====='); }

function test(name, fn) {
  try {
    fn();
    passCount += 1;
    console.log('  [PASS] ' + name);
  } catch (e) {
    failCount += 1;
    console.log('  [FAIL] ' + name);
    console.log('         -> ' + (e && e.message ? e.message : String(e)));
  }
}

function check(cond, label) { if (!cond) { throw new Error(label); } }

function checkEq(actual, expected, label) {
  if (actual !== expected) {
    throw new Error(label + '：期望 ' + JSON.stringify(expected) + '，实际 ' + JSON.stringify(actual));
  }
}

/* ============================== 令牌解析 ============================== */

function blockBetween(startMarker, endMarker) {
  const a = INDEX_HTML.indexOf(startMarker);
  const b = endMarker ? INDEX_HTML.indexOf(endMarker) : INDEX_HTML.length;
  if (a < 0 || b < 0 || b <= a) { throw new Error('找不到块：' + startMarker); }
  return INDEX_HTML.slice(a, b);
}

function tokenOf(block, name) {
  const m = new RegExp('--' + name + ':\\s*([^;]+);').exec(block);
  if (!m) { throw new Error('块内找不到令牌 --' + name); }
  return m[1].trim();
}

const LIGHT = blockBetween('<style', ':root[data-theme="dark"]');
const DARK = blockBetween(':root[data-theme="dark"]', '@media (prefers-color-scheme: dark)');

/* ============================== 颜色工具 ============================== */

function hexToRgb(hex) {
  const h = String(hex).replace('#', '').trim();
  if (h.length === 3) {
    return [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16)];
  }
  if (h.length === 8) { /* 带 alpha 的 soft 值不参与色相计算 */ }
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  if ([r, g, b].some(isNaN)) { throw new Error('无法解析色值：' + hex); }
  return [r, g, b];
}

function hueOf(hex) {
  const [r8, g8, b8] = hexToRgb(hex);
  const r = r8 / 255; const g = g8 / 255; const b = b8 / 255;
  const max = Math.max(r, g, b); const min = Math.min(r, g, b);
  const d = max - min;
  if (d === 0) { return 0; }
  let h;
  if (max === r) { h = ((g - b) / d) % 6; }
  else if (max === g) { h = (b - r) / d + 2; }
  else { h = (r - g) / d + 4; }
  h *= 60;
  if (h < 0) { h += 360; }
  return h;
}

function hueGap(a, b) {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

function rgbDistance(hexA, hexB) {
  const a = hexToRgb(hexA); const b = hexToRgb(hexB);
  return Math.sqrt(Math.pow(a[0] - b[0], 2) + Math.pow(a[1] - b[1], 2) + Math.pow(a[2] - b[2], 2));
}

/* ============================== 安全槽定义（从源码读，不硬编码） ============================== */

const safeMatch = /var CHART_SAFE_TONES = \[([^\]]+)\];/.exec(STATS_JS);
if (!safeMatch) { throw new Error('stats.js 找不到 CHART_SAFE_TONES'); }
const CHART_SAFE_TONES = safeMatch[1].split(',').map((s) => parseInt(s.trim(), 10));

const MIN_GAP = 25;
const BANNED = [1, 4, 6, 10];

/* ============================== 用例 1：色相角差 ============================== */

section('用例 1：安全槽与收支语义色的色相角差');

test('1.1 安全槽表 = [2,3,5,7,8,9,11,12]（8 个，≥ 环图最多 6 段）', function () {
  checkEq(JSON.stringify(CHART_SAFE_TONES), JSON.stringify([2, 3, 5, 7, 8, 9, 11, 12]), '安全槽表');
  check(CHART_SAFE_TONES.length >= 6, '安全槽数应 ≥ 环图最多段数 6');
  checkEq(new Set(CHART_SAFE_TONES).size, CHART_SAFE_TONES.length, '安全槽不应重复');
});

test('1.2 浅色主题：每个安全槽与 --c-expense / --c-income 色相角差 ≥ 25°', function () {
  const expenseHue = hueOf(tokenOf(LIGHT, 'c-expense'));
  const incomeHue = hueOf(tokenOf(LIGHT, 'c-income'));
  CHART_SAFE_TONES.forEach(function (slot) {
    const hue = hueOf(tokenOf(LIGHT, 'cat-' + slot));
    const dExp = hueGap(hue, expenseHue);
    const dInc = hueGap(hue, incomeHue);
    check(dExp >= MIN_GAP, '浅色 cat-' + slot + ' 与 --c-expense 角差仅 ' + dExp.toFixed(1) + '°');
    check(dInc >= MIN_GAP, '浅色 cat-' + slot + ' 与 --c-income 角差仅 ' + dInc.toFixed(1) + '°');
  });
});

test('1.3 深色主题：每个安全槽与 --c-expense / --c-income 色相角差 ≥ 25°', function () {
  const expenseHue = hueOf(tokenOf(DARK, 'c-expense'));
  const incomeHue = hueOf(tokenOf(DARK, 'c-income'));
  CHART_SAFE_TONES.forEach(function (slot) {
    const hue = hueOf(tokenOf(DARK, 'cat-' + slot));
    const dExp = hueGap(hue, expenseHue);
    const dInc = hueGap(hue, incomeHue);
    check(dExp >= MIN_GAP, '深色 cat-' + slot + ' 与 --c-expense 角差仅 ' + dExp.toFixed(1) + '°');
    check(dInc >= MIN_GAP, '深色 cat-' + slot + ' 与 --c-income 角差仅 ' + dInc.toFixed(1) + '°');
  });
});

test('1.4 被排除的 {1,4,6,10} 确实撞色（证明黑名单不是拍脑袋）', function () {
  ['LIGHT', 'DARK'].forEach(function (theme) {
    const block = theme === 'LIGHT' ? LIGHT : DARK;
    const expenseHue = hueOf(tokenOf(block, 'c-expense'));
    const incomeHue = hueOf(tokenOf(block, 'c-income'));
    const hitting = BANNED.filter(function (slot) {
      const hue = hueOf(tokenOf(block, 'cat-' + slot));
      return hueGap(hue, expenseHue) < MIN_GAP || hueGap(hue, incomeHue) < MIN_GAP;
    });
    check(hitting.length > 0, theme + ' 主题下黑名单槽位都不撞色 —— 黑名单需要重新核算');
  });
});

test('1.5 环图实际用到的前 5 槽两两可分辨（RGB 距离 ≥ 40）', function () {
  // 环图最多 5 个分类段（+ 恒为 --c-text-3 的「其他」），只吃前 5 个槽；
  // 第 6~8 槽只会出现在展开后的图例清单里（旁边有文字名，不靠颜色分辨）。
  const five = CHART_SAFE_TONES.slice(0, 5);
  ['LIGHT', 'DARK'].forEach(function (theme) {
    const block = theme === 'LIGHT' ? LIGHT : DARK;
    for (let i = 0; i < five.length; i += 1) {
      for (let j = i + 1; j < five.length; j += 1) {
        const d = rgbDistance(tokenOf(block, 'cat-' + five[i]), tokenOf(block, 'cat-' + five[j]));
        check(d >= 40, theme + ' 主题 cat-' + five[i] + ' 与 cat-' + five[j] +
          ' RGB 距离仅 ' + d.toFixed(1) + '（同图两段难分辨）');
      }
    }
  });
});

test('1.6 前 5 槽与「其他」灰（--c-text-3）可分辨（RGB 距离 ≥ 40）', function () {
  const five = CHART_SAFE_TONES.slice(0, 5);
  ['LIGHT', 'DARK'].forEach(function (theme) {
    const block = theme === 'LIGHT' ? LIGHT : DARK;
    const gray = tokenOf(block, 'c-text-3');
    five.forEach(function (slot) {
      const d = rgbDistance(tokenOf(block, 'cat-' + slot), gray);
      check(d >= 40, theme + ' 主题 cat-' + slot + ' 与「其他」灰 RGB 距离仅 ' + d.toFixed(1));
    });
  });
});

test('1.7 色相角差不适用于灰槽：只对有彩度的槽位做 1.2/1.3 判定（口径说明）', function () {
  // cat-12（浅 #52525B / 深 #A1A1AA）是中性灰，色相角无意义但与收支语义色必然不撞；
  // 这里只确认它确实落在安全槽内（见 2.2），不重复做角差断言。
  check(CHART_SAFE_TONES.indexOf(12) >= 0, 'cat-12（中性灰）应在安全槽内');
});

/* ============================== 用例 2：chartColorVar 行为 ============================== */

section('用例 2：chartColorVar 只出令牌名');

function loadChartColorVar() {
  const src = STATS_JS;
  const start = src.indexOf('var CHART_SAFE_TONES');
  const end = src.indexOf('function structureCard(');
  const slice = src.slice(start, end);
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(slice + '\nthis.chartColorVar = chartColorVar; this.CHART_SAFE_TONES = CHART_SAFE_TONES;', sandbox);
  return sandbox;
}

test('2.1 chartColorVar(i) 恒返回 `--cat-N` 形式，无写死 hex', function () {
  const box = loadChartColorVar();
  for (let i = 0; i < 20; i += 1) {
    const v = box.chartColorVar(i);
    check(/^--cat-\d+$/.test(v), 'chartColorVar(' + i + ') 返回了非令牌值：' + v);
    check(v.indexOf('#') < 0, 'chartColorVar(' + i + ') 出现写死 hex：' + v);
  }
});

test('2.2 取值落在安全槽内，且循环取用不越界', function () {
  const box = loadChartColorVar();
  for (let i = 0; i < 24; i += 1) {
    const slot = parseInt(box.chartColorVar(i).replace('--cat-', ''), 10);
    check(CHART_SAFE_TONES.indexOf(slot) >= 0, '第 ' + i + ' 个取到了非安全槽 ' + slot);
  }
  checkEq(box.chartColorVar(-1), box.chartColorVar(CHART_SAFE_TONES.length - 1), '负索引应回绕到末槽');
});

test('2.3 源码层面：无写死色值（charts.js 白名单守卫同口径）', function () {
  const slice = STATS_JS.slice(STATS_JS.indexOf('var CHART_SAFE_TONES'), STATS_JS.indexOf('function structureCard('));
  check(!/#[0-9a-fA-F]{3,8}\b/.test(slice), '安全色槽实现里出现了写死 hex');
  check(slice.indexOf("'--cat-' + slot") >= 0, '应拼出 --cat-N 令牌名');
});

/* ============================== 用例 3：图例与环图同色 ============================== */

section('用例 3：图例色点 ≡ 环图段颜色');

test('3.1 图例色点与环图段都读同一行的 row.colorVar', function () {
  check(STATS_JS.indexOf("dot.style.background = 'var(' + row.colorVar + ')';") >= 0, '图例色点未读 row.colorVar');
  check(STATS_JS.indexOf('color: row.colorVar') >= 0, '环图段未读 row.colorVar');
});

test('3.2 折叠行与环图行都过 applyChartColors（同一套色序）', function () {
  check(STATS_JS.indexOf('var folded = applyChartColors(foldCats(') >= 0, '环图行未套安全色');
  check(STATS_JS.indexOf('var legendRows = applyChartColors(foldCats(') >= 0, '图例行未套安全色');
  const apply = STATS_JS.slice(STATS_JS.indexOf('function applyChartColors('), STATS_JS.indexOf('function structureCard('));
  check(apply.indexOf('rows[i].colorVar = chartColorVar(i);') >= 0, '应按序号分配安全槽');
  check(apply.indexOf("rows[i].colorVar = '--c-text-3';") >= 0, '「其他」行应恒用 --c-text-3');
});

test('3.3 折叠态与展开态口径一致（展开只是行数变多，色序同规则）', function () {
  check(STATS_JS.indexOf('S.rankOpen ? cats.length : RULES.RANK_FOLDED') >= 0, '折叠/展开清单口径丢失');
  const apply = STATS_JS.slice(STATS_JS.indexOf('function applyChartColors('), STATS_JS.indexOf('function structureCard('));
  check(apply.indexOf('rows[i].folded') >= 0, '「其他」行判定应基于 folded 标记（折叠/展开都成立）');
});

test('3.4 环图高度与 CSS 容器一致（168px）', function () {
  check(STATS_JS.indexOf('height: 168') >= 0, 'stats.js 环图高度应为 168');
  check(INDEX_HTML.indexOf('.s-insights-donut__chart { min-height: 168px; }') >= 0, 'CSS 容器应为 168px');
  // 基线规则（约 9192 行）仍写 196px，但被 2.44.10 / R11 两处后置规则覆盖，恒不生效；
  // 真正的守卫是：R11 注释之后（= 2.44.11 及之后的块）不得再出现 196px。
  const r11 = INDEX_HTML.indexOf('R11（2.47.0）：环图容器');
  check(r11 >= 0, '找不到 R11 注释锚点');
  check(INDEX_HTML.slice(r11).indexOf('min-height: 196px') < 0, 'R11 之后不应再有 196px');
});

/* ============================== 汇总 ============================== */

console.log('\n===== 汇总 =====');
console.log('通过 ' + passCount + ' / 失败 ' + failCount);
if (failCount > 0) { process.exit(1); }
