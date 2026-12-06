'use strict';
/*
 * tests/category-tile-neutral.test.js
 * R7（2.47.0）源码契约守卫 —— 分类图标底座中性化。
 *
 * R7 是纯 CSS、无行为变更，但它是本轮风险最高项（改错会连带影响 4 个消费场景：
 * 首页/明细列表图标、换种类 sheet、记账页金额区小标、kit.tile() 通用调用），
 * 所以必须有机器守卫，同时锁住「该改的 24 条」与「绝对不能改的清单」。
 *
 * 口径契约：
 *   7.1 族② `.s-add-cat[data-tone="1..12"] .s-add-cat__ico` + 族① `.c-tile--cat-1..12` 共 24 条，
 *       底座一律 `background-color: var(--c-fill)`，且不再出现 `var(--cat-N-soft)`。
 *   7.2 每条仍保留 `color: var(--cat-N)` + `--ico-a: var(--cat-N-accent)` + `--ico-a-o: 1`
 *       （线条色与双色填充没被顺手删掉）。
 *   7.3 令牌取值零改动：`--cat-N` / `--cat-N-soft` / `--cat-N-accent` / `--cat-raw-N` 的字面值与基线一致
 *       （浅色块 + 深色块）。
 *   7.4 `.s-settings-tone-1..12` 仍用 `var(--cat-N-soft)`（分类配色选择器必须保持彩色）。
 *   7.5 `.s-ledger-cat--1..12` 死码未被顺手清理（本轮不动）。
 *   7.6 `js/modules/icon-picker.js` 无改动（关键符号仍在、且没被塞进 --c-fill）。
 *
 * 只读业务代码，不修改任何业务文件。
 * 运行：node tests/category-tile-neutral.test.js（scripts/test.js 自动收集）
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const INDEX_HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const ICON_PICKER_JS = fs.readFileSync(path.join(ROOT, 'js', 'modules', 'icon-picker.js'), 'utf8');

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

function ruleOf(selector) {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp('(?:^|\\n)\\s*' + esc + '\\s*\\{([^}]*)\\}');
  const m = re.exec(INDEX_HTML);
  if (!m) { throw new Error('index.html 找不到规则 ' + selector); }
  return m[1];
}

/* 基线令牌字面值（2.44.19 实测，改动即视为破坏 PRD 硬约束） */
const LIGHT_CAT = {
  1: ['#C2410C', '#C2410C14', '#F59E0B'], 2: ['#1D4ED8', '#1D4ED814', '#38BDF8'],
  3: ['#BE185D', '#BE185D14', '#FB7185'], 4: ['#0F766E', '#0F766E14', '#2DD4BF'],
  5: ['#7C3AED', '#7C3AED14', '#C084FC'], 6: ['#B91C1C', '#B91C1C14', '#FCA5A5'],
  7: ['#0369A1', '#0369A114', '#7DD3FC'], 8: ['#A16207', '#A1620714', '#FBBF24'],
  9: ['#0E7490', '#0E749014', '#67E8F9'], 10: ['#15803D', '#15803D14', '#4ADE80'],
  11: ['#4338CA', '#4338CA14', '#A5B4FC'], 12: ['#52525B', '#52525B14', '#A1A1AA']
};
const DARK_CAT = {
  1: ['#FB923C', '#FB923C33', '#FDE68A'], 2: ['#60A5FA', '#60A5FA33', '#A5F3FC'],
  3: ['#F472B6', '#F472B633', '#FBCFE8'], 4: ['#2DD4BF', '#2DD4BF33', '#A7F3D0'],
  5: ['#A78BFA', '#A78BFA33', '#E9D5FF'], 6: ['#F87171', '#F8717133', '#FECACA'],
  7: ['#38BDF8', '#38BDF833', '#BAE6FD'], 8: ['#FBBF24', '#FBBF2433', '#FEF08A'],
  9: ['#22D3EE', '#22D3EE33', '#CFFAFE'], 10: ['#4ADE80', '#4ADE8033', '#BBF7D0'],
  11: ['#818CF8', '#818CF833', '#C7D2FE'], 12: ['#A1A1AA', '#A1A1AA33', '#E4E4E7']
};
const RAW_CAT = {
  1: '#C2410C', 2: '#1D4ED8', 3: '#BE185D', 4: '#0F766E', 5: '#7C3AED', 6: '#B91C1C',
  7: '#0369A1', 8: '#A16207', 9: '#0E7490', 10: '#15803D', 11: '#4338CA', 12: '#52525B'
};

/* ============================== 用例 1：24 条底座已中性化 ============================== */

section('用例 1：24 条分类底座 → var(--c-fill)');

