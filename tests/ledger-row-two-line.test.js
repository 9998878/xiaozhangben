'use strict';
/*
 * tests/ledger-row-two-line.test.js
 * R4 + R5（2.46.0）：首页明细行「三行文字 → 两行」，行高 80px → 72px。
 *
 * 口径契约：
 *   - buildItem 新增 span.s-ledger-item__subline 包裹 __sub1（账户）+ __sub2（备注）——CSS 做不到，
 *     因为 __text 是 column 向 flex，列向兄弟无法同行，必须加一层包裹。
 *   - __sub（完整「账户 · 备注」语义串）必须仍在 DOM，且 CSS 仍是视觉高度 0（不用 display:none / visibility）。
 *   - 无备注时 __sub2[hidden]（高度 0，不留空行）；有备注时显示。
 *   - 账户缺失 / 已软删时 __sub1--muted 仍挂；「待报」标记仍在 __sub1 内。
 *   - 令牌：--h-row-min 由 80px 改 72px（唯一定义处），媒体列 --size-media 64px 不压缩（SPEC E-3）。
 *   - R5：账户 --c-text-2，备注 --c-text-3，中间「 · 」分隔符。
 *
 * 加载方式：按花括号配对把 ledger.js 的 buildItem 提升进 vm 沙箱，配极简 DOM 桩与依赖桩，真跑源码；
 * CSS / 令牌不变量用 index.html 源码锁兜底。只读业务代码，不修改任何业务文件。
 *
 * 运行：node tests/ledger-row-two-line.test.js（scripts/test.js 自动收集）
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

function blockOf(selector) {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp('(?:^|\\n)' + esc + '\\s*\\{([\\s\\S]*?)\\}');
  const m = re.exec(INDEX_HTML);
  if (!m) { throw new Error('index.html 找不到规则 ' + selector); }
  return m[1];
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
    appendChild(n) { n.parentNode = this; this.children.push(n); return n; },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
    addEventListener(t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn); },
    dispatch(t, ev) { (this.listeners[t] || []).slice().forEach((f) => f(ev || {})); }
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

function textOf(root) {
  let out = '';
  walk(root, (n) => { out += String(n.textContent || ''); });
  return out;
}

/* ============================== 沙箱装配 ============================== */

const sandbox = {
  console: console,
  el: domEl,
  document: { createTextNode: textNode },
  iconNode: function (name) { return domEl('span', { className: 's-ledger-glyph', text: String(name || '?') }); },
  fmt: function (cents) {
    const n = Math.round(Number(cents) || 0);
    return '¥' + String(Math.floor(Math.abs(n) / 100)) + '.' + String(Math.abs(n) % 100).padStart(2, '0');
  },
  accountName: function (acc) { return String((acc && acc.name) || ''); },
  categorySlot: function () { return 1; },
  photoIdList: function (tx) { return Array.isArray(tx && tx.photos) ? tx.photos : []; },
  renderIconMedia: function (cell) { cell.appendChild(domEl('span', { className: 'c-tile c-tile--lg' })); },
  renderSkeletonMedia: function (cell) { cell.appendChild(domEl('span', { className: 'c-photo-cell' })); },
  kitApi: function () { return null; },
  inlineEditApi: function () { return sandbox.__IE; },
  bindGesture: function () {},
  openCatZone: function () {},
  openNoteZone: function () {},
  openAmountZone: function () {},
  openTimeZone: function () {},
  openDetailSheet: function () {},
  attemptDelete: function () {},
  navigate: function () {},
  commitInlinePatch: function () {},
  timeZonePatch: function () { return null; },
  toast: function () {}
};
vm.createContext(sandbox);
vm.runInContext(liftFunction(LEDGER_JS, 'buildItem'), sandbox, { filename: 'ledger.js:buildItem' });
const buildItem = sandbox.buildItem;

const ACC = { ac_cash: { id: 'ac_cash', name: '现金' }, ac_wx: { id: 'ac_wx', name: '微信' } };

function makeSt() {
  return {
    maps: {
      categories: { ca_food: { id: 'ca_food', name: '餐饮', icon: 'bowl' } },
      accounts: ACC
    },
    photoRows: []
  };
}

