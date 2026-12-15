'use strict';
/*
 * tests/ledger-day-sum.test.js
 * R3：首页内嵌明细区的日期分组头小计——单笔日不再重复那一个数字。
 *
 * 口径契约：
 *   - dayTotalsOf：每日本组除 expense/income/transfer 外一并记 count（该日交易条数，按 filtered 全量）。
 *   - daySumVisible：count >= 2 才渲染小计节点；count 缺失（未知）保持既有显示行为，不静默隐藏。
 *   - buildDayGroup：条件渲染（不建节点），不是 display:none——DOM 里不留空节点，读屏读不到空壳。
 *   - ≥2 笔时小计文案逐字不变：支出 / 收入 / 转账 / 「无金额」兜底，转账口径不动。
 *   - 隐藏小计后：分组头仍 sticky、固定 28px、justify-content:space-between，日期贴左、内联 top 不变。
 *
 * 加载方式：按花括号配对把 ledger.js 的 dayTotalsOf / daySumVisible / buildDayGroup 三个顶层函数
 * 提升进 vm 沙箱，配极简 DOM 桩（el）与 dayLabel / fmt 桩，真跑源码实现，不锁源码字符串做行为判定；
 * CSS 结构性不变量（sticky / 高度 / 对齐）用 index.html 源码锁兜底。
 * 只读业务代码，不修改任何业务文件。
 *
 * 运行：node tests/ledger-day-sum.test.js（scripts/test.js 自动收集）
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const LEDGER_JS = fs.readFileSync(path.join(ROOT, 'js', 'screens', 'ledger.js'), 'utf8');
const INDEX_HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

/* ============================== 极简测试骨架 ============================== */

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
  if (!cond) { throw new Error(label); }
}

function checkEq(actual, expected, label) {
  if (actual !== expected) {
    throw new Error(label + '：期望 ' + JSON.stringify(expected) + '，实际 ' + JSON.stringify(actual));
  }
}

/* ============================== 提升顶层函数 ============================== */

/* 按花括号配对提升函数声明源码（ledger.js 的这三个都是顶层 function 声明） */
function liftFunction(src, name) {
  const start = src.indexOf('function ' + name + '(');
  if (start < 0) { throw new Error('找不到函数 ' + name); }
  const brace = src.indexOf('{', start);
  let depth = 0;
  for (let i = brace; i < src.length; i += 1) {
    if (src[i] === '{') { depth += 1; }
    else if (src[i] === '}') {
      depth -= 1;
      if (depth === 0) { return src.slice(start, i + 1); }
    }
  }
  throw new Error('函数 ' + name + ' 花括号不配对');
}

/* ============================== DOM 桩 ============================== */

function makeNode(tag) {
  return {
    tag: tag,
    children: [],
    parentNode: null,
    className: '',
    textContent: '',
    style: {},
    attrs: {},
    appendChild(n) { n.parentNode = this; this.children.push(n); return n; }
  };
}

/* el 桩：与真实 el 同形——className / text / dataset 落到属性上 */
function domEl(tag, attrs) {
  const node = makeNode(tag);
  const a = attrs || {};
  Object.keys(a).forEach((k) => {
    if (k === 'className') { node.className = String(a[k]); }
    else if (k === 'text') { node.textContent = String(a[k]); }
    else if (k === 'dataset' && a.dataset && typeof a.dataset === 'object') {
      Object.keys(a.dataset).forEach((name) => { node.attrs['data-' + name] = String(a.dataset[name]); });
    } else {
      node.attrs[k] = String(a[k]);
    }
  });
  return node;
}

function walk(node, visit) {
  visit(node);
  (node.children || []).forEach((c) => walk(c, visit));
}

function byClass(root, cls) {
  const out = [];
  walk(root, (n) => {
    if (String(n.className || '').split(/\s+/).indexOf(cls) >= 0) { out.push(n); }
  });
  return out;
}

function textOf(root) {
  let out = '';
  walk(root, (n) => { out += String(n.textContent || ''); });
  return out;
}

/* ============================== 沙箱装配 ============================== */

/* fmt 桩：与真实 centsText(cents, true) 同形（¥整数.两位），不引入 money.js 依赖 */
function fmtStub(cents) {
  const n = Math.round(Number(cents) || 0);
  const neg = n < 0 ? '-' : '';
  const abs = Math.abs(n);
  const yuan = Math.floor(abs / 100);
  const frac = abs % 100;
  return neg + '¥' + String(yuan) + '.' + (frac < 10 ? '0' : '') + String(frac);
}

