'use strict';
/*
 * tests/keypad-eval.test.js
 * 金额键盘多段算式求值行为级回归——闭合交付前验收报告 P2-2
 * （keypad 算式切段/左结合/悬挂小数点/非法段此前只以 chunk 名出现，无求值用例）。
 *
 * 运行：node tests/keypad-eval.test.js（scripts/test.js 自动收集）
 *
 * 做法：vm 加载 index.html 的 money 内联块（真实 parseAmount/formatCents），
 * keypad.js 整文件载入，DOM 用极简桩（只实现 keypad 用到的面）。
 * 求值、清洗、按键路径全部真跑源码，不复写实现、不锁源码字符串。
 * 只读业务代码，不修改任何业务文件。
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const INDEX_HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const KEYPAD_SRC = fs.readFileSync(path.join(ROOT, 'js', 'modules', 'keypad.js'), 'utf8');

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

/* ============================== DOM 桩 ============================== */

function makeNode(tag) {
  const node = {
    tag: tag, children: [], parentNode: null, listeners: {},
    className: '', textContent: '', innerHTML: '', type: '', disabled: false,
    attrs: {}, style: {},
    classList: {
      _set: new Set(),
      add(c) { this._set.add(c); },
      remove(c) { this._set.delete(c); },
      toggle(c, force) {
        const on = force === undefined ? !this._set.has(c) : !!force;
        if (on) { this._set.add(c); } else { this._set.delete(c); }
        return on;
      },
      contains(c) { return this._set.has(c); }
    },
    appendChild(n) { n.parentNode = this; this.children.push(n); return n; },
    removeChild(n) {
      const i = this.children.indexOf(n);
      if (i >= 0) { this.children.splice(i, 1); n.parentNode = null; }
      return n;
    },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
    removeAttribute(k) { delete this.attrs[k]; },
    addEventListener(t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn); },
    dispatch(t, ev) { (this.listeners[t] || []).slice().forEach((f) => f(ev || {})); }
  };
  return node;
}

function walk(node, visit) {
  visit(node);
  (node.children || []).forEach((c) => walk(c, visit));
}

function findByKey(root, key) {
  let found = null;
  walk(root, (n) => { if (n.attrs && n.attrs['data-key'] === key) { found = n; } });
  return found;
}

function findByClass(root, cls) {
  let found = null;
  walk(root, (n) => {
    if (String(n.className || '').split(/\s+/).indexOf(cls) >= 0) { found = n; }
  });
  return found;
}

function click(node) {
  node.dispatch('click', { preventDefault() {}, stopPropagation() {}, button: 0 });
}

/* ============================== 沙箱装配 ============================== */

function findInlineBlock(marker) {
  const re = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(INDEX_HTML))) {
    if (m[1].indexOf(marker) >= 0) { return m[1]; }
  }
  return null;
}

function buildSandbox(withMoney) {
  const sandbox = {
    console: console,
    setTimeout: setTimeout, clearTimeout: clearTimeout,
    setInterval: setInterval, clearInterval: clearInterval
  };
  vm.createContext(sandbox);
  sandbox.window = sandbox;
  sandbox.document = { createElement: (tag) => makeNode(tag) };
  if (withMoney) {
    const code = findInlineBlock('js/core/money.js');
    if (!code) { throw new Error('index.html 中找不到内联块：js/core/money.js'); }
    vm.runInContext(code, sandbox, { filename: 'inline:js/core/money.js' });
  }
  vm.runInContext(KEYPAD_SRC, sandbox, { filename: 'js/modules/keypad.js' });
  return sandbox;
}

const sandbox = buildSandbox(true);
const money = (sandbox.XZB.core && sandbox.XZB.core.money) ||
  (sandbox.XZB.Core && sandbox.XZB.Core.money);
if (!money || typeof money.parseAmount !== 'function') {
  throw new Error('XZB core money 不可用');
}
const keypad = sandbox.XZB.ui.keypad;

function mount(opts) {
  const host = makeNode('div');
  const handle = keypad.mount(host, opts || {});
  return { host: host, handle: handle };
}

function pressKeys(handle, host, keys) {
  keys.forEach((k) => {
    const btn = findByKey(handle.root, k);
    check(btn, '找不到按键 ' + k);
    click(btn);
  });
}

/* ============================== 用例 1：多段算式求值 ============================== */

section('用例 1：多段算式求值（左结合 / 悬挂小数点 / 零值）');

test('1.1 「12+34」合计 4600 分，confirm 后内部值归一为纯数字', function () {
  const m = mount();
  m.handle.setValue('12+34');
  checkEq(m.handle.cents(), 4600, 'cents 合计');
  let cbResult = null;
  const m2 = mount({ onConfirm: (r) => { cbResult = r; } });
  m2.handle.setValue('12+34');
  const r = m2.handle.confirm();
  checkEq(r.ok, true, 'confirm ok');
  checkEq(r.cents, 4600, 'confirm cents');
  checkEq(cbResult && cbResult.cents, 4600, 'onConfirm 回调收到合计');
  check(m2.handle.value().indexOf('+') < 0, 'confirm 后 value 不含加号');
  checkEq(Math.round(Number(m2.handle.value()) * 100), 4600, '归一值等于合计');
});

test('1.2 「100-1-1」左结合 = 9800，不是 100-(1-1)', function () {
  const m = mount();
  m.handle.setValue('100-1-1');
  checkEq(m.handle.cents(), 9800, '左结合顺序');
});

test('1.3 「128.5+30-8.5」混合小数 = 15000', function () {
  const m = mount();
  m.handle.setValue('128.5+30-8.5');
  checkEq(m.handle.cents(), 15000, '混合算式');
});