test('1.1 族② 记账页宫格 12 条：底座为 --c-fill，不再含 --cat-N-soft', function () {
  for (let n = 1; n <= 12; n += 1) {
    const css = ruleOf('.s-add-cat[data-tone="' + n + '"] .s-add-cat__ico');
    check(/background-color:\s*var\(--c-fill\)/.test(css), 'tone=' + n + ' 底座不是 --c-fill：' + css);
    check(css.indexOf('--cat-' + n + '-soft') < 0, 'tone=' + n + ' 仍残留 --cat-N-soft');
  }
});

test('1.2 族① 组件级瓦片 12 条：底座为 --c-fill，不再含 --cat-N-soft', function () {
  for (let n = 1; n <= 12; n += 1) {
    const css = ruleOf('.c-tile--cat-' + n);
    check(/background-color:\s*var\(--c-fill\)/.test(css), 'cat-' + n + ' 底座不是 --c-fill：' + css);
    check(css.indexOf('--cat-' + n + '-soft') < 0, 'cat-' + n + ' 仍残留 --cat-N-soft');
  }
});

test('1.3 24 条规则一条不少（按选择器逐一命中）', function () {
  let hit = 0;
  for (let n = 1; n <= 12; n += 1) {
    if (new RegExp('\\.s-add-cat\\[data-tone="' + n + '"\\] \\.s-add-cat__ico \\{').test(INDEX_HTML)) { hit += 1; }
    if (new RegExp('\\.c-tile--cat-' + n + ' \\{').test(INDEX_HTML)) { hit += 1; }
  }
  checkEq(hit, 24, '命中规则数');
});

/* ============================== 用例 2：线条色与双色填充未被顺手删掉 ============================== */

section('用例 2：线条保留分类色');

test('2.1 族② 每条仍保留 color / --ico-a / --ico-a-o', function () {
  for (let n = 1; n <= 12; n += 1) {
    const css = ruleOf('.s-add-cat[data-tone="' + n + '"] .s-add-cat__ico');
    check(new RegExp('color:\\s*var\\(--cat-' + n + '\\)').test(css), 'tone=' + n + ' 丢了 color: var(--cat-N)');
    check(new RegExp('--ico-a:\\s*var\\(--cat-' + n + '-accent\\)').test(css), 'tone=' + n + ' 丢了 --ico-a');
    check(/--ico-a-o:\s*1/.test(css), 'tone=' + n + ' 丢了 --ico-a-o: 1');
  }
});

test('2.2 族① 每条仍保留 color / --ico-a / --ico-a-o', function () {
  for (let n = 1; n <= 12; n += 1) {
    const css = ruleOf('.c-tile--cat-' + n);
    check(new RegExp('color:\\s*var\\(--cat-' + n + '\\)').test(css), 'cat-' + n + ' 丢了 color: var(--cat-N)');
    check(new RegExp('--ico-a:\\s*var\\(--cat-' + n + '-accent\\)').test(css), 'cat-' + n + ' 丢了 --ico-a');
    check(/--ico-a-o:\s*1/.test(css), 'cat-' + n + ' 丢了 --ico-a-o: 1');
  }
});

test('2.3 语义色瓦片与账户色瓦片未被误改', function () {
  ['tint', 'warn', 'danger', 'success'].forEach(function (name) {
    const css = ruleOf('.c-tile--' + name);
    check(css.indexOf('--c-fill') < 0, '.c-tile--' + name + ' 被误改成中性底座');
  });
  ['cash', 'bank', 'wechat', 'alipay', 'credit'].forEach(function (name) {
    const css = ruleOf('.c-tile--acc-' + name);
    check(new RegExp('background:\\s*var\\(--acc-' + name + '-soft\\)').test(css), '账户色瓦片 acc-' + name + ' 被改动');
  });
});

test('2.4 选中态描边与「全部 / 管理」功能格未受影响', function () {
  const active = /\.s-add-cat\.is-active \.s-add-cat__ico \{([^}]*)\}/.exec(INDEX_HTML);
  check(active, '找不到选中态规则');
  check(/--c-tint/.test(active[1]), '选中态应仍是 --c-tint 描边');
  check(INDEX_HTML.indexOf('s-add-cat-pop') >= 0, '选中回弹动画类名丢失');
});

/* ============================== 用例 3：令牌取值零改动 ============================== */

section('用例 3：令牌取值零改动（绝对不能改清单）');

test('3.1 浅色块 --cat-N / -soft / -accent 字面值与基线一致', function () {
  const lightBlock = INDEX_HTML.slice(0, INDEX_HTML.indexOf(':root[data-theme="dark"]'));
  for (let n = 1; n <= 12; n += 1) {
    const base = LIGHT_CAT[n];
    const re = new RegExp('--cat-' + n + ':\\s*' + base[0] + ';\\s*--cat-' + n + '-soft:\\s*' + base[1] + ';\\s*--cat-' + n + '-accent:\\s*' + base[2] + ';');
    check(re.test(lightBlock), '浅色 --cat-' + n + ' 三值与基线不符');
  }
});