const sandbox = {
  console: console,
  el: domEl,
  dayLabel: function (d) { return String(d || ''); },
  fmt: fmtStub
};
vm.createContext(sandbox);
for (const name of ['dayTotalsOf', 'daySumVisible', 'buildDayGroup']) {
  vm.runInContext(liftFunction(LEDGER_JS, name), sandbox, { filename: 'ledger.js:' + name });
}

const dayTotalsOf = sandbox.dayTotalsOf;
const daySumVisible = sandbox.daySumVisible;
const buildDayGroup = sandbox.buildDayGroup;

function groupOf(date, totals, stickTop) {
  return buildDayGroup({ stickTop: stickTop || 0 }, date, totals);
}

function sumNode(group) {
  const found = byClass(group, 's-ledger-day__sum');
  return found.length ? found[0] : null;
}

function headNode(group) {
  const found = byClass(group, 's-ledger-day__head');
  return found.length ? found[0] : null;
}

/* ============================== 用例 1：count 统计 ============================== */

section('用例 1：dayTotalsOf 记下该日交易条数');

test('1.1 单笔日 count = 1，金额口径不变', function () {
  const map = dayTotalsOf([{ date: '2026-12-01', type: 'expense', amountCents: -1200 }]);
  checkEq(map['2026-12-01'].expense, 1200, 'expense 口径');
  checkEq(map['2026-12-01'].income, 0, 'income 口径');
  checkEq(map['2026-12-01'].transfer, 0, 'transfer 口径');
  checkEq(map['2026-12-01'].count, 1, 'count');
});

test('1.2 多笔日 count = 笔数；跨日互不串', function () {
  const map = dayTotalsOf([
    { date: '2026-12-01', type: 'expense', amountCents: -1200 },
    { date: '2026-12-01', type: 'income', amountCents: 5000 },
    { date: '2026-12-01', type: 'transfer', amountCents: 300 },
    { date: '2026-12-02', type: 'expense', amountCents: -100 }
  ]);
  checkEq(map['2026-12-01'].count, 3, '12-01 count');
  checkEq(map['2026-12-01'].expense, 1200, '12-01 expense');
  checkEq(map['2026-12-01'].income, 5000, '12-01 income');
  checkEq(map['2026-12-01'].transfer, 300, '12-01 transfer');
  checkEq(map['2026-12-02'].count, 1, '12-02 count');
  checkEq(map['2026-12-02'].expense, 100, '12-02 expense');
});

test('1.3 空列表 → 空表（不预置任何日期键）', function () {
  const map = dayTotalsOf([]);
  checkEq(Object.keys(map).length, 0, '空表');
});

test('1.4 金额缺失按 0 计，但笔数照记（count 只数条数，不看金额）', function () {
  const map = dayTotalsOf([
    { date: '2026-12-03', type: 'expense', amountCents: null },
    { date: '2026-12-03', type: 'expense', amountCents: undefined }
  ]);
  checkEq(map['2026-12-03'].count, 2, 'count');
  checkEq(map['2026-12-03'].expense, 0, 'expense');
});

/* ============================== 用例 2：显示判定 ============================== */

section('用例 2：daySumVisible 判定');

test('2.1 count = 1 → 隐藏；count = 2 / 3 → 显示', function () {
  checkEq(daySumVisible({ count: 1 }), false, 'count=1');
  checkEq(daySumVisible({ count: 2 }), true, 'count=2');
  checkEq(daySumVisible({ count: 3 }), true, 'count=3');
});

test('2.2 count 缺失 / 非有限数 → 保持既有显示（不静默隐藏）', function () {
  checkEq(daySumVisible({ expense: 1200 }), true, '旧式 totals 无 count');
  checkEq(daySumVisible({ count: NaN }), true, 'NaN');
  checkEq(daySumVisible({ count: Infinity }), true, 'Infinity');
  checkEq(daySumVisible({ count: '2' }), true, '字符串 count 视为未知');
  checkEq(daySumVisible(null), true, 'null');
  checkEq(daySumVisible(undefined), true, 'undefined');
});

/* ============================== 用例 3：分组头渲染 ============================== */

section('用例 3：buildDayGroup 条件渲染');

test('3.1 单笔日分组：分组头右侧无小计节点（不创建节点，非 display:none）', function () {
  const group = groupOf('2026-12-01', { expense: 1200, income: 0, transfer: 0, count: 1 });
  const head = headNode(group);
  check(head, '分组头缺失');
  checkEq(sumNode(group), null, '单笔日不应有小计节点');
  checkEq(head.children.length, 1, '分组头只剩日期一个子节点');
  checkEq(head.children[0].className, 's-ledger-day__date', '唯一子节点是日期');
  checkEq(head.children[0].textContent, '2026-12-01', '日期文案');
  checkEq(textOf(head).indexOf('¥'), -1, '分组头里不应再出现金额');
});