test('1.4 悬挂小数点按前缀处理：「12.」=1200、「12+.」=1200', function () {
  const a = mount();
  a.handle.setValue('12.');
  checkEq(a.handle.cents(), 1200, '单段悬挂小数点');
  const b = mount();
  b.handle.setValue('12+.');
  checkEq(b.handle.cents(), 1200, '多段悬挂小数点');
  checkEq(b.handle.confirm().ok, true, '悬挂小数点可确认');
});

test('1.5 「5-5」合计 0 → confirm 拒收 E_AMOUNT_ZERO', function () {
  const m = mount();
  m.handle.setValue('5-5');
  checkEq(m.handle.cents(), 0, '合计为 0');
  const r = m.handle.confirm();
  checkEq(r.ok, false, '零值拒收');
  checkEq(r.code, 'E_AMOUNT_ZERO', '错误码');
});

test('1.6 空值 confirm → E_AMOUNT_EMPTY，cents() 为 null', function () {
  const m = mount();
  checkEq(m.handle.cents(), null, '空值 cents');
  const r = m.handle.confirm();
  checkEq(r.ok, false, '空值拒收');
  checkEq(r.code, 'E_AMOUNT_EMPTY', '错误码');
});

/* ============================== 用例 2：输入白名单与按键路径 ============================== */

section('用例 2：输入白名单清洗与按键路径');

test('2.1 非法字符清洗：科学计数/字母/多点/打头符号/连符号', function () {
  const m = mount();
  checkEq(m.handle.setValue('1e3'), '13', '科学计数法字母被清掉');
  checkEq(m.handle.setValue('12+abc'), '12+', '字母段被清掉，尾随符号保留');
  checkEq(m.handle.cents(), 1200, '尾随符号不影响求值');
  checkEq(m.handle.setValue('1.2.3'), '1.23', '多余小数点被清掉');
  checkEq(m.handle.setValue('-5'), '5', '符号不能打头');
  checkEq(m.handle.setValue('12++3'), '12+3', '连续符号收敛');
  checkEq(m.handle.setValue('12+-3'), '12+3', '加减连按换符号');
});

test('2.2 位数上限：maxIntegerDigits=4 / maxDecimals=2 截断', function () {
  const m = mount({ maxIntegerDigits: 4, maxDecimals: 2 });
  checkEq(m.handle.setValue('123456.789'), '1234.78', '整数 4 位小数 2 位');
});

test('2.3 按键拼「12+34」→ confirm 4600', function () {
  const m = mount();
  pressKeys(m.handle, m.host, ['1', '2', 'plus', '3', '4']);
  checkEq(m.handle.value(), '12+34', '按键拼串');
  checkEq(m.handle.confirm().cents, 4600, '按键算式合计');
});

test('2.4 符号键规则：空串不打头、连按换符号、悬挂小数点先收掉', function () {
  const m = mount();
  pressKeys(m.handle, m.host, ['plus']);
  checkEq(m.handle.value(), '', '空串按加号无效');
  pressKeys(m.handle, m.host, ['1', '2', 'plus', 'minus']);
  checkEq(m.handle.value(), '12-', '连按换符号');
  pressKeys(m.handle, m.host, ['5', 'dot', 'plus']);
  checkEq(m.handle.value(), '12-5+', '小数点后接符号先收掉点');
});

test('2.5 小数位上限：第 3 位小数与第 2 个小数点被拒', function () {
  const m = mount();
  pressKeys(m.handle, m.host, ['1', 'dot', '2', '3', '4', 'dot']);
  checkEq(m.handle.value(), '1.23', '小数位与重复点限制');
});

test('2.6 整数位上限：maxIntegerDigits=2 时第 3 位被拒', function () {
  const m = mount({ maxIntegerDigits: 2 });
  pressKeys(m.handle, m.host, ['1', '2', '3']);
  checkEq(m.handle.value(), '12', '整数位限制');
});

test('2.7 删除键回退一段：「12+34」删一位 → 「12+3」=1500', function () {
  const m = mount();
  m.handle.setValue('12+34');
  click(findByKey(m.handle.root, 'delete'));
  checkEq(m.handle.value(), '12+3', '删除一位');
  checkEq(m.handle.cents(), 1500, '删除后合计');
});

/* ============================== 用例 3：状态与依赖守卫 ============================== */

section('用例 3：禁用态 / 合计提示 / money 缺失守卫');

test('3.1 disable 后 confirm → E_KEYPAD_DISABLED，enable 恢复', function () {
  const m = mount();
  m.handle.setValue('12');
  m.handle.disable();
  checkEq(m.handle.confirm().code, 'E_KEYPAD_DISABLED', '禁用拒收');
  m.handle.enable();
  checkEq(m.handle.confirm().cents, 1200, '恢复后可确认');
});

test('3.2 多段时显示合计提示，单段时不显示', function () {
  const m = mount();
  m.handle.setValue('12+34');
  const hint = findByClass(m.handle.root, 'c-keypad__total');
  checkEq(hint.textContent, '= ' + money.formatCents(4600), '合计提示');
  m.handle.setValue('12');
  checkEq(hint.textContent, '', '单段无合计提示');
});

test('3.3 money 未加载：不崩，confirm 返回 E_MONEY_MISSING', function () {
  const bare = buildSandbox(false);
  const host = makeNode('div');
  const handle = bare.XZB.ui.keypad.mount(host, {});
  handle.setValue('12');
  checkEq(handle.cents(), null, '无 money 时 cents 为 null');
  const r = handle.confirm();
  checkEq(r.ok, false, '拒收');
  checkEq(r.code, 'E_MONEY_MISSING', '依赖缺失错误码');
});

/* ============================== 汇总 ============================== */

console.log('\n===== 汇总 =====');
console.log('通过 ' + passCount + ' / 失败 ' + failCount);
if (failCount > 0) { process.exit(1); }