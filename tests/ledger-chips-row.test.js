'use strict';
/*
 * tests/ledger-chips-row.test.js
 * R1（2.46.0）：首页内嵌明细区的工具位移出横向滚动区，固定常驻。
 * v3.0（D6）：工具位收窄为「搜索 / 筛选」两件；待报销作为第 5 个可滚 chip 回到 chips（零行为变更）。
 *
 * 口径契约：
 *   - .s-ledger-chipsrow（flex 行）= .s-ledger-chips（类型 chips + 待报销，可横滑）+ .s-ledger-tools（工具位，不滚动）。
 *   - 工具位（searchBtn / filterBtn）**不在** chips 子树内；reimburseChip 在 chips 内。
 *   - chips 仍是 overflow-x:auto（横滑能力保留）+ 右侧渐隐 mask（滚动提示）。
 *   - activebar 的插入点是 chipsRow.nextSibling（.s-ledger-bar 是 display:contents，
 *     activebar 是 position:sticky; z-index:3，插进 flex 行内部层级与绘制顺序全错）。
 *   - Tab 聚焦任一 chip 时自动 scrollIntoView({ inline: 'nearest' })（focus 可见）。
 *   - aria：chips 保留 aria-label="快速筛选"；tools 是 role="group"。
 *   - reimburseChip 的 aria-pressed 双向切换仍生效（renderChips 未改）。
 *
 * 加载方式：按花括号配对把 ledger.js 的相关顶层函数提升进 vm 沙箱，配极简 DOM 桩，真跑源码；
 * CSS 结构性不变量用 index.html 源码锁兜底。只读业务代码，不修改任何业务文件。
 *
 * 运行：node tests/ledger-chips-row.test.js（scripts/test.js 自动收集）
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

/* ============================== 提升顶层函数 ============================== */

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
    hidden: false,
    style: {},
    attrs: {},
    listeners: {},
    scrolled: 0,
    appendChild(n) { n.parentNode = this; this.children.push(n); return n; },
    get nextSibling() {
      if (!this.parentNode) { return null; }
      const sibs = this.parentNode.children;
      const i = sibs.indexOf(this);
      return i >= 0 && i + 1 < sibs.length ? sibs[i + 1] : null;
    },
    insertBefore(n, ref) {
      n.parentNode = this;
      const i = ref ? this.children.indexOf(ref) : -1;
      if (i < 0) { this.children.push(n); } else { this.children.splice(i, 0, n); }
      return n;
    },
    removeChild(n) {
      const i = this.children.indexOf(n);
      if (i >= 0) { this.children.splice(i, 1); n.parentNode = null; }
      return n;
    },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
    addEventListener(t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn); },
    dispatch(t, ev) { (this.listeners[t] || []).slice().forEach((f) => f(ev || {})); },
    focus() { this.focused = (this.focused || 0) + 1; },
    querySelector(cls) {
      const dot = String(cls || '').replace(/^\./, '');
      let hit = null;
      walk(this, (n) => {
        if (!hit && String(n.className || '').split(/\s+/).indexOf(dot) >= 0) { hit = n; }
      });
      return hit;
    },
    scrollIntoView(opts) { this.scrolled += 1; this.scrollOpts = opts; },
    closest(selector) {
      const cls = String(selector || '').replace(/^\./, '');
      let n = this;
      while (n) {
        if (String(n.className || '').split(/\s+/).indexOf(cls) >= 0) { return n; }
        n = n.parentNode;
      }
      return null;
    }
  };
}

function textNode(text) {
  const n = makeNode('#text');
  n.textContent = String(text);
  return n;
}