test('3.2 ≥2 笔日分组：小计正常显示，文案逐字同前', function () {
  const group = groupOf('2026-12-01', { expense: 1200, income: 5000, transfer: 0, count: 2 });
  const sum = sumNode(group);
  check(sum, '≥2 笔应有小计节点');
  checkEq(sum.textContent, '支出 ¥12.00 · 收入 ¥50.00', '小计文案');
  checkEq(sum.className, 's-ledger-day__sum u-tabular', '小计类名');
  checkEq(headNode(group).children.length, 2, '日期 + 小计两个子节点');
});

test('3.3 转账口径不变：≥2 笔转账日仍写「转账 ¥X」', function () {
  const group = groupOf('2026-12-04', { expense: 0, income: 0, transfer: 30000, count: 2 });
  checkEq(sumNode(group).textContent, '转账 ¥300.00', '转账小计');
});

test('3.4 单笔转账日同样隐藏（单笔一律不重复那一个数字）', function () {
  const group = groupOf('2026-12-04', { expense: 0, income: 0, transfer: 30000, count: 1 });
  checkEq(sumNode(group), null, '单笔转账日不应有小计节点');
});

test('3.5 「无金额」兜底只在 ≥2 笔时出现', function () {
  const two = groupOf('2026-12-05', { expense: 0, income: 0, transfer: 0, count: 2 });
  checkEq(sumNode(two).textContent, '无金额', '≥2 笔零金额兜底');
  const one = groupOf('2026-12-05', { expense: 0, income: 0, transfer: 0, count: 1 });
  checkEq(sumNode(one), null, '单笔零金额也不渲染空节点');
});

test('3.6 totals 缺失（count 未知）时保持既有显示，不静默隐藏', function () {
  const group = groupOf('2026-12-06', undefined);
  checkEq(sumNode(group).textContent, '无金额', '未知 count 走旧行为');
});

test('3.7 隐藏小计不影响吸顶定位与分组结构', function () {
  const one = groupOf('2026-12-01', { expense: 1200, income: 0, transfer: 0, count: 1 }, 96);
  const two = groupOf('2026-12-02', { expense: 1200, income: 0, transfer: 0, count: 2 }, 96);
  checkEq(one.attrs['data-day'], '2026-12-01', 'data-day');
  checkEq(headNode(one).style.top, '96px', '单笔日分组头 top 仍按 stickTop 写入');
  checkEq(headNode(two).style.top, '96px', '多笔日分组头 top 同口径');
  checkEq(one.children.length, 2, '单笔日分组仍是 head + rows 两块');
  checkEq(one.children[1].className, 's-ledger-day__rows', 'rows 容器');
  checkEq(one.__rows.className, 's-ledger-day__rows', '__rows 引用（appendPage 复用日组依赖）');
  checkEq(two.__rows.className, 's-ledger-day__rows', '多笔日 __rows');
});

/* ============================== 用例 4：90 笔示例数据全页扫描 ============================== */

section('用例 4：90 笔示例数据下「分组头小计 ≡ 该组唯一行金额」重复处 = 0');

function sparseSample90() {
  const list = [];
  const types = ['expense', 'income', 'transfer'];
  /* 25 个日期：前 3 天各 1 笔（单笔日），其余 22 天共 87 笔（多笔日） */
  for (let i = 0; i < 90; i += 1) {
    let day;
    if (i < 3) {
      day = 1 + i;                       /* 单笔日：12-01 / 12-02 / 12-03 */
    } else {
      day = 4 + ((i - 3) % 22);          /* 多笔日：12-04 … 12-25 */
    }
    list.push({
      id: 'tx' + i,
      date: '2026-12-' + String(day).padStart(2, '0'),
      type: types[i % 3],
      amountCents: i % 11 === 0 ? 0 : (i % 2 === 0 ? -1 : 1) * (100 * (i + 1))
    });
  }
  return list;
}

test('4.1 90 笔样本：每个单笔日分组头都没有小计节点', function () {
  const list = sparseSample90();
  checkEq(list.length, 90, '样本 90 笔');
  const map = dayTotalsOf(list);
  const dates = Object.keys(map).sort();
  let singleDays = 0;
  let multiDays = 0;
  dates.forEach((date) => {
    const group = groupOf(date, map[date], 44);
    if (map[date].count === 1) {
      singleDays += 1;
      checkEq(sumNode(group), null, date + ' 单笔日不应有小计');
      checkEq(headNode(group).children.length, 1, date + ' 分组头只剩日期');
    } else {
      multiDays += 1;
      check(sumNode(group), date + ' 多笔日应有小计');
    }
  });
  checkEq(singleDays, 3, '样本含 3 个单笔日');
  checkEq(multiDays, 22, '样本含 22 个多笔日');
});