function txOf(overrides) {
  const tx = {
    id: 'tx_demo01',
    type: 'expense',
    amountCents: -1200,
    categoryId: 'ca_food',
    accountId: 'ac_cash',
    date: '2026-12-06',
    time: '08:00',
    note: ''
  };
  Object.keys(overrides || {}).forEach((k) => { tx[k] = overrides[k]; });
  return tx;
}

/* ============================== 用例 1：subline 结构 ============================== */

section('用例 1：__subline 包裹账户 + 备注');

test('1.1 有备注：subline 存在且同时包住 __sub1 与 __sub2', function () {
  const wrap = buildItem(makeSt(), txOf({ note: '午饭' }));
  const subline = byClass(wrap, 's-ledger-item__subline')[0];
  check(subline, '缺少 .s-ledger-item__subline');
  const sub1 = byClass(subline, 's-ledger-item__sub1')[0];
  const sub2 = byClass(subline, 's-ledger-item__sub2')[0];
  check(sub1, '__sub1 不在 subline 内');
  check(sub2, '__sub2 不在 subline 内');
  checkEq(sub1.parentNode, subline, '__sub1 父节点');
  checkEq(sub2.parentNode, subline, '__sub2 父节点');
  checkEq(subline.children.length, 2, 'subline 只有账户 + 备注两个子节点');
  checkEq(textOf(sub1), '现金', '__sub1 文案');
  checkEq(textOf(sub2), '午饭', '__sub2 文案');
  checkEq(sub2.hidden, false, '有备注时 __sub2 不 hidden');
});

test('1.2 subline 与 title 同为 __text 的直接子节点（两行文字）', function () {
  const wrap = buildItem(makeSt(), txOf({ note: '午饭' }));
  const text = byClass(wrap, 's-ledger-item__text')[0];
  check(text, '缺少 .s-ledger-item__text');
  const classes = text.children.map((n) => String(n.className || ''));
  check(classes.some((c) => c.indexOf('s-ledger-item__title') >= 0), '缺 title');
  check(classes.some((c) => c.indexOf('s-ledger-item__subline') >= 0), '缺 subline');
  check(classes.some((c) => c.indexOf('s-ledger-item__sub ') >= 0 || c.indexOf('s-ledger-item__sub u-ellipsis') >= 0),
    '缺 __sub 语义串');
  /* __sub1 / __sub2 不再是 __text 的直接子节点（否则仍是三行） */
  check(!classes.some((c) => c.indexOf('s-ledger-item__sub1') >= 0), '__sub1 不应直挂 __text');
  check(!classes.some((c) => c.indexOf('s-ledger-item__sub2') >= 0), '__sub2 不应直挂 __text');
});

test('1.3 __sub 仍在 DOM 且承载完整「账户 · 备注」语义串', function () {
  const wrap = buildItem(makeSt(), txOf({ note: '午饭' }));
  const sub = byClass(wrap, 's-ledger-item__sub')[0];
  check(sub, '__sub 节点丢失');
  checkEq(textOf(sub), '现金 · 午饭', '__sub 语义串');
});

test('1.4 无备注：__sub2 hidden（不留空行），__sub 语义串只含账户', function () {
  const wrap = buildItem(makeSt(), txOf({ note: '' }));
  const sub2 = byClass(wrap, 's-ledger-item__sub2')[0];
  check(sub2, '__sub2 节点应仍存在（hidden 而非不建）');
  checkEq(sub2.hidden, true, '无备注时 __sub2 应 hidden');
  const sub = byClass(wrap, 's-ledger-item__sub')[0];
  checkEq(textOf(sub), '现金', '无备注时 __sub 只含账户');
});

test('1.5 账户缺失 → __sub1--muted 仍挂，文案「未指定账户」', function () {
  const wrap = buildItem(makeSt(), txOf({ accountId: 'ac_gone', note: '午饭' }));
  const sub1 = byClass(wrap, 's-ledger-item__sub1')[0];
  check(String(sub1.className).indexOf('s-ledger-item__sub1--muted') >= 0, '缺 --muted');
  checkEq(textOf(sub1), '未指定账户', '弱化文案');
});

