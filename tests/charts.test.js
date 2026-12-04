'use strict';
/*
 * tests/charts.test.js
 * 图表引擎输入→输出口径行为级回归——闭合交付前验收报告 P3-2
 * （charts 此前只被 audit-card / calendar-report / sw-cache 以 chunk 名间接覆盖）。
 *
 * 运行：node tests/charts.test.js（scripts/test.js 自动收集）
 *
 * 做法：vm 加载 index.html 的 money 内联块（真实 formatCents），charts.js 整文件
 * 载入，DOM 用极简桩（createElementNS/createElement + 树操作）。donut/line/bars/
 * heatmap/sparkline/stackbar 全部真跑源码，断言读屏数据表、aria 口径、空/零/负值
 * 分支与颜色白名单，不复写实现、不锁源码字符串。固定账期显式传 month/today。
 * 只读业务代码，不修改任何业务文件。
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const INDEX_HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const CHARTS_SRC = fs.readFileSync(path.join(ROOT, 'js', 'modules', 'charts.js'), 'utf8');

/* ============================== 极简测试骨架 ============================== */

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

/* ============================== DOM 桩 ============================== */

function makeNode(tag) {
  const node = {
    tag: tag, children: [], parentNode: null, attrs: {},
    className: '', textContent: '', style: {},
    appendChild(n) { n.parentNode = this; this.children.push(n); return n; },
    removeChild(n) {
      const i = this.children.indexOf(n);
      if (i >= 0) { this.children.splice(i, 1); n.parentNode = null; }
      return n;
    },
    get firstChild() { return this.children[0] || null; },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  };
  return node;
}

function walk(node, visit) {
  visit(node);
  (node.children || []).forEach((c) => walk(c, visit));
}

function countTag(root, tag) {
  let n = 0;
  walk(root, (x) => { if (x.tag === tag) { n += 1; } });
  return n;
}

function rowsOf(table) {
  const out = [];
  walk(table, (n) => {
    if (n.tag === 'tbody') {
      n.children.forEach((tr) => {
        out.push(tr.children.map((td) => td.textContent));
      });
    }
  });
  return out;
}

function ariaOf(handle) { return handle.svg.attrs['aria-label']; }

/* ============================== 沙箱装配 ============================== */

function findInlineBlock(marker) {
  const re = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(INDEX_HTML))) {
    if (m[1].indexOf(marker) >= 0) { return m[1]; }
  }
  return null;
}

const sandbox = { console: console };
vm.createContext(sandbox);
sandbox.window = sandbox;
sandbox.document = {
  createElement: (tag) => makeNode(tag),
  createElementNS: (ns, tag) => makeNode(tag)
};
const moneyCode = findInlineBlock('js/core/money.js');
if (!moneyCode) { throw new Error('index.html 中找不到内联块：js/core/money.js'); }
vm.runInContext(moneyCode, sandbox, { filename: 'inline:js/core/money.js' });
vm.runInContext(CHARTS_SRC, sandbox, { filename: 'js/modules/charts.js' });

const charts = sandbox.XZB.ui.charts;
const money = sandbox.XZB.Core.money;
if (!charts || !money) { throw new Error('charts / money 不可用'); }
const fmt = (c) => String(money.formatCents(c));

function container() {
  const el = makeNode('div');
  el.clientWidth = 320;
  el.clientHeight = 180;
  return el;
}

const SIZE = { width: 320, height: 180 };

/* ============================== 用例 1：环图 ============================== */

section('用例 1：环图（分类构成 / 进度 / 空数据）');

test('1.1 分类构成：数据表金额与占比、aria 合计与最高项', function () {
  const h = charts.donut(container(), [
    { label: '餐饮', value: 30000 }, { label: '交通', value: 10000 }
  ], SIZE);
  const rows = rowsOf(h.table);
  checkEq(rows.length, 2, '两行');
  checkEq(rows[0][0], '餐饮', '分类名');
  checkEq(rows[0][1], fmt(30000), '金额口径');
  checkEq(rows[0][2], '75%', '占比');
  checkEq(rows[1][2], '25%', '占比');
  const aria = ariaOf(h);
  check(aria.indexOf('共 2 类，合计 ' + fmt(40000)) >= 0, 'aria 合计：' + aria);
  check(aria.indexOf('占比最高的是餐饮，75%') >= 0, 'aria 最高项：' + aria);
});

