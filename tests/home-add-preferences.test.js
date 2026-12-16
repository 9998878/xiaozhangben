'use strict';
/*
 * tests/home-add-preferences.test.js
 * 锁定用户明确指定的三条长期偏好：
 *   1. 绿色表示支出、红色表示收入（浅色/深色主题都成立，日历净额配色同向）；
 *   2. 首页摘要支出与收入等宽两列占满整行、字号一致，收入从行中点开始，结余小巧放第二排；
 *   3. 记一笔先展示纯净分类选择页，点击分类后才弹出金额输入与键盘。
 *
 * 运行：node tests/home-add-preferences.test.js
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const INDEX = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').replace(/\r\n/g, '\n');
const HOME = fs.readFileSync(path.join(ROOT, 'js', 'screens', 'home.js'), 'utf8').replace(/\r\n/g, '\n');
const ADD = fs.readFileSync(path.join(ROOT, 'js', 'screens', 'add.js'), 'utf8').replace(/\r\n/g, '\n');
const CAL = fs.readFileSync(path.join(ROOT, 'js', 'screens', 'calendar.js'), 'utf8').replace(/\r\n/g, '\n');

let passCount = 0;
let failCount = 0;

function section(title) {
  console.log('\n===== ' + title + ' =====');
}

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

function check(cond, label) {
  if (!cond) throw new Error(label);
}

function checkEq(actual, expected, label) {
  if (actual !== expected) {
    throw new Error(label + '：期望 ' + JSON.stringify(expected) + '，实际 ' + JSON.stringify(actual));
  }
}

function hueOf(hex) {
  const s = String(hex || '').replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(s)) throw new Error('非法颜色：' + hex);
  const r = parseInt(s.slice(0, 2), 16) / 255;
  const g = parseInt(s.slice(2, 4), 16) / 255;
  const b = parseInt(s.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  if (d === 0) return 0;
  let h;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  return h;
}

function colorTokens(name) {
  const re = new RegExp('--' + name + ':\\s*(#[0-9a-fA-F]{6})\\s*;', 'g');
  const out = [];
  let m;
  while ((m = re.exec(INDEX))) out.push(m[1]);
  return out;
}

section('用例 1：颜色语义 —— 绿色表示支出，红色表示收入');

test('1.1 浅色与深色主题 --c-expense 都是绿色、--c-income 都是红色', function () {
  const expenses = colorTokens('c-expense');
  const incomes = colorTokens('c-income');
  check(expenses.length >= 3, '应至少有浅色 + 两处深色 --c-expense 定义，实际 ' + expenses.length);
  checkEq(incomes.length, expenses.length, '--c-income 定义数量应与 --c-expense 一致');
  for (let i = 0; i < expenses.length; i += 1) {
    const expHue = hueOf(expenses[i]);
    const incHue = hueOf(incomes[i]);
    check(expHue >= 90 && expHue <= 175, '第 ' + (i + 1) + ' 组 --c-expense 应为绿色系，实际 ' + expenses[i] + ' (' + expHue.toFixed(1) + '°)');
    check(incHue <= 25 || incHue >= 335, '第 ' + (i + 1) + ' 组 --c-income 应为红色系，实际 ' + incomes[i] + ' (' + incHue.toFixed(1) + '°)');
  }
});

test('1.2 日历净额热力与收支方向一致：结余为正（收入）用红色，为负（支出）用绿色', function () {
  check(CAL.indexOf("(net > 0 ? 'r' : 'g')") >= 0, '日历 tone 映射应为净额正红负绿');
  check(CAL.indexOf("(net > 0 ? 'g' : 'r')") < 0, '不应残留旧的净额正绿负红映射');
});

section('用例 2：首页摘要两列等宽满行');

test('2.1 首页使用等宽两列结构，两列金额间距字号一致且共享缩放档位', function () {
  check(HOME.indexOf("className: 's-home-head__dual'") >= 0, '首页应渲染 s-home-head__dual 容器');
  check(HOME.indexOf('s-home-head__col--expense') >= 0 && HOME.indexOf('s-home-head__col--income') >= 0, '应有支出/收入两列');
  check(HOME.indexOf("text: '本月支出'") >= 0 && HOME.indexOf("text: '本月收入'") >= 0, '两列应各有同字号标签');
  check(HOME.indexOf('fitSummaryPair(expenseValue, incomeValue)') >= 0, '初始应同时为收支两列套用同一缩放档');
  check(HOME.indexOf('fitSummaryPair(view.head && view.head.expense, view.head && view.head.income)') >= 0, '切月后应同时为两列套用同一缩放档');
  check(HOME.indexOf('s-home-head__hero') < 0, '旧单列 hero 结构应已移除');
  check(HOME.indexOf('s-home-head__foot-num') < 0, '旧脚注结构应已移除');
});

test('2.2 摘要 CSS 等宽两列、结余在第二排且更小', function () {
  check(INDEX.indexOf('.s-home-head__dual {') >= 0, '应有 .s-home-head__dual 样式');
  check(INDEX.indexOf('grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);') >= 0, '摘要应为 1:1 两列');
  check(INDEX.indexOf('.s-home-head__bal {') >= 0, '应有结余第二排样式');
  check(INDEX.indexOf('.s-home-head__col-label {') >= 0, '应有列标签样式');
  check(INDEX.indexOf('.s-home-head__hero {') < 0, '旧 hero 样式应已移除');
  check(INDEX.indexOf('.s-home-head__foot {') < 0, '旧 foot 样式应已移除');
});

section('用例 3：记一笔先选分类再弹输入');

test('3.1 新建进入时默认收起输入区，仅编辑/预填/换分类例外', function () {
  check(ADD.indexOf('var composerOpen = !pickCat && !!(editing || prefill);') >= 0, '初始应关闭输入区（编辑 / 预填 / 换分类除外）');
  check(ADD.indexOf('draftBar.hidden = !composerOpen;') >= 0, '初始应隐藏分类+金额栏');
  check(ADD.indexOf('extrasBlock.hidden = !composerOpen;') >= 0, '初始应隐藏补充信息');
  check(ADD.indexOf('propsRow.hidden = !composerOpen;') >= 0, '初始应隐藏日期/备注栏');
  check(ADD.indexOf('keypadSlot.hidden = !composerOpen;') >= 0, '初始应隐藏数字键盘');
  check(ADD.indexOf('if (composerOpen) { ensureKeypad(); }') >= 0, '只有输入区打开时才挂载键盘');
  check(ADD.indexOf("root.setAttribute('data-composer', composerOpen ? '1' : '0');") >= 0, '应把输入区状态写到 data-composer');
});

test('3.2 点击分类才打开输入区并弹出键盘，纯净选择态不高亮默认分类', function () {
  check(ADD.indexOf('function openComposer()') >= 0, '应有 openComposer');
  check(ADD.indexOf('if (pickCat || !composerOpen) return;') >= 0, '输入区关闭时 openKeypad 应直接返回');
  check(ADD.indexOf("if (!composerOpen) {\n        openComposer();\n      } else {\n        openKeypad();\n      }") >= 0, '点击分类应先打开输入区，再弹出键盘');
  check(ADD.indexOf("var active = (composerOpen || pickCat) && cells[i].getAttribute('data-category') === state.categoryId;") >= 0, '纯净选择态不应提前高亮默认分类');
  check(ADD.indexOf('if (next === \'transfer\' && !composerOpen && !editing && !pickCat)') >= 0, '选转账应在选择后直接弹出输入区');
  check(INDEX.indexOf('.s-add[data-composer="0"] .s-add-grid-wrap {') >= 0, '应有纯净选择态样式');
});

console.log('\n===== 汇总 =====');
console.log('通过 ' + passCount + ' / 失败 ' + failCount);
if (failCount > 0) process.exit(1);