test('4.2 90 笔样本：全页「分组头小计 ≡ 该组唯一行金额」重复处 = 0', function () {
  const list = sparseSample90();
  const map = dayTotalsOf(list);
  const rowAmountByDate = {};
  list.forEach((tx) => {
    rowAmountByDate[tx.date] = fmtStub(Math.abs(Number(tx.amountCents) || 0));
  });
  let duplicated = 0;
  Object.keys(map).forEach((date) => {
    const group = groupOf(date, map[date], 44);
    const sum = sumNode(group);
    if (!sum) { return; }
    if (map[date].count === 1 && sum.textContent.indexOf(rowAmountByDate[date]) >= 0) {
      duplicated += 1;
    }
  });
  checkEq(duplicated, 0, '重复处应为 0');
});

test('4.3 90 笔样本：多笔日小计金额与该日各类合计一致（口径未被改动）', function () {
  const list = sparseSample90();
  const map = dayTotalsOf(list);
  Object.keys(map).forEach((date) => {
    const t = map[date];
    if (t.count < 2) { return; }
    const parts = [];
    if (t.expense > 0) { parts.push('支出 ' + fmtStub(t.expense)); }
    if (t.income > 0) { parts.push('收入 ' + fmtStub(t.income)); }
    if (t.transfer > 0) { parts.push('转账 ' + fmtStub(t.transfer)); }
    const expected = parts.length ? parts.join(' \u00b7 ') : '无金额';
    checkEq(sumNode(groupOf(date, t, 44)).textContent, expected, date + ' 小计文案');
  });
});

/* ============================== 用例 5：CSS / 接线不变量 ============================== */

section('用例 5：分组头结构不变量与接线');

test('5.1 .s-ledger-day__head 仍是 sticky + 固定 24px + space-between（v3.0 收紧 4px）', function () {
  const block = /\.s-ledger-day__head\s*\{([\s\S]*?)\}/.exec(INDEX_HTML);
  check(block, 'index.html 找不到 .s-ledger-day__head 规则');
  const css = block[1];
  check(/position:\s*sticky/.test(css), 'position: sticky');
  check(/z-index:\s*2/.test(css), 'z-index: 2');
  check(/height:\s*24px/.test(css), 'height: 24px');
  check(/justify-content:\s*space-between/.test(css), 'justify-content: space-between');
  check(/display:\s*flex/.test(css), 'display: flex');
});

test('5.2 .s-ledger-day__sum 样式未引入 display:none 之类的隐藏写法', function () {
  const block = /\.s-ledger-day__sum\s*\{([\s\S]*?)\}/.exec(INDEX_HTML);
  check(block, 'index.html 找不到 .s-ledger-day__sum 规则');
  check(!/display:\s*none/.test(block[1]), '小计样式里不应有 display:none');
});

test('5.3 appendPage 仍按 st.dayTotals[date] 建组，且跨页复用已有日组（不重建头）', function () {
  check(LEDGER_JS.indexOf('buildDayGroup(st, date, st.dayTotals[date])') >= 0,
    'appendPage 未把日小计传给 buildDayGroup');
  check(LEDGER_JS.indexOf('lastGroup.__rows || lastGroup.lastElementChild') >= 0,
    '跨页复用日组的逻辑被改动');
  check(LEDGER_JS.indexOf('st.dayTotals = dayTotalsOf(st.filtered);') >= 0,
    'paint 未用 filtered 全量重算日小计');
});

test('5.4 小计隐藏走条件渲染：buildDayGroup 里没有对 sum 节点做 display/visibility 切换', function () {
  const src = liftFunction(LEDGER_JS, 'buildDayGroup');
  check(src.indexOf('daySumVisible(totals)') >= 0, 'buildDayGroup 未调用 daySumVisible');
  check(src.indexOf('display') < 0, 'buildDayGroup 不应出现 display');
  check(src.indexOf('visibility') < 0, 'buildDayGroup 不应出现 visibility');
  check(src.indexOf('hidden') < 0, 'buildDayGroup 不应出现 hidden 属性');
});

/* ============================== 汇总 ============================== */

console.log('\n===== 汇总 =====');
console.log('通过 ' + passCount + ' / 失败 ' + failCount);
if (failCount > 0) { process.exit(1); }