test('1.2 负数忽略、零值过滤，aria 标注忽略项数', function () {
  const h = charts.donut(container(), [
    { label: '餐饮', value: 10000 }, { label: '负', value: -500 }, { label: '零', value: 0 }
  ], SIZE);
  checkEq(rowsOf(h.table).length, 1, '只剩有效项');
  check(ariaOf(h).indexOf('已忽略 1 项负数金额') >= 0, '忽略负数标注');
});

test('1.3 进度环：已完成百分比；超出目标标注', function () {
  const h = charts.donut(container(), [{ label: '已用', value: 80000 }],
    Object.assign({ total: 200000 }, SIZE));
  check(ariaOf(h).indexOf('已完成 40%') >= 0, '进度 40%：' + ariaOf(h));
  const over = charts.donut(container(), [{ label: '已用', value: 250000 }],
    Object.assign({ total: 200000 }, SIZE));
  check(ariaOf(over).indexOf('已超出目标') >= 0, '超出标注');
});

test('1.4 空数据 → 暂无数据文案与单行状态表', function () {
  const h = charts.donut(container(), [], SIZE);
  check(ariaOf(h).indexOf('暂无数据') >= 0, '空数据 aria');
  const rows = rowsOf(h.table);
  checkEq(rows.length, 1, '单行');
  checkEq(rows[0][0], '暂无数据', '状态文案');
});

/* ============================== 用例 2：折线 ============================== */

section('用例 2：趋势折线（缺口 / 全零 / 空）');

test('2.1 单系列含 null 缺口：数据表「—」、aria 最高/最低/合计、点数=可见点', function () {
  const h = charts.line(container(),
    [{ key: 'expense', name: '支出', values: [10000, null, 30000] }],
    Object.assign({ labels: ['1日', '2日', '3日'] }, SIZE));
  const rows = rowsOf(h.table);
  checkEq(rows[1][1], '—', '缺口占位');
  checkEq(rows[0][1], fmt(10000), '首点金额');
  const aria = ariaOf(h);
  check(aria.indexOf('最高 ' + fmt(30000)) >= 0, '最高：' + aria);
  check(aria.indexOf('最低 ' + fmt(10000)) >= 0, '最低：' + aria);
  check(aria.indexOf('合计 ' + fmt(40000)) >= 0, '合计：' + aria);
  checkEq(countTag(h.svg, 'circle'), 2, '无标记时圆点数=可见数据点');
});

test('2.2 全零 → 金额均为 0；空系列 → 暂无数据', function () {
  const zero = charts.line(container(), [{ name: '支出', values: [0, 0] }], SIZE);
  check(ariaOf(zero).indexOf('金额均为 0') >= 0, '全零文案');
  const empty = charts.line(container(), [], SIZE);
  check(ariaOf(empty).indexOf('暂无数据') >= 0, '空文案');
});

/* ============================== 用例 3：柱状 ============================== */

section('用例 3：柱状排行');

test('3.1 排行数据表与 aria 最高项、忽略负数', function () {
  const h = charts.bars(container(), [
    { label: '餐饮', value: 30000 }, { label: '交通', value: 10000 },
    { label: '其他', value: 0 }, { label: '负', value: -500 }
  ], SIZE);
  const rows = rowsOf(h.table);
  checkEq(rows.length, 3, '零值保留、负数忽略');
  checkEq(rows[0][2], '75%', '占比');
  checkEq(rows[2][2], '0%', '零值占比');
  const aria = ariaOf(h);
  check(aria.indexOf('最高为餐饮 ' + fmt(30000)) >= 0, '最高项：' + aria);
  check(aria.indexOf('已忽略 1 项负数金额') >= 0, '忽略负数');
});

test('3.2 全零 → 金额均为 0', function () {
  const h = charts.bars(container(), [{ label: '餐饮', value: 0 }], SIZE);
  check(ariaOf(h).indexOf('金额均为 0') >= 0, '全零文案');
});

/* ============================== 用例 4：日历热力图 ============================== */

section('用例 4：日历热力图（固定账期 / 真实月历）');

