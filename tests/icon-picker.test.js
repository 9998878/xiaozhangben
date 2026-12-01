'use strict';
/*
 * tests/icon-picker.test.js
 * 分类图标选择器与图标回退行为级回归——闭合交付前验收报告 P3-2
 * （icon-picker 此前只被 sw-cache 以 chunk 名间接覆盖；未知图标键回退无专属用例）。
 *
 * 运行：node tests/icon-picker.test.js（scripts/test.js 自动收集）
 *
 * 做法：vm 加载 index.html 的 icons 内联块（真实 96 枚图标库 + ellipsis 回退），
 * icon-picker.js 整文件载入，DOM 用极简桩。选择/搜索/最近使用/当前页/未知键回退
 * 全部真跑源码，不复写实现、不锁源码字符串。
 * 只读业务代码，不修改任何业务文件。
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const INDEX_HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const PICKER_SRC = fs.readFileSync(path.join(ROOT, 'js', 'modules', 'icon-picker.js'), 'utf8');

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
    tag: tag, children: [], parentNode: null, listeners: {},
    className: '', textContent: '', value: '', type: '', placeholder: '',
    attrs: {},
    style: { setProperty() {} },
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
    get firstChild() { return this.children[0] || null; },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
    addEventListener(t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn); },
    dispatch(t, ev) { (this.listeners[t] || []).slice().forEach((f) => f(ev || {})); },
    querySelectorAll(sel) {
      const m = /^\[([a-zA-Z-]+)\]$/.exec(sel);
      const out = [];
      if (!m) { return out; }
      walk(this, (n) => { if (n !== this && n.attrs && m[1] in n.attrs) { out.push(n); } });
      return out;
    }
  };
  /* icons.node 无 DOMParser 时走 innerHTML + firstChild 回退路径 */
  Object.defineProperty(node, 'innerHTML', {
    get() { return this._innerHTML || ''; },
    set(v) {
      this._innerHTML = String(v);
      this.children.length = 0;
      if (String(v).indexOf('<svg') === 0) {
        const child = makeNode('svg');
        child.outerHTML = String(v);
        this.appendChild(child);
      }
    }
  });
  return node;
}

function walk(node, visit) {
  visit(node);
  (node.children || []).forEach((c) => walk(c, visit));
}

function findByClass(root, cls) {
  let found = null;
  walk(root, (n) => {
    if (!found && String(n.className || '').split(/\s+/).indexOf(cls) >= 0) { found = n; }
  });
  return found;
}

function click(node) { node.dispatch('click', { preventDefault() {}, stopPropagation() {} }); }

