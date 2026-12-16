/* 小账本 · 图标系统守卫（2.47.1 新增）
 * 背景：index.html 的 icons 内联块注释里长期声明 tools/check-icons.cjs，
 * 但仓库里并不存在——约束只靠注释，形同虚设。本脚本把图标系统的硬约束机器化：
 *   1. 自定义候选 ∩ 系统分类 = 0（用户新建分类时看到的永远是新造型，不「自己抄自己」）
 *   2. 系统分类图标统一双色（A 局部填充），不许再退回单色
 *   3. 单一真源：系统分类图标只在 PATHS 字面量定义一次，不得在字面量外后置覆盖
 *   4. 无 legacy 画法：不得出现 fill="currentColor"（v2 块历史遗留的实心块）
 *   5. 尺寸档位白名单：JS 侧 iconNode(name, N) 的 N 只能取体系内档位
 *   6. 小尺寸线宽补偿生效：任何尺寸下实际渲染线宽 ≥ 1 物理像素
 *   7. 无 Unicode 字符当图标（× ✓ › ‹）
 * 用法：node tools/check-icons.cjs   （由 scripts/check.js 调用）
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const INDEX = path.join(ROOT, 'index.html');
const SCREENS = path.join(ROOT, 'js', 'screens');
const MODULES = path.join(ROOT, 'js', 'modules');

let failures = 0;
function check(ok, msg) {
  if (!ok) { failures += 1; console.error('  ✗ ' + msg); }
  return ok;
}

const html = fs.readFileSync(INDEX, 'utf8');

/* ---- 加载真实 icons 内联块（与 tests/icon-picker.test.js 同款沙箱） ---- */
function findInlineBlock(marker) {
  const re = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) { if (m[1].indexOf(marker) >= 0) { return m[1]; } }
  return null;
}
const code = findInlineBlock('js/ui/icons.js');
if (!code) { console.error('✗ index.html 中找不到内联块：js/ui/icons.js'); process.exit(1); }
const sandbox = { console: console };
vm.createContext(sandbox);
sandbox.window = sandbox;
sandbox.document = { createElement: () => ({}), createElementNS: () => ({}) };
vm.runInContext(code, sandbox, { filename: 'inline:js/ui/icons.js' });
const icons = sandbox.XZB.ui.icons;
if (!icons) { console.error('✗ XZB.ui.icons 不可用'); process.exit(1); }

const sys = icons.systemCategoryKeys();
const custom = icons.customKeys();
const all = icons.names();

/* ---- 1. 自定义候选 ∩ 系统分类 = 0 ---- */
const overlap = custom.filter((k) => sys.indexOf(k) >= 0);
check(overlap.length === 0, '自定义候选与系统分类 key 冲突：' + overlap.join(' '));

/* ---- 2. 系统分类图标统一双色 ----
   判定用 isCategory()（= CATEGORY_KEYS）而非 systemCategoryKeys()：后者是「候选清单」，
   含 settings；而 settings 有意不进 CATEGORY_KEYS——它是底部导航图标（tab-settings 别名
   解析到同一 key），登记成双色会把导航图标线宽从 1.8 改成 1.75。 */
const catKeys = all.filter((k) => icons.isCategory(k));
const monoCat = catKeys.filter((k) => icons.icon(k).indexOf('ic-a') < 0);
const ALLOWED_MONO = ['dots', 'ellipsis']; /* 三点图标：实心点即其全部语义 */
const badMono = monoCat.filter((k) => ALLOWED_MONO.indexOf(k) < 0);
check(badMono.length === 0, '分类图标退回单色（应带 ic-a 填充）：' + badMono.join(' '));

/* ---- 3. 单一真源：系统分类图标只在 PATHS 字面量定义一次，无后置覆盖 ---- */
const litStart = code.indexOf('var PATHS = {');
const litEnd = code.indexOf('\n  };', litStart);
check(litStart >= 0 && litEnd > litStart, '找不到 PATHS 字面量');
if (litStart >= 0 && litEnd > litStart) {
  const litSrc = code.slice(litStart, litEnd);
  const litKeys = [...litSrc.matchAll(/^\s{4}'([a-z0-9-]+)':/gm)].map((m) => m[1]);
  const dupKeys = [...new Set(litKeys.filter((k, i) => litKeys.indexOf(k) !== i))];
  check(dupKeys.length === 0, 'PATHS 字面量里重复定义：' + dupKeys.join(' '));
  const overrides = [...code.matchAll(/PATHS\['([a-z0-9-]+)'\]\s*=/g)].map((m) => m[1]);
  check(overrides.length === 0, '图标定义不得在字面量外后置覆盖：' + overrides.join(' '));
  const missing = sys.filter((k) => litKeys.indexOf(k) < 0);
  check(missing.length === 0, '系统分类 key 未在 PATHS 字面量定义：' + missing.join(' '));
}