test('4.1 2026-11：30 天、指定日金额、aria 合计/有支出天数/单日最高', function () {
  const h = charts.heatmap(container(), {
    month: '2026-11',
    days: [
      { date: '2026-11-05', expenseCents: 80000, count: 1 },
      { date: '2026-11-06', expenseCents: 0, count: 0 }
    ]
  }, Object.assign({ today: '2026-11-15' }, SIZE));
  const rows = rowsOf(h.table);
  checkEq(rows.length, 30, '11 月 30 天');
  checkEq(rows[4][0], '11月5日', '日期标签');
  checkEq(rows[4][1], fmt(80000), '当日金额');
  checkEq(rows[4][2], '1', '当日笔数');
  checkEq(rows[5][1], fmt(0), '零支出日');
  const aria = ariaOf(h);
  check(aria.indexOf('全月支出 ' + fmt(80000)) >= 0, '合计：' + aria);
  check(aria.indexOf('共 1 天有支出') >= 0, '有支出天数：' + aria);
  check(aria.indexOf('单日最高 ' + fmt(80000)) >= 0, '单日最高：' + aria);
});

test('4.2 真实月历：闰年 2 月 29 天、平年 2 月 28 天', function () {
  const leap = charts.heatmap(container(), { month: '2024-02', days: [] }, SIZE);
  checkEq(rowsOf(leap.table).length, 29, '闰年 2 月');
  const flat = charts.heatmap(container(), { month: '2026-02', days: [] }, SIZE);
  checkEq(rowsOf(flat.table).length, 28, '平年 2 月');
  check(ariaOf(flat).indexOf('本月还没有支出记录') >= 0, '空月文案');
});

/* ============================== 用例 5：迷你折线 / 堆叠条 ============================== */

section('用例 5：迷你折线与堆叠条');

test('5.1 sparkline 合计/最高/最低 aria；全零回落空文案', function () {
  const h = charts.sparkline(container(), [10000, 20000], SIZE);
  const aria = ariaOf(h);
  check(aria.indexOf('2 个数据点，合计 ' + fmt(30000)) >= 0, '合计：' + aria);
  check(aria.indexOf('最高 ' + fmt(20000)) >= 0, '最高');
  check(aria.indexOf('最低 ' + fmt(10000)) >= 0, '最低');
  const zero = charts.sparkline(container(), [0, 0], SIZE);
  check(ariaOf(zero).indexOf('金额均为 0') >= 0, '全零文案');
});

test('5.2 stackbar 负值取绝对值、占比表', function () {
  const h = charts.stackbar(container(), [
    { label: '微信', value: 30000 }, { label: '现金', value: -10000 }
  ], SIZE);
  const rows = rowsOf(h.table);
  checkEq(rows[1][1], fmt(10000), '负值取绝对值');
  checkEq(rows[0][2], '75%', '占比');
  check(ariaOf(h).indexOf('微信占 75%') >= 0, 'aria 首项占比');
});

/* ============================== 用例 6：颜色白名单 ============================== */

section('用例 6：颜色白名单（无写死色值）');

test('6.1 非法颜色回落分类色槽；输出不含任何十六进制色值', function () {
  const h = charts.donut(container(), [{ label: 'A', value: 100, color: 'red' }], SIZE);
  let hasPalette = false;
  let hexFound = '';
  walk(h.svg, (n) => {
    Object.keys(n.attrs).forEach((k) => {
      const v = n.attrs[k];
      if (v.indexOf('stroke:var(--cat-1)') >= 0) { hasPalette = true; }
      const m = /#[0-9a-fA-F]{3,8}/.exec(v);
      if (m) { hexFound = m[0]; }
    });
  });
  check(hasPalette, '非法颜色 red 应回落 var(--cat-1)');
  checkEq(hexFound, '', '不应出现写死十六进制色值');
});

/* ============================== 用例 7：2.44.14 趋势 additive 选项 ============================== */

section('用例 7：均值虚线 / 选中光晕 / 全点空心 / 仅选中柱标值（additive，默认行为不变）');

function textsOf(root) {
  const out = [];
  walk(root, (n) => { if (n.tag === 'text') { out.push(n.textContent); } });
  return out;
}
function hasAttr(root, key, val) {
  let found = false;
  walk(root, (n) => { if (n.attrs[key] === val) { found = true; } });
  return found;
}
function hasStyle(root, frag) {
  let found = false;
  walk(root, (n) => { if (String(n.attrs.style || '').indexOf(frag) >= 0) { found = true; } });
  return found;
}