function tabByText(root, label) {
  const tabs = findByClass(root, 'c-icon-picker__tabs');
  return tabs.children.find((t) => t.textContent === label) || null;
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

function buildSandbox(withIcons) {
  const sandbox = { console: console };
  vm.createContext(sandbox);
  sandbox.window = sandbox;
  sandbox.document = {
    createElement: (tag) => makeNode(tag),
    createElementNS: (ns, tag) => makeNode(tag)
  };
  if (withIcons) {
    const code = findInlineBlock('js/ui/icons.js');
    if (!code) { throw new Error('index.html 中找不到内联块：js/ui/icons.js'); }
    vm.runInContext(code, sandbox, { filename: 'inline:js/ui/icons.js' });
  }
  vm.runInContext(PICKER_SRC, sandbox, { filename: 'js/modules/icon-picker.js' });
  return sandbox;
}

const sandbox = buildSandbox(true);
const icons = sandbox.XZB.ui.icons;
const iconPicker = sandbox.XZB.ui.iconPicker;
if (!icons || !iconPicker) { throw new Error('icons / iconPicker 不可用'); }

function mount(opts) {
  const c = makeNode('div');
  const ctl = iconPicker.mount(c, opts || {});
  return { container: c, ctl: ctl };
}

/* ============================== 用例 1：图标库回退 ============================== */

section('用例 1：未知图标键回退默认图形（不抛错）');

test('1.1 icon() 未知键回退 ellipsis 图形，data-icon 保留原键', function () {
  const unknown = icons.icon('totally-unknown-xyz');
  const ellipsis = icons.icon('ellipsis');
  check(unknown.indexOf('data-icon="totally-unknown-xyz"') >= 0, '保留原键');
  /* 比对图形本体（开标签属性里的描边宽度因分类键身份不同，不属于图形） */
  const body = (s) => s.slice(s.indexOf('>') + 1);
  checkEq(body(unknown), body(ellipsis), '图形回退到 ellipsis');
  checkEq(icons.has('totally-unknown-xyz'), false, 'has 为 false');
});

test('1.2 node() 未知键返回节点不抛错', function () {
  const n = icons.node('totally-unknown-xyz', { size: 22 });
  check(n, '返回节点');
  check(String(n.outerHTML).indexOf('data-icon="totally-unknown-xyz"') >= 0, '节点携带原键');
});

test('1.3 labelOf 未知键返回原键、已知键返回中文名', function () {
  checkEq(icons.labelOf('totally-unknown-xyz'), 'totally-unknown-xyz', '未知键原样');
  const lab = icons.labelOf('hotpot');
  check(typeof lab === 'string' && lab.length > 0, '已知键有标签');
});

/* ============================== 用例 2：选择器行为 ============================== */

section('用例 2：选择器（当前页 / 选中 / 最近 / 搜索 / 守卫）');

test('2.1 未知当前值 → 出现「当前」页且值保留', function () {
  const m = mount({ value: 'legacy-unknown-icon', kind: 'expense' });
  checkEq(m.ctl.value(), 'legacy-unknown-icon', '值保留');
  check(tabByText(m.ctl.root, '当前'), '未知值给出当前页');
});

test('2.2 当前页点选未知键 → onPick/onRecent 回调、值不变', function () {
  let picked = null;
  let recent = null;
  const m = mount({
    value: 'legacy-unknown-icon',
    onPick: (k, l) => { picked = [k, l]; },
    onRecent: (k) => { recent = k; }
  });
  click(tabByText(m.ctl.root, '当前'));
  const grid = findByClass(m.ctl.root, 'c-icon-picker__grid');
  const items = grid.querySelectorAll('[data-icon]');
  checkEq(items.length, 1, '当前页仅一枚');
  checkEq(items[0].getAttribute('data-icon'), 'legacy-unknown-icon', '原键');
  click(items[0]);
  checkEq(picked && picked[0], 'legacy-unknown-icon', 'onPick 键');
  checkEq(recent, 'legacy-unknown-icon', 'onRecent');
  checkEq(m.ctl.value(), 'legacy-unknown-icon', '值不变');
});

test('2.3 推荐位点选已知键 → onPick 带中文名、出现「最近」页', function () {
  let picked = null;
  const m = mount({ kind: 'expense', onPick: (k, l) => { picked = [k, l]; } });
  const grid = findByClass(m.ctl.root, 'c-icon-picker__grid');
  const items = grid.querySelectorAll('[data-icon]');
  const hotpot = items.find((it) => it.getAttribute('data-icon') === 'hotpot');
  check(hotpot, '推荐位含 hotpot');
  click(hotpot);
  checkEq(picked && picked[0], 'hotpot', 'onPick 键');
  checkEq(picked[1], icons.labelOf('hotpot'), 'onPick 标签');
  checkEq(m.ctl.value(), 'hotpot', '值更新');
  /* 最近页在重绘后浮现（pick 只更新网格选中态，标签随下次 paintTabs 刷新） */
  m.ctl.setValue('hotpot');
  check(tabByText(m.ctl.root, '最近'), '重绘后出现最近页');
});

test('2.4 搜索无命中 → 空态文案', function () {
  const m = mount({ kind: 'expense' });
  const input = findByClass(m.ctl.root, 'c-icon-picker__input');
  input.value = 'zzzz不存在';
  input.dispatch('input');
  const grid = findByClass(m.ctl.root, 'c-icon-picker__grid');
  const empty = findByClass(grid, 'c-icon-picker__empty');
  check(empty, '空态节点');
  check(empty.textContent.indexOf('没有叫「zzzz不存在」的图标') >= 0, '空态文案');
});

test('2.5 icons 未加载 → no-op 句柄不抛错、值原样', function () {
  const bare = buildSandbox(false);
  const ctl = bare.XZB.ui.iconPicker.mount(makeNode('div'), { value: 'x' });
  checkEq(ctl.value(), 'x', '原样返回');
  ctl.setValue('y');
  checkEq(ctl.value(), 'x', 'setValue no-op');
  ctl.destroy();
});

test('2.6 destroy 移除根节点', function () {
  const m = mount({ value: 'hotpot' });
  check(m.container.children.length > 0, '已挂载');
  m.ctl.destroy();
  checkEq(m.container.children.length, 0, '已卸载');
});

/* ============================== 汇总 ============================== */

console.log('\n===== 汇总 =====');
console.log('通过 ' + passCount + ' / 失败 ' + failCount);
if (failCount > 0) { process.exit(1); }