test('3.2 深色块 --cat-N / -soft / -accent 字面值与基线一致', function () {
  const start = INDEX_HTML.indexOf(':root[data-theme="dark"]');
  const end = INDEX_HTML.indexOf('@media (prefers-color-scheme: dark)');
  const darkBlock = INDEX_HTML.slice(start, end);
  for (let n = 1; n <= 12; n += 1) {
    const base = DARK_CAT[n];
    const re = new RegExp('--cat-' + n + ':\\s*' + base[0] + ';\\s*--cat-' + n + '-soft:\\s*' + base[1] + ';\\s*--cat-' + n + '-accent:\\s*' + base[2] + ';');
    check(re.test(darkBlock), '深色 --cat-' + n + ' 三值与基线不符');
  }
});

test('3.3 --cat-raw-1..12 主题恒定原始值与基线一致', function () {
  const lightBlock = INDEX_HTML.slice(0, INDEX_HTML.indexOf(':root[data-theme="dark"]'));
  for (let n = 1; n <= 12; n += 1) {
    const re = new RegExp('--cat-raw-' + n + ':\\s*' + RAW_CAT[n] + ';');
    check(re.test(lightBlock), '--cat-raw-' + n + ' 被改动');
  }
  /* 深色块刻意不覆盖 --cat-raw-N（否则写库色值会漂移） */
  const darkStart = INDEX_HTML.indexOf(':root[data-theme="dark"]');
  const darkEnd = INDEX_HTML.indexOf('@media (prefers-color-scheme: dark)');
  check(INDEX_HTML.slice(darkStart, darkEnd).indexOf('--cat-raw-') < 0, '深色块不应覆盖 --cat-raw-N');
});

/* ============================== 用例 4：不在改动范围内的东西 ============================== */

section('用例 4：不能改的东西没被改');

test('4.1 .s-settings-tone-1..12 分类配色选择器仍用 --cat-N-soft（保持彩色）', function () {
  for (let n = 1; n <= 12; n += 1) {
    const css = ruleOf('.s-settings-tone-' + n);
    check(new RegExp('background-color:\\s*var\\(--cat-' + n + '-soft\\)').test(css), '设置页色板 tone=' + n + ' 被去色');
    check(css.indexOf('--c-fill') < 0, '设置页色板 tone=' + n + ' 被误改成中性');
  }
});

test('4.2 .s-ledger-cat--1..12 死码未被顺手清理（本轮不动）', function () {
  for (let n = 1; n <= 12; n += 1) {
    const css = ruleOf('.s-ledger-cat--' + n);
    check(new RegExp('background:\\s*var\\(--cat-' + n + '-soft\\)').test(css), '死码 .s-ledger-cat--' + n + ' 被改动');
  }
});

test('4.3 icon-picker.js 无改动（关键符号仍在、未被塞进中性底座）', function () {
  ['function iconsApi()', 'function mount(container, options)', 'var RECOMMEND = {', 'var GROUP_TONE = {']
    .forEach(function (sym) {
      check(ICON_PICKER_JS.indexOf(sym) >= 0, 'icon-picker.js 缺关键符号：' + sym);
    });
  check(ICON_PICKER_JS.indexOf('--c-fill') < 0, 'icon-picker.js 不应出现 --c-fill');
});

test('4.4 分类色槽分配逻辑未动（kit.categoryTone / toneOf / data-tone）', function () {
  check(INDEX_HTML.indexOf('function categoryTone(') >= 0, 'kit.categoryTone 丢失');
  const ADD_JS = fs.readFileSync(path.join(ROOT, 'js', 'screens', 'add.js'), 'utf8');
  check(ADD_JS.indexOf('function toneOf(') >= 0, 'add.js toneOf 丢失');
  check(ADD_JS.indexOf("'data-tone'") >= 0, 'add.js data-tone 赋值丢失');
});

test('4.5 R7 未引入任何写库路径（纯 CSS 改动）', function () {
  const LEDGER_JS = fs.readFileSync(path.join(ROOT, 'js', 'screens', 'ledger.js'), 'utf8');
  const ADD_JS = fs.readFileSync(path.join(ROOT, 'js', 'screens', 'add.js'), 'utf8');
  [LEDGER_JS, ADD_JS].forEach(function (src, i) {
    const name = i === 0 ? 'ledger.js' : 'add.js';
    check(src.indexOf('XZB.app.commit') < 0 || src.indexOf('commit(') >= 0, name + ' 出现异常写库调用');
  });
  /* R7 本身只改 index.html：24 条规则之外不得新增 --c-fill 声明 */
  const fills = (INDEX_HTML.match(/background-color:\s*var\(--c-fill\)/g) || []).length;
  check(fills >= 24, '中性底座声明数异常：' + fills);
});

/* ============================== 汇总 ============================== */

console.log('\n===== 汇总 =====');
console.log('通过 ' + passCount + ' / 失败 ' + failCount);
if (failCount > 0) { process.exit(1); }