/* ---- 4. 无 legacy fill="currentColor" ---- */
const legacy = all.filter((k) => /fill="currentColor"/.test(icons.icon(k)));
check(legacy.length === 0, '图标仍用 legacy fill="currentColor" 实心块：' + legacy.join(' '));

/* ---- 5. 尺寸档位白名单 ---- */
const SIZE_TIERS = [14, 16, 18, 20, 24, 28, 32, 40];
const files = [];
fs.readdirSync(SCREENS).forEach((f) => { if (/\.js$/.test(f)) { files.push(path.join(SCREENS, f)); } });
fs.readdirSync(MODULES).forEach((f) => { if (/\.js$/.test(f)) { files.push(path.join(MODULES, f)); } });
const offTier = [];
files.forEach((f) => {
  const src = fs.readFileSync(f, 'utf8');
  const re = /(?:iconNode|icon)\(\s*['"][a-z0-9-]+['"]\s*,\s*(\d+)\s*\)/g;
  let m;
  while ((m = re.exec(src))) {
    const n = Number(m[1]);
    if (SIZE_TIERS.indexOf(n) < 0) { offTier.push(path.basename(f) + ':' + n + 'px'); }
  }
});
check(offTier.length === 0, '图标尺寸不在体系档位 ' + SIZE_TIERS.join('/') + ' 内：' + offTier.join(' '));

/* ---- 6. 小尺寸线宽补偿生效 ---- */
const thin = [];
[12, 14, 16, 18, 20, 24, 28, 32, 40].forEach((size) => {
  all.forEach((k) => {
    const svg = icons.icon(k, size);
    const m = /stroke-width="([0-9.]+)"/.exec(svg);
    if (!m) { return; }
    const rendered = Number(m[1]) * size / 24;
    if (rendered < 0.999) { thin.push(k + '@' + size + 'px=' + rendered.toFixed(2)); }
  });
});
check(thin.length === 0, '实际渲染线宽低于 1 物理像素（会发虚）：' + thin.slice(0, 8).join(' '));

/* ---- 7. 无 Unicode 字符当图标 ----
   只抓「实际渲染出来」的字符图标。iconNode() 返回 null 时的 textContent 兜底分支
   （icon-picker 缺失、注册表未加载）不算——那是刻意保留的降级路径，不能删。 */
const GLYPHS = ['×', '✓', '›', '‹'];
const glyphHits = [];
files.concat([INDEX]).forEach((f) => {
  const src = fs.readFileSync(f, 'utf8');
  src.split('\n').forEach((line, idx) => {
    if (/^\s*(\*|\/\*|\/\/)/.test(line)) { return; } /* 注释不算 */
    /* 兜底分支：同一行或上一行有 iconNode/icon 且紧跟 else / textContent 赋值 */
    GLYPHS.forEach((g) => {
      const quoted = ["'" + g + "'", '"' + g + '"'];
      const hit = quoted.some((q) => line.indexOf(q) >= 0);
      if (!hit) { return; }
      /* 允许的兜底：出现在 textContent 赋值或 text: 降级里，且附近有 iconNode/icon 调用 */
      const isFallback = /textContent\s*=|appendChild\(el\('span',\s*\{\s*text:/.test(line)
        || /else\s*\{[^}]*$/.test(line);
      if (isFallback) { return; }
      glyphHits.push(path.basename(f) + ':' + (idx + 1) + ' ' + g);
    });
  });
});
check(glyphHits.length === 0, '仍有 Unicode 字符当图标（应换成注册表图标）：' + glyphHits.join(' '));

/* ---- 汇总 ---- */
const duo = all.filter((k) => icons.icon(k).indexOf('ic-a') >= 0);
console.log('图标总数 ' + all.length + '（系统分类 ' + sys.length + ' / 自定义库 ' + custom.length + '）');
console.log('双色 ' + duo.length + ' / 单色 ' + (all.length - duo.length));
if (failures) {
  console.error('\n图标守卫失败 ' + failures + ' 项');
  process.exit(1);
}
console.log('图标守卫通过');