test('1.6 「待报」标记仍在 __sub1 内', function () {
  const wrap = buildItem(makeSt(), txOf({ reimburse: 'pending', note: '打车' }));
  const sub1 = byClass(wrap, 's-ledger-item__sub1')[0];
  const flag = byClass(sub1, 's-ledger-item__flag')[0];
  check(flag, '「待报」标记不在 __sub1 内');
  checkEq(flag.textContent, '待报', '标记文案');
});

test('1.7 转账行：__sub1 为「from → to」，结构同样是两行', function () {
  const st = makeSt();
  const wrap = buildItem(st, txOf({ type: 'transfer', accountId: 'ac_cash', toAccountId: 'ac_wx', note: '' }));
  const sub1 = byClass(wrap, 's-ledger-item__sub1')[0];
  checkEq(textOf(sub1), '现金 → 微信', '转账账户串');
  const subline = byClass(wrap, 's-ledger-item__subline')[0];
  check(subline, '转账行缺 subline');
});

test('1.8 行内编辑开启时（IE 存在）subline 仍包在批注热区按钮内', function () {
  sandbox.__IE = { isValidDateStr: function () { return true; }, isValidTimeStr: function () { return true; } };
  try {
    const wrap = buildItem(makeSt(), txOf({ note: '午饭' }));
    const zone = byClass(wrap, 's-ledger-item__zone--text')[0];
    check(zone, '缺批注热区按钮');
    const subline = byClass(zone, 's-ledger-item__subline')[0];
    check(subline, 'subline 应在批注热区内');
    check(byClass(zone, 's-ledger-item__sub1').length === 1, '__sub1 应在批注热区内');
  } finally {
    sandbox.__IE = null;
  }
});

/* ============================== 用例 2：CSS / 令牌不变量 ============================== */

section('用例 2：行高令牌与两行样式');

test('2.1 --h-row-min 定义为 72px，且全仓只有一处定义', function () {
  const defs = INDEX_HTML.match(/--h-row-min:\s*\d+px/g) || [];
  checkEq(defs.length, 1, '--h-row-min 定义处数量');
  checkEq(defs[0], '--h-row-min: 72px', '令牌取值');
});

test('2.2 --size-media 仍是 64px（SPEC E-3：媒体列不压缩）', function () {
  const defs = INDEX_HTML.match(/--size-media:\s*\d+px/g) || [];
  checkEq(defs.length, 1, '--size-media 定义处数量');
  checkEq(defs[0], '--size-media: 64px', '媒体列取值');
});

test('2.3 注释已同步到 72px（不再残留 80px 行高口径）', function () {
  check(INDEX_HTML.indexOf('var(--h-row-min) 72px 行高下限') >= 0, '注释 1 未同步');
  check(INDEX_HTML.indexOf('var(--h-row-min) 80px') < 0, '仍有注释写 80px');
  check(INDEX_HTML.indexOf('--h-row-min 80px') < 0, '仍有注释写 --h-row-min 80px');
});

test('2.4 __subline 是横向 flex，行高 18px', function () {
  const block = /\.s-ledger-item__subline\s*\{([\s\S]*?)\}/.exec(INDEX_HTML);
  check(block, '找不到 .s-ledger-item__subline 规则');
  check(/display:\s*flex/.test(block[1]), 'display: flex');
  check(!/flex-direction:\s*column/.test(block[1]), '不应是 column');
  check(/line-height:\s*var\(--lh-footnote\)/.test(block[1]), '行高应为 --lh-footnote（18px）');
  check(/overflow:\s*hidden/.test(block[1]), '单行省略需要 overflow: hidden');
});