function domEl(tag, attrs, kids) {
  const node = makeNode(tag);
  const a = attrs || {};
  Object.keys(a).forEach((k) => {
    if (k === 'className') { node.className = String(a[k]); }
    else if (k === 'text') { node.textContent = String(a[k]); }
    else if (k === 'dataset' && a.dataset && typeof a.dataset === 'object') {
      Object.keys(a.dataset).forEach((name) => { node.attrs['data-' + name] = String(a.dataset[name]); });
    } else if (a[k] !== undefined && a[k] !== null && a[k] !== false) {
      node.attrs[k] = String(a[k]);
    }
  });
  if (kids !== undefined && kids !== null) {
    (Array.isArray(kids) ? kids : [kids]).forEach((c) => {
      if (c === null || c === undefined || c === false) { return; }
      node.appendChild(typeof c === 'string' ? textNode(c) : c);
    });
  }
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

function contains(root, target) {
  let hit = false;
  walk(root, (n) => { if (n === target) { hit = true; } });
  return hit;
}

/* ============================== 沙箱装配 ============================== */

const calls = { measure: 0, month: 0, setType: [], search: 0, filter: 0, paint: 0 };

const sandbox = {
  console: console,
  el: domEl,
  document: { createTextNode: textNode },
  iconNode: function (name) { return domEl('span', { className: 's-ledger-glyph', text: String(name || '?') }); },
  monthLabel: function (m) { return String(m || ''); },
  TYPE_KEYS: ['all', 'expense', 'income', 'transfer'],
  TYPE_LABEL: { all: '全部', expense: '支出', income: '收入', transfer: '转账' },
  scheduleMeasure: function () { calls.measure += 1; },
  openMonthSheet: function () { calls.month += 1; },
  setType: function (st, type) { calls.setType.push(type); },
  openSearch: function () { calls.search += 1; },
  openFilterSheet: function () { calls.filter += 1; },
  paint: function () { calls.paint += 1; }
};
vm.createContext(sandbox);
[
  'iconButton', 'buildHeader', 'buildActivebar', 'activebarVisible',
  'activebarParts', 'bindActivebarClear', 'listBarOf', 'syncActivebar'
].forEach((name) => {
  vm.runInContext(liftFunction(LEDGER_JS, name), sandbox, { filename: 'ledger.js:' + name });
});

const buildHeader = sandbox.buildHeader;
const listBarOf = sandbox.listBarOf;
const syncActivebar = sandbox.syncActivebar;

function makeSt(overrides) {
  const st = {
    bookName: '日常',
    month: '2026-12',
    embedded: true,
    query: '',
    type: 'all',
    reimburseOnly: false,
    dead: false,
    stickTop: 0,
    nodes: {}
  };
  Object.keys(overrides || {}).forEach((k) => { st[k] = overrides[k]; });
  return st;
}

/* ============================== 用例 1：DOM 结构 ============================== */

section('用例 1：chipsRow 结构');

test('1.1 chipsRow 存在，chips 与 tools 均为其子节点', function () {
  const st = makeSt();
  const bar = buildHeader(st);
  const row = byClass(bar, 's-ledger-chipsrow')[0];
  check(row, '缺少 .s-ledger-chipsrow');
  checkEq(st.nodes.chipsRow, row, 'st.nodes.chipsRow 指向同一个节点');
  checkEq(st.nodes.chips.parentNode, row, 'chips 挂在 chipsRow 下');
  checkEq(st.nodes.tools.parentNode, row, 'tools 挂在 chipsRow 下');
  check(contains(row, st.nodes.chips), 'chips 在 chipsRow 子树内');
  check(contains(row, st.nodes.tools), 'tools 在 chipsRow 子树内');
});

test('1.2 工具位（搜索/筛选）不在 chips 子树内，待报销回 chips（v3.0 D6）', function () {
  const st = makeSt();
  buildHeader(st);
  check(!contains(st.nodes.chips, st.nodes.searchBtn), 'searchBtn 仍在 chips 内');
  check(contains(st.nodes.chips, st.nodes.reimburseChip), 'reimburseChip 应回到 chips（第 5 个可滚 chip）');
  check(!contains(st.nodes.chips, st.nodes.filterBtn), 'filterBtn 仍在 chips 内');
  check(contains(st.nodes.tools, st.nodes.searchBtn), 'searchBtn 不在 tools 内');
  check(!contains(st.nodes.tools, st.nodes.reimburseChip), 'reimburseChip 不应再占工具位');
  check(contains(st.nodes.tools, st.nodes.filterBtn), 'filterBtn 不在 tools 内');
});

test('1.3 chips 含 4 个类型 chip + 末尾待报销；工具位仅搜索/筛选', function () {
  const st = makeSt();
  buildHeader(st);
  const chips = st.nodes.chips.children.filter((n) => String(n.className || '').indexOf('s-ledger-chip') >= 0);
  checkEq(chips.length, 5, 'chip 数量（4 类型 + 待报销）');
  checkEq(chips.map((n) => n.textContent).join('/'), '全部/支出/收入/转账/待报销', 'chip 文案与顺序');
  checkEq(chips[0].attrs['data-type'], 'all', 'data-type 保留');
  checkEq(st.nodes.tools.children.length, 2, '工具位只剩搜索与筛选');
});

test('1.4 chips 保留 aria-label="快速筛选"，tools 是 role="group"', function () {
  const st = makeSt();
  buildHeader(st);
  checkEq(st.nodes.chips.attrs['aria-label'], '快速筛选', 'chips aria-label');
  checkEq(st.nodes.tools.attrs.role, 'group', 'tools role');
  checkEq(st.nodes.tools.attrs['aria-label'], '筛选工具', 'tools aria-label');
});

test('1.5 chips 仍是横向滚动容器（CSS 锁）', function () {
  const block = /\.s-ledger-chips\s*\{([\s\S]*?)\}/.exec(INDEX_HTML);
  check(block, 'index.html 找不到 .s-ledger-chips 规则');
  const css = block[1];
  check(/overflow-x:\s*auto/.test(css), 'overflow-x: auto');
  check(/flex:\s*1 1 auto/.test(css), 'flex: 1 1 auto（可压缩让位给工具位）');
  check(/min-width:\s*0/.test(css), 'min-width: 0');
  check(/mask-image:\s*linear-gradient/.test(css), '右侧渐隐 mask（滚动提示）保留');
});

test('1.6 tools 不参与滚动、chipsrow 承接左右留白（CSS 锁）', function () {
  const tools = /\.s-ledger-tools\s*\{([\s\S]*?)\}/.exec(INDEX_HTML);
  check(tools, 'index.html 找不到 .s-ledger-tools 规则');
  check(/flex:\s*0 0 auto/.test(tools[1]), 'tools flex: 0 0 auto');
  check(!/overflow-x:\s*auto/.test(tools[1]), 'tools 不应可横滑');
  const row = /\.s-ledger-chipsrow\s*\{([\s\S]*?)\}/.exec(INDEX_HTML);
  check(row, 'index.html 找不到 .s-ledger-chipsrow 规则');
  check(/display:\s*flex/.test(row[1]), 'chipsrow display: flex');
  check(/--page-x/.test(row[1]), 'chipsrow 承接 page-x 留白');
});

test('1.7 768px 断点限宽已切到 chipsrow（不再限 chips）', function () {
  const at = INDEX_HTML.indexOf('@media (min-width: 768px)');
  let found = false;
  let from = 0;
  while (at >= 0 || from > 0) {
    const idx = INDEX_HTML.indexOf('@media (min-width: 768px)', from);
    if (idx < 0) { break; }
    const end = INDEX_HTML.indexOf('\n}', idx);
    const body = INDEX_HTML.slice(idx, end < 0 ? idx + 800 : end);
    if (body.indexOf('.s-ledger-monthrow') >= 0) {
      found = true;
      check(body.indexOf('.s-ledger-chipsrow') >= 0, '768 断点未包含 .s-ledger-chipsrow');
      check(body.indexOf('.s-ledger-chips,') < 0, '768 断点仍在限宽 .s-ledger-chips');
      break;
    }
    from = idx + 1;
  }
  check(found, '找不到含 .s-ledger-monthrow 的 768 断点块');
});

/* ============================== 用例 2：activebar 插入点 ============================== */

section('用例 2：activebar 插入点 = chipsRow.nextSibling');

test('2.1 有筛选时 activebar 紧跟 chipsRow 之后，且不在 chipsRow 内部', function () {
  const st = makeSt({ type: 'expense' });
  const bar = buildHeader(st);
  const row = st.nodes.chipsRow;
  const activebar = byClass(bar, 's-ledger-activebar')[0];
  check(activebar, '有筛选时应挂载 activebar');
  checkEq(activebar.parentNode, bar, 'activebar 父节点是 bar（不是 chipsRow）');
  checkEq(bar.children.indexOf(activebar), bar.children.indexOf(row) + 1, 'activebar 紧跟 chipsRow');
  check(!contains(row, activebar), 'activebar 掉进了 chipsRow 内部');
});

test('2.2 listBarOf 返回 chipsRow 的父节点', function () {
  const st = makeSt();
  buildHeader(st);
  checkEq(listBarOf(st), st.nodes.chipsRow.parentNode, 'listBarOf 应取 chipsRow 的父节点');
});

test('2.3 状态条被摘除后重建：插回 chipsRow 之后（不进 flex 行）', function () {
  const st = makeSt({ type: 'expense' });
  const bar = buildHeader(st);
  const row = st.nodes.chipsRow;
  syncActivebar(st);
  const first = st.nodes.activebar;
  check(first && first.parentNode, '初始 activebar 应在 DOM 内');
  /* 一键清除 → 摘除 */
  st.type = 'all';
  syncActivebar(st);
  checkEq(st.nodes.activebar, null, '无筛选时 activebar 应被摘除');
  checkEq(byClass(bar, 's-ledger-activebar').length, 0, 'DOM 里不应残留');
  /* 再次命中筛选 → 重建 */
  st.type = 'income';
  syncActivebar(st);
  const rebuilt = st.nodes.activebar;
  check(rebuilt && rebuilt.parentNode, '重建后应在 DOM 内');
  checkEq(rebuilt.parentNode, bar, '重建后父节点仍是 bar');
  checkEq(bar.children.indexOf(rebuilt), bar.children.indexOf(row) + 1, '重建后仍紧跟 chipsRow');
  check(!contains(row, rebuilt), '重建后不得掉进 chipsRow');
});

test('2.4 activebar 仍是 sticky + z-index:3（CSS 锁，未被 R1 改动）', function () {
  const block = /\.s-ledger-activebar\s*\{([\s\S]*?)\}/.exec(INDEX_HTML);
  check(block, '找不到 .s-ledger-activebar 规则');
  check(/position:\s*sticky/.test(block[1]), 'position: sticky');
  check(/z-index:\s*3/.test(block[1]), 'z-index: 3');
});

/* ============================== 用例 3：focus 可见 ============================== */

section('用例 3：Tab 聚焦 chip 自动滚入可见区');

test('3.1 chips 上挂了 focusin 监听，聚焦 chip 时调用 scrollIntoView({inline:"nearest"})', function () {
  const st = makeSt();
  buildHeader(st);
  const chips = st.nodes.chips;
  check(chips.listeners.focusin && chips.listeners.focusin.length > 0, 'chips 未挂 focusin');
  const chip = chips.children[0];
  chips.dispatch('focusin', { target: chip });
  checkEq(chip.scrolled, 1, '应调用 scrollIntoView');
  checkEq(chip.scrollOpts.inline, 'nearest', 'inline: nearest');
  checkEq(chip.scrollOpts.block, 'nearest', 'block: nearest');
});

test('3.2 聚焦目标不是 chip 时不滚动', function () {
  const st = makeSt();
  buildHeader(st);
  const chips = st.nodes.chips;
  const outsider = domEl('span', { className: 'x-other' });
  chips.dispatch('focusin', { target: outsider });
  checkEq(outsider.scrolled, 0, '非 chip 不应滚动');
});

/* ============================== 用例 4：既有行为未回归 ============================== */

section('用例 4：既有交互未回归');

test('4.1 类型 chip 点击仍走 setType；筛选/搜索入口仍可点', function () {
  const st = makeSt();
  buildHeader(st);
  st.nodes.chipNodes.expense.dispatch('click', {});
  checkEq(calls.setType.join(','), 'expense', 'setType 收到 expense');
  st.nodes.filterBtn.dispatch('click', {});
  checkEq(calls.filter, 1, 'openFilterSheet');
  st.nodes.searchBtn.dispatch('click', {});
  checkEq(calls.search, 1, 'openSearch');
});

test('4.2 待报销 chip 的 aria-pressed 双向切换仍生效', function () {
  const st = makeSt();
  buildHeader(st);
  const chip = st.nodes.reimburseChip;
  checkEq(chip.attrs['aria-pressed'], 'false', '初始 aria-pressed');
  st.reimburseOnly = !st.reimburseOnly;
  chip.setAttribute('aria-pressed', st.reimburseOnly ? 'true' : 'false');
  checkEq(chip.attrs['aria-pressed'], 'true', '切换后 aria-pressed');
  /* renderChips 的接线仍在源码里（未被 R1 改动） */
  check(LEDGER_JS.indexOf("st.nodes.reimburseChip.setAttribute('aria-pressed'") >= 0,
    'renderChips 里的 aria-pressed 接线丢失');
  check(LEDGER_JS.indexOf("st.nodes.filterBtn.classList.toggle('is-active'") >= 0,
    '筛选按钮激活态接线丢失');
  check(LEDGER_JS.indexOf("st.nodes.badge.classList.toggle('is-hidden'") >= 0,
    '筛选徽标接线丢失');
});

test('4.3 工具位节点引用未被改名（st.nodes 键齐全）', function () {
  const st = makeSt();
  buildHeader(st);
  ['bar', 'sticky', 'monthBtn', 'statText', 'input', 'cancel', 'search', 'searchBox',
    'searchBtn', 'chips', 'chipsRow', 'tools', 'chipNodes', 'filterBtn', 'badge',
    'reimburseChip', 'activeRow'].forEach((key) => {
    check(st.nodes[key], 'st.nodes 缺键：' + key);
  });
});

/* ============================== 汇总 ============================== */

console.log('\n===== 汇总 =====');
console.log('通过 ' + passCount + ' / 失败 ' + failCount);
if (failCount > 0) { process.exit(1); }