test('7.1 line opts.avg：均值虚线＋右端标签；不传 avg 不画', function () {
  const h = charts.line(container(), [{ name: '支出', values: [10000, 30000, 20000] }],
    Object.assign({ labels: ['1日', '2日', '3日'], avg: { value: 20000, label: '日均 ¥200.00' } }, SIZE));
  check(hasStyle(h.svg, 'stroke-dasharray:4 3'), '均值虚线');
  check(textsOf(h.svg).indexOf('日均 ¥200.00') >= 0, '均值标签');
  const plain = charts.line(container(), [{ name: '支出', values: [10000, 30000] }],
    Object.assign({ labels: ['1日', '2日'] }, SIZE));
  check(!hasStyle(plain.svg, 'stroke-dasharray:4 3'), '默认不画虚线');
});

test('7.2 line opts.pick：选中点光晕 r=6；不传 pick 无光晕', function () {
  const h = charts.line(container(), [{ name: '支出', values: [10000, 30000, 20000] }],
    Object.assign({ labels: ['1日', '2日', '3日'], pick: 1 }, SIZE));
  check(hasAttr(h.svg, 'r', '6'), '光晕圆');
  const plain = charts.line(container(), [{ name: '支出', values: [10000, 30000, 20000] }],
    Object.assign({ labels: ['1日', '2日', '3日'] }, SIZE));
  check(!hasAttr(plain.svg, 'r', '6'), '默认无光晕');
});

test('7.3 line opts.dots=all：超过 12 点也全画空心点，圆点数=可见点数', function () {
  const values = [];
  const labels = [];
  for (let i = 1; i <= 15; i++) { values.push(i * 1000); labels.push(i + '日'); }
  const h = charts.line(container(), [{ name: '支出', values: values }],
    Object.assign({ labels: labels, dots: 'all' }, SIZE));
  checkEq(countTag(h.svg, 'circle'), 15, '全点空心');
  check(hasStyle(h.svg, 'fill:var(--c-bg-elev)'), '空心填充');
});

test('7.4 bars valueOnPick：只给选中柱顶标金额；默认 showValue 行为不变', function () {
  const data = [
    { label: '1月', value: 10000 }, { label: '2月', value: 0 },
    { label: '3月', value: 30000 }, { label: '4月', value: 20000 }
  ];
  const h = charts.bars(container(), data, Object.assign({
    horizontal: false, showValue: false, valueOnPick: true, pick: 3,
    formatValue: (c) => 'V' + c
  }, SIZE));
  const texts = textsOf(h.svg);
  checkEq(texts.filter((t) => t === 'V20000').length, 1, '仅选中柱顶标金额');
  check(texts.indexOf('V10000') < 0, '未选中柱不标值');
  const plain = charts.bars(container(), data, Object.assign({
    horizontal: false, showValue: true, formatValue: (c) => 'V' + c
  }, SIZE));
  checkEq(textsOf(plain.svg).filter((t) => t.indexOf('V') === 0).length, 5, '默认全标＋左上最大值不变');
});

test('7.5 bars opts.avg：均值虚线＋标签；选中柱描边', function () {
  const h = charts.bars(container(), [
    { label: '1月', value: 10000 }, { label: '2月', value: 30000 }
  ], Object.assign({
    horizontal: false, pick: 1, avg: { value: 20000, label: '月均 ¥200.00' }
  }, SIZE));
  check(hasStyle(h.svg, 'stroke-dasharray:4 3'), '均值虚线');
  check(textsOf(h.svg).indexOf('月均 ¥200.00') >= 0, '均值标签');
  check(hasStyle(h.svg, 'stroke:var(--c-text);'), '选中柱描边');
});

test('7.6 line showMarkers=false：带 onPick 也不画峰值/末点标记，圆点数=可见点数', function () {
  const h = charts.line(container(), [{ name: '支出', values: [10000, 30000, 20000] }],
    Object.assign({ labels: ['1日', '2日', '3日'], showMarkers: false, onPick: function () {} }, SIZE));
  checkEq(countTag(h.svg, 'circle'), 3, '无额外标记圆');
  const auto = charts.line(container(), [{ name: '支出', values: [10000, 30000, 20000] }],
    Object.assign({ labels: ['1日', '2日', '3日'], onPick: function () {} }, SIZE));
  check(countTag(auto.svg, 'circle') > 3, '默认 onPick 仍带标记（行为不变）');
});

/* ============================== 汇总 ============================== */

console.log('\n===== 汇总 =====');
console.log('通过 ' + passCount + ' / 失败 ' + failCount);
if (failCount > 0) { process.exit(1); }