test('2.5 R5 分级：账户 --c-text-2、备注 --c-text-3，中间「 · 」分隔符', function () {
  const shared = /\.s-ledger-item__sub1,\s*\n?\s*\.s-ledger-item__sub2\s*\{([\s\S]*?)\}/.exec(INDEX_HTML);
  check(shared, '找不到 __sub1/__sub2 共用规则');
  check(/color:\s*var\(--c-text-2\)/.test(shared[1]), '共用规则里账户层级应为 --c-text-2');
  const sub2 = /\.s-ledger-item__sub2\s*\{\s*flex:\s*1 1 auto;([\s\S]*?)\}/.exec(INDEX_HTML);
  check(sub2, '找不到 .s-ledger-item__sub2 独立规则');
  check(/color:\s*var\(--c-text-3\)/.test(sub2[1]), '备注应降到 --c-text-3');
  const sub1 = /\.s-ledger-item__sub1\s*\{\s*flex:\s*0 1 auto;([\s\S]*?)\}/.exec(INDEX_HTML);
  check(sub1, '找不到 .s-ledger-item__sub1 独立规则');
  check(!/color:\s*var\(--c-text-3\)/.test(sub1[1]), '账户不应降到 --c-text-3');
  const sep = /\.s-ledger-item__sub2::before\s*\{([\s\S]*?)\}/.exec(INDEX_HTML);
  check(sep, '缺少 __sub2::before 分隔符规则');
  check(/content:\s*"\s*\\00b7\s*"/.test(sep[1]) || /content:\s*"\s*·\s*"/.test(sep[1]), '分隔符文案应为「 · 」');
});

test('2.6 __sub 仍是视觉高度 0（不用 display:none / visibility）', function () {
  const block = /\.s-ledger-item__sub\s*\{([\s\S]*?)\}/.exec(INDEX_HTML);
  check(block, '找不到 .s-ledger-item__sub 规则');
  check(/position:\s*absolute/.test(block[1]), 'position: absolute');
  check(/height:\s*0/.test(block[1]), 'height: 0');
  check(!/display:\s*none/.test(block[1]), '不得用 display:none');
  check(!/visibility:\s*hidden/.test(block[1]), '不得用 visibility:hidden');
});

test('2.7 __sub2[hidden] 仍是 display:none（无备注不留空行）', function () {
  const block = /\.s-ledger-item__sub2\[hidden\]\s*\{([\s\S]*?)\}/.exec(INDEX_HTML);
  check(block, '找不到 .s-ledger-item__sub2[hidden] 规则');
  check(/display:\s*none/.test(block[1]), 'display: none');
});

test('2.8 __main 仍引用令牌、不写死行高字面值', function () {
  const block = /\.s-ledger-item__main\s*\{([\s\S]*?)\}/.exec(INDEX_HTML);
  check(block, '找不到 .s-ledger-item__main 规则');
  check(/min-height:\s*var\(--h-row-min\)/.test(block[1]), 'min-height 应引用令牌');
  check(!/min-height:\s*\d+px/.test(block[1]), '不应写死行高字面值');
});

test('2.9 R4 连带：四热区纵向命中区 ≥44px（文字补 min-height，金额/时间用伪元素扩区）', function () {
  const text = blockOf('.s-ledger-item__zone--text');
  check(/min-height:\s*var\(--tap\)/.test(text), '文字热区应补 min-height: var(--tap)（44px）');
  check(/justify-content:\s*center/.test(text), '文字热区内容应保持垂直居中');
  const pair = /\.s-ledger-item__zone--amount,\s*\n?\s*\.s-ledger-item__zone--time\s*\{([\s\S]*?)\}/.exec(INDEX_HTML);
  check(pair, '找不到金额/时间热区共用规则');
  check(/position:\s*relative/.test(pair[1]), '伪元素扩区需要 position: relative');
  const hit = /\.s-ledger-item__zone--amount::after,\s*\n?\s*\.s-ledger-item__zone--time::after\s*\{([\s\S]*?)\}/.exec(INDEX_HTML);
  check(hit, '找不到金额/时间热区扩区规则');
  check(/content:\s*""/.test(hit[1]), 'content:""');
  check(/position:\s*absolute/.test(hit[1]), 'position: absolute');
  check(/inset:\s*-12px\s+0/.test(hit[1]), '纵向扩 12px（20~21px + 24 ≥ 44px），横向不扩');
});

/* ============================== 汇总 ============================== */

console.log('\n===== 汇总 =====');
console.log('通过 ' + passCount + ' / 失败 ' + failCount);
if (failCount > 0) { process.exit(1); }
