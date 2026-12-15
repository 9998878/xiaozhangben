'use strict';
/*
 * tests/photo-viewer.test.js
 * 全屏照片查看器（js/ui/photo-viewer.js 内联块，55KB 此前零测试覆盖）契约回归。
 *
 * 做法：vm 加载 index.html 的 photo-viewer 内联块 + 极简 DOM 桩 / 可控定时器 /
 * bloburl 桩，真跑源码。覆盖：
 *   1. 公开 API 与 THRESHOLDS 冻结值；
 *   2. 未知 / 空入参不抛、不建空查看器；index 越界收敛；
 *   3. 缺 document / 缺 body / 构建失败（dom 缺失）降级且 onClose 必回调一次；
 *   4. 打开 / 关闭 / onClose 只回调一次 / 重开 'replaced' 不误关新实例；
 *   5. 图片未加载（naturalWidth=0）与 error 事件不卡死，仍可关闭；
 *   6. URL 生命周期：调用方 URL 不碰，仅回收自建 `:full` 键；
 *   7. 删除契约：确认面板、取消、失败不关闭、同步/异步异常不卡死、删最后一张即关闭。
 * 只读业务代码，不修改任何业务文件。
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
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

/* ============================== DOM 桩 ============================== */

function makeNode(tag) {
  const node = {
    tag: tag,
    children: [],
    parentNode: null,
    listeners: {},
    attrs: {},
    className: '',
    style: {},
    focused: false,
    classList: {
      _set: new Set(),
      add(c) { this._set.add(c); },
      remove(c) { this._set.delete(c); },
      contains(c) { return this._set.has(c); }
    },
    appendChild(n) { n.parentNode = this; this.children.push(n); return n; },
    removeChild(n) {
      const i = this.children.indexOf(n);
      if (i >= 0) { this.children.splice(i, 1); n.parentNode = null; }
      return n;
    },
    get firstChild() { return this.children[0] || null; },
    setAttribute(k, v) {
      this.attrs[k] = String(v);
      if (k === 'class') { this.className = String(v); }
    },
    getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
    removeAttribute(k) { delete this.attrs[k]; },
    addEventListener(t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn); },
    removeEventListener(t, fn) {
      const arr = this.listeners[t];
      if (!arr) { return; }
      const i = arr.indexOf(fn);
      if (i >= 0) { arr.splice(i, 1); }
    },
    dispatch(t, ev) { (this.listeners[t] || []).slice().forEach((f) => f(ev || {})); },
    focus() { this.focused = true; },
    querySelectorAll() { return []; },
    getBoundingClientRect() { return { left: 0, top: 0, width: 0, height: 0 }; }
  };
  let text = '';
  Object.defineProperty(node, 'textContent', {
    get() { return text; },
    set(v) { text = String(v); }
  });
  return node;
}

function walk(node, visit) {
  visit(node);
  (node.children || []).slice().forEach((c) => walk(c, visit));
}

function byClass(root, cls) {
  const out = [];
  walk(root, (n) => {
    if (String(n.className || '').split(/\s+/).indexOf(cls) >= 0) { out.push(n); }
  });
  return out;
}

function click(node) {
  node.dispatch('click', { preventDefault() {}, stopPropagation() {}, target: node });
}

function el(tag, attrs, children) {
  const node = makeNode(tag);
  const a = attrs || {};
  Object.keys(a).forEach((k) => {
    const v = a[k];
    if (v === undefined || v === null || v === false) { return; }
    if (k === 'className') { node.className = String(v); node.setAttribute('class', String(v)); }
    else if (k === 'text') { node.textContent = String(v); }
    else if (k === 'aria') {
      Object.keys(v).forEach((ak) => node.setAttribute('aria-' + ak, v[ak]));
    } else if (k !== 'html') { node.setAttribute(k, v); }
  });
  (children || []).forEach((c) => { if (c) { node.appendChild(c); } });
  return node;
}

function domOn(node, type, fn) {
  node.addEventListener(type, fn);
  return function () { node.removeEventListener(type, fn); };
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

const VIEWER_SRC = findInlineBlock('js/ui/photo-viewer.js');
if (!VIEWER_SRC) { throw new Error('index.html 中找不到内联块：js/ui/photo-viewer.js'); }

function build(opts) {
  opts = opts || {};
  const errors = [];
  const toasts = [];
  const released = [];
  const urlOfCalls = [];
  const timers = new Map();
  let seq = 0;

  const body = makeNode('body');
  const doc = {
    body: opts.noBody ? undefined : body,
    activeElement: null,
    listeners: {},
    createElement: (t) => makeNode(t),
    getElementById: () => null,
    addEventListener(t, fn) { (doc.listeners[t] = doc.listeners[t] || []).push(fn); },
    removeEventListener(t, fn) {
      const arr = doc.listeners[t];
      if (!arr) { return; }
      const i = arr.indexOf(fn);
      if (i >= 0) { arr.splice(i, 1); }
    },
    dispatch(t, ev) { (doc.listeners[t] || []).slice().forEach((f) => f(ev || {})); },
    contains: () => false
  };

  const sandbox = {
    console: {
      log() {},
      warn() {},
      error() { errors.push(Array.prototype.slice.call(arguments).join(' ')); }
    },
    innerWidth: 390,
    innerHeight: 844,
    addEventListener() {},
    removeEventListener() {},
    setTimeout(fn, ms) { seq += 1; timers.set(seq, { fn: fn, ms: ms }); return seq; },
    clearTimeout(id) { timers.delete(id); }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  if (!opts.noDocument) { sandbox.document = doc; }

  const blobStore = new Map();
  const deps = {
    dom: opts.noDom ? undefined : { el: el, on: domOn },
    icons: opts.noIcons ? undefined : { node: () => makeNode('svg') },
    toast: { show(t, o) { toasts.push([t, o]); } },
    bloburl: opts.noBloburl ? undefined : {
      fullKey: (id) => String(id) + ':full',
      has: (k) => blobStore.has(k),
      urlOf: (key, blob, owner) => {
        urlOfCalls.push([key, blob, owner]);
        blobStore.set(key, 'blob:' + key);
        return 'blob:' + key;
      },
      release: (key) => {
        released.push(key);
        blobStore.delete(key);
      }
    }
  };
  sandbox.XZB = { UI: deps, ui: {} };

  vm.createContext(sandbox);
  vm.runInContext(VIEWER_SRC, sandbox, { filename: 'inline:js/ui/photo-viewer.js' });

  function flush(limit) {
    let guard = 0;
    while (timers.size && guard < (limit || 100)) {
      guard += 1;
      const first = timers.entries().next().value;
      timers.delete(first[0]);
      first[1].fn();
    }
  }

  return {
    sandbox: sandbox,
    api: sandbox.XZB.UI.photoViewer,
    body: body,
    doc: doc,
    errors: errors,
    toasts: toasts,
    released: released,
    urlOfCalls: urlOfCalls,
    blobStore: blobStore,
    flush: flush
  };
}

const base = build();
const api = base.api;
if (!api) { throw new Error('XZB.UI.photoViewer 不可用'); }

/* ============================== 用例 1：API 契约 ============================== */

section('用例 1：公开 API 与 THRESHOLDS');

test('1.1 命名空间镜像 + 冻结 + 方法齐全', function () {
  checkEq(base.sandbox.XZB.ui.photoViewer, api, 'XZB.ui 镜像同一对象');
  check(Object.isFrozen(api), 'api 冻结');
  checkEq(typeof api.open, 'function', 'open');
  checkEq(typeof api.close, 'function', 'close');
  checkEq(typeof api.isOpen, 'function', 'isOpen');
  checkEq(typeof api.current, 'function', 'current');
  check(Object.isFrozen(api.THRESHOLDS), 'THRESHOLDS 冻结');
});

test('1.2 THRESHOLDS 数值冻结（UI.md §2.5.2 规格）', function () {
  const T = api.THRESHOLDS;
  checkEq(T.MAX_ITEMS, 999, 'MAX_ITEMS');
  checkEq(T.SWIPE_LOCK_PX, 8, 'SWIPE_LOCK_PX');
  checkEq(T.SWIPE_RATIO, 0.25, 'SWIPE_RATIO');
  checkEq(T.EDGE_DAMP, 0.35, 'EDGE_DAMP');
  checkEq(T.CLOSE_DRAG_PX, 120, 'CLOSE_DRAG_PX');
  checkEq(T.MIN_SCALE, 1, 'MIN_SCALE');
  checkEq(T.DOUBLE_SCALE, 2, 'DOUBLE_SCALE');
  checkEq(T.MAX_SCALE, 4, 'MAX_SCALE');
  checkEq(T.SWITCH_MS, 260, 'SWITCH_MS');
  checkEq(T.CLOSE_MS, 200, 'CLOSE_MS');
});

test('1.3 未打开时：isOpen false、current 0、close 幂等不抛', function () {
  checkEq(api.isOpen(), false, '未打开');
  checkEq(api.current(), 0, 'current 默认 0');
  api.close();
  api.close();
  checkEq(api.isOpen(), false, 'close 后仍未打开');
  checkEq(base.body.children.length, 0, '不创建节点');
});

/* ============================== 用例 2：入参容错 ============================== */

section('用例 2：未知 / 空入参不抛、不提供空查看器');

test('2.1 空参 / 非数组 / 空数组 / 无有效项一律返回 null', function () {
  const s = build();
  const cases = [
    undefined, null, 0, 'x', {},
    { items: [] }, { items: null }, { items: 'nope' }, { items: { length: -1 } },
    { items: [null, 1, 'x', {}, { id: '' }, { id: 'no-src' }] }
  ];
  cases.forEach(function (arg, i) {
    const r = s.api.open(arg);
    checkEq(r, null, '入参 #' + i + ' 应返回 null');
    checkEq(s.api.isOpen(), false, '入参 #' + i + ' 不应打开');
  });
  checkEq(s.body.children.length, 0, '不残留节点');
});

test('2.2 项过滤：缺 id / 缺 url+blob 被剔除，有效项保留', function () {
  const s = build();
  const r = s.api.open({
    items: [
      null,
      { id: '', url: 'blob:x' },
      { id: 'a' },
      { id: 'p1', url: 'blob:p1' },
      'nope',
      { id: 'p2', url: 'blob:p2' }
    ],
    index: 0
  });
  check(r, '应打开');
  checkEq(r.current(), 0, '当前序号 0');
  const count = byClass(s.body, 'c-photoviewer__count')[0];
  checkEq(count.textContent, '1 / 2', '只保留两个有效项');
  r.close();
  s.flush();
});

test('2.3 index 越界 / 非法收敛到合法范围，非函数回调不抛', function () {
  const s = build();
  const items = [{ id: 'a', url: 'blob:a' }, { id: 'b', url: 'blob:b' }, { id: 'c', url: 'blob:c' }];
  let r = s.api.open({ items: items, index: 99, onClose: 'not-a-function', onDelete: 42 });
  checkEq(r.current(), 2, '越界上限收敛到末位');
  r.close(); s.flush();
  r = s.api.open({ items: items, index: -5 });
  checkEq(r.current(), 0, '越界下限收敛到 0');
  r.close(); s.flush();
  r = s.api.open({ items: items, index: 'abc' });
  checkEq(r.current(), 0, '非法 index 归 0');
  r.close(); s.flush();
  r = s.api.open({ items: items, index: 1.9 });
  checkEq(r.current(), 1, '小数取整');
  r.close(); s.flush();
});

/* ============================== 用例 3：无 DOM 降级 ============================== */

section('用例 3：缺 document / 缺 body / 构建失败降级');

test('3.1 无 document：open 返回 null 不抛，API 仍可用', function () {
  const s = build({ noDocument: true });
  check(s.api, '模块仍注册');
  const r = s.api.open({ items: [{ id: 'a', url: 'blob:a' }] });
  checkEq(r, null, '无 document 返回 null');
  checkEq(s.api.isOpen(), false, 'isOpen false');
  s.api.close();
});

test('3.2 有 document 但无 body：open 返回 null 不抛', function () {
  const s = build({ noBody: true });
  const r = s.api.open({ items: [{ id: 'a', url: 'blob:a' }] });
  checkEq(r, null, '无 body 返回 null');
  checkEq(s.api.isOpen(), false, 'isOpen false');
});

test('3.3 dom 缺失导致构建失败：onClose 必回调一次（build-failed）、无残留', function () {
  const s = build({ noDom: true });
  let calls = [];
  const r = s.api.open({
    items: [{ id: 'a', url: 'blob:a' }],
    onClose: function (reason) { calls.push(reason); }
  });
  checkEq(r, null, '构建失败返回 null');
  checkEq(calls.length, 1, 'onClose 恰好回调一次');
  checkEq(calls[0], 'build-failed', 'reason 为 build-failed');
  checkEq(s.api.isOpen(), false, '不进入打开态');
  checkEq(s.body.children.length, 0, '不残留根节点');
  check(s.errors.length >= 1, 'console.error 留痕');
});

/* ============================== 用例 4：开关与回调 ============================== */

section('用例 4：打开 / 关闭 / onClose 回调 / 重开顶掉旧实例');

test('4.1 正常打开：挂载根节点、写 img.src、计数、单图不显示手势提示', function () {
  const s = build();
  const r = s.api.open({ items: [{ id: 'p1', url: 'blob:p1' }] });
  check(r && typeof r.close === 'function', '返回句柄');
  checkEq(typeof r.current, 'function', 'current');
  checkEq(s.api.isOpen(), true, '已打开');
  checkEq(s.body.children.length, 1, '挂载 1 个根节点');
  const root = byClass(s.body, 'c-photoviewer')[0];
  check(root, '根节点 c-photoviewer');
  const img = byClass(s.body, 'c-photoviewer__img')[0];
  checkEq(img.getAttribute('src'), 'blob:p1', 'img.src');
  const count = byClass(s.body, 'c-photoviewer__count')[0];
  checkEq(count.textContent, '1 / 1', '计数');
  const hint = byClass(s.body, 'c-photoviewer__hint')[0];
  checkEq(hint.classList.contains('is-visible'), false, '单图不显示手势提示');
  s.flush();
  check(root.classList.contains('is-open'), '下一帧加 is-open');
  checkEq(s.api.isOpen(), true, '仍在打开态');
  r.close();
  s.flush();
});

test('4.2 多图显示手势提示；close 后 onClose 只回调一次（reason=api）并卸载', function () {
  const s = build();
  let calls = [];
  const r = s.api.open({
    items: [{ id: 'p1', url: 'blob:p1' }, { id: 'p2', url: 'blob:p2' }],
    onClose: function (reason) { calls.push(reason); }
  });
  const hint = byClass(s.body, 'c-photoviewer__hint')[0];
  checkEq(hint.classList.contains('is-visible'), true, '多图显示手势提示');
  checkEq(hint.textContent, '双击放大 · 左右滑动切换', '提示文案');
  r.close();
  r.close();                       /* 关闭中重复调用不重复回调 */
  s.flush();
  checkEq(calls.length, 1, 'onClose 只回调一次');
  checkEq(calls[0], 'api', 'reason=api');
  checkEq(s.api.isOpen(), false, '已关闭');
  checkEq(s.body.children.length, 0, '根节点已卸载');
  s.api.close();                   /* 已关闭再 close 不抛、不回调 */
  checkEq(calls.length, 1, '关闭后 close 不重复回调');
});

test('4.3 开着再 open：旧实例 onClose(replaced) 一次，新实例不被旧定时器误关', function () {
  const s = build();
  let oldCalls = [];
  let newCalls = [];
  s.api.open({
    items: [{ id: 'a', url: 'blob:a' }],
    onClose: function (reason) { oldCalls.push(reason); }
  });
  s.flush();                        /* 跑掉打开动效定时器 */
  const r2 = s.api.open({
    items: [{ id: 'b', url: 'blob:b' }],
    onClose: function (reason) { newCalls.push(reason); }
  });
  checkEq(oldCalls.length, 1, '旧实例回调一次');
  checkEq(oldCalls[0], 'replaced', '旧实例 reason=replaced');
  checkEq(s.api.isOpen(), true, '新实例打开');
  checkEq(r2.current(), 0, '新实例序号 0');
  checkEq(s.body.children.length, 1, 'DOM 只有一个根');
  const img = byClass(s.body, 'c-photoviewer__img')[0];
  checkEq(img.getAttribute('src'), 'blob:b', '新实例图片');
  s.flush();
  checkEq(s.api.isOpen(), true, '旧关闭定时器不得关掉新实例');
  checkEq(newCalls.length, 0, '新实例未被回调');
  r2.close();
  s.flush();
  checkEq(newCalls.length, 1, '新实例正常关闭');
  checkEq(newCalls[0], 'api', '新实例 reason=api');
  checkEq(oldCalls.length, 1, '旧实例不重复回调');
});

test('4.4 Esc 关闭走键盘路径（reason=esc），关闭后解绑 keydown', function () {
  const s = build();
  let calls = [];
  s.api.open({
    items: [{ id: 'a', url: 'blob:a' }],
    onClose: function (reason) { calls.push(reason); }
  });
  s.flush();
  s.doc.dispatch('keydown', { key: 'Escape', preventDefault() {}, stopPropagation() {} });
  s.flush();
  checkEq(calls.length, 1, 'Esc 关闭回调一次');
  checkEq(calls[0], 'esc', 'reason=esc');
  s.doc.dispatch('keydown', { key: 'Escape', preventDefault() {}, stopPropagation() {} });
  s.flush();
  checkEq(calls.length, 1, '关闭后 Esc 不再回调');
});

/* ============================== 用例 5：图片加载失败不卡死 ============================== */

section('用例 5：图片未加载 / 加载失败不卡死');

test('5.1 naturalWidth=0（未 load）时仍可操作与关闭，不依赖图片加载结束', function () {
  const s = build();
  let calls = [];
  const r = s.api.open({
    items: [{ id: 'broken', url: 'blob:broken' }, { id: 'ok', url: 'blob:ok' }],
    onClose: function (reason) { calls.push(reason); }
  });
  check(r, '打开成功');
  checkEq(s.api.isOpen(), true, '打开态');
  const img = byClass(s.body, 'c-photoviewer__img')[0];
  checkEq(img.naturalWidth, undefined, '图片没有自然尺寸（未 load）');
  checkEq(img.getAttribute('src'), 'blob:broken', '仍写入 src');
  r.close();
  s.flush();
  checkEq(calls.length, 1, '未加载也能关闭');
  checkEq(calls[0], 'api', 'reason=api');
  checkEq(s.api.isOpen(), false, '已关闭');
});

test('5.2 图片 error 事件不抛、保持打开、手势/几何兜底不除零', function () {
  const s = build();
  let calls = [];
  const r = s.api.open({
    items: [{ id: 'broken', url: 'blob:broken' }],
    onClose: function (reason) { calls.push(reason); }
  });
  s.flush();
  const img = byClass(s.body, 'c-photoviewer__img')[0];
  let threw = false;
  try { img.dispatch('error'); } catch (e) { threw = true; }
  checkEq(threw, false, 'error 事件不抛');
  checkEq(s.api.isOpen(), true, '仍打开');
  const stage = byClass(s.body, 'c-photoviewer__stage')[0];
  let stageThrew = false;
  try { stage.dispatch('touchstart', { touches: [{ clientX: 10, clientY: 10 }] }); } catch (e2) { stageThrew = true; }
  checkEq(stageThrew, false, '兜底舞台几何不除零');
  r.close();
  s.flush();
  checkEq(calls.length, 1, '仍可关闭');
});

test('5.3 只给 blob 但无 bloburl 依赖 → 全部不可用返回 null，不建白图查看器', function () {
  const s = build({ noBloburl: true });
  const r = s.api.open({ items: [{ id: 'p1', blob: { size: 10 } }] });
  checkEq(r, null, '无 URL 可用返回 null');
  checkEq(s.api.isOpen(), false, '不打开');
  checkEq(s.body.children.length, 0, '不残留节点');
  /* 调用方自带 url 时不依赖 bloburl，仍可打开 */
  const r2 = s.api.open({ items: [{ id: 'p1', url: 'blob:caller' }] });
  check(r2, '自带 url 可打开');
  r2.close(); s.flush();
});

/* ============================== 用例 6：URL 生命周期 ============================== */

section('用例 6：URL 生命周期（不碰调用方 URL / 只回收自建 :full 键）');

test('6.1 调用方传入的 url：关闭时不调用 release', function () {
  const s = build();
  const r = s.api.open({ items: [{ id: 'p1', url: 'blob:p1' }] });
  r.close();
  s.flush();
  checkEq(s.released.length, 0, '不回收调用方 URL');
  checkEq(s.urlOfCalls.length, 0, '不向 bloburl 要 URL');
});

test('6.2 只给 { id, blob }：经 :full 键取 URL，关闭只 release :full 一次', function () {
  const s = build();
  const r = s.api.open({ items: [{ id: 'p1', blob: { size: 10 } }, { id: 'p2', blob: { size: 20 } }], index: 1 });
  checkEq(s.urlOfCalls.length, 2, '两项各自取 URL');
  checkEq(s.urlOfCalls[0][0], 'p1:full', '键为 p1:full');
  checkEq(s.urlOfCalls[0][2], 'viewer', 'owner=viewer');
  checkEq(s.blobStore.has('p1:full'), true, '键已建立');
  checkEq(s.blobStore.has('p1:thumb'), false, '不碰 :thumb 键');
  const img = byClass(s.body, 'c-photoviewer__img')[0];
  checkEq(img.getAttribute('src'), 'blob:p2:full', '当前项为 p2');
  r.close();
  s.flush();
  checkEq(s.released.slice().sort().join(','), 'p1:full,p2:full', '只回收自建的两个 :full 键');
  checkEq(s.released.some((k) => k.indexOf(':thumb') >= 0), false, '绝不回收 :thumb');
});

/* ============================== 用例 7：删除契约 ============================== */

section('用例 7：删除二次确认 / 失败不关闭 / 删最后一张即关闭');

test('7.1 点删除出确认面板；取消不调用 onDelete、面板拆除', function () {
  const s = build();
  let dels = [];
  s.api.open({
    items: [{ id: 'p1', url: 'blob:p1' }, { id: 'p2', url: 'blob:p2' }],
    onDelete: function (id) { dels.push(id); }
  });
  s.flush();
  const btnDel = byClass(s.body, 'c-photoviewer__btn--del')[0];
  check(btnDel, '删除按钮存在');
  click(btnDel);
  const confirm = byClass(s.body, 'c-photoviewer__confirm')[0];
  check(confirm, '确认面板出现');
  checkEq(confirm.getAttribute('role'), 'alertdialog', '面板 role=alertdialog');
  checkEq(byClass(s.body, 'c-photoviewer__confirm-text')[0].textContent,
    '删除后仅移除这张照片，流水、金额与其它照片不受影响。', '确认文案');
  const cancel = byClass(s.body, 'c-btn--ghost')[0];
  click(cancel);
  checkEq(dels.length, 0, '取消不调用 onDelete');
  checkEq(byClass(s.body, 'c-photoviewer__confirm').length, 0, '面板已拆除');
  checkEq(s.api.isOpen(), true, '查看器仍打开');
  s.api.close(); s.flush();
});

test('7.2 确认删除：onDelete 收 id；删一张后停在原位并更新计数', function () {
  const s = build();
  let dels = [];
  s.api.open({
    items: [{ id: 'p1', url: 'blob:p1' }, { id: 'p2', url: 'blob:p2' }, { id: 'p3', url: 'blob:p3' }],
    index: 1,
    onDelete: function (id) { dels.push(id); }
  });
  s.flush();
  click(byClass(s.body, 'c-photoviewer__btn--del')[0]);
  click(byClass(s.body, 'c-btn--danger')[0]);
  checkEq(dels.join(','), 'p2', 'onDelete 收到当前项 id');
  checkEq(s.api.isOpen(), true, '还有图不关闭');
  checkEq(s.api.current(), 1, '停在原位（原 index=1 → 新第 2 张）');
  const count = byClass(s.body, 'c-photoviewer__count')[0];
  checkEq(count.textContent, '2 / 2', '计数更新');
  const img = byClass(s.body, 'c-photoviewer__img')[0];
  checkEq(img.getAttribute('src'), 'blob:p3', '图片切到下一张');
  checkEq(s.toasts.length, 0, '成功不弹 toast');
  s.api.close(); s.flush();
});

test('7.3 onDelete 返回 { ok:false, code } → 不关闭、toast 报 code 文案、项不删', function () {
  const s = build();
  let calls = 0;
  const r = s.api.open({
    items: [{ id: 'p1', url: 'blob:p1' }, { id: 'p2', url: 'blob:p2' }],
    onDelete: function () { calls += 1; return { ok: false, code: 'E_PHOTO_QUOTA' }; }
  });
  s.flush();
  click(byClass(s.body, 'c-photoviewer__btn--del')[0]);
  click(byClass(s.body, 'c-btn--danger')[0]);
  checkEq(calls, 1, 'onDelete 被调用');
  checkEq(s.api.isOpen(), true, '失败不关闭');
  checkEq(byClass(s.body, 'c-photoviewer__count')[0].textContent, '1 / 2', '项未被删');
  checkEq(s.toasts.length, 1, '弹一次 toast');
  checkEq(s.toasts[0][0], '存储空间不足，未能保存照片', 'code 文案');
  checkEq(s.toasts[0][1] && s.toasts[0][1].type, 'danger', 'toast 类型 danger');
  r.close(); s.flush();
});

test('7.4 onDelete 同步抛错 → 不关闭、toast 兜底文案（不卡死）', function () {
  const s = build();
  s.api.open({
    items: [{ id: 'p1', url: 'blob:p1' }],
    onDelete: function () { throw new Error('boom'); }
  });
  s.flush();
  click(byClass(s.body, 'c-photoviewer__btn--del')[0]);
  let threw = false;
  try { click(byClass(s.body, 'c-btn--danger')[0]); } catch (e) { threw = true; }
  checkEq(threw, false, '删除异常不冒泡');
  checkEq(s.api.isOpen(), true, '仍打开');
  checkEq(s.toasts.length, 1, '弹一次 toast');
  checkEq(s.toasts[0][0], '照片不存在或已被清理', 'E_PHOTO_NOT_FOUND 文案');
  s.api.close(); s.flush();
});

test('7.5 onDelete 返回 thenable 且 reject → 不关闭、toast 文案；删最后一张成功 → 自动关闭', function () {
  const s = build();
  let closes = [];
  let rejectIt = null;
  const r = s.api.open({
    items: [{ id: 'p1', url: 'blob:p1' }],
    onClose: function (reason) { closes.push(reason); },
    onDelete: function () {
      return { then: function (ok, err) { rejectIt = err; } };
    }
  });
  s.flush();
  click(byClass(s.body, 'c-photoviewer__btn--del')[0]);
  click(byClass(s.body, 'c-btn--danger')[0]);
  check(typeof rejectIt === 'function', 'thenable 走异步分支');
  checkEq(s.api.isOpen(), true, '异步未决期间仍打开');
  rejectIt();
  checkEq(s.api.isOpen(), true, '异步失败不关闭');
  checkEq(s.toasts.length, 1, '弹一次 toast');
  checkEq(s.toasts[0][0], '照片不存在或已被清理', 'reject 也走 E_PHOTO_NOT_FOUND 兜底');
  r.close(); s.flush();
  checkEq(closes[0], 'api', '手动关闭');

  /* 删最后一张成功：走 requestClose('delete-last')，flush 后回调关闭 */
  const s2 = build();
  let closes2 = [];
  s2.api.open({
    items: [{ id: 'only', url: 'blob:only' }],
    onClose: function (reason) { closes2.push(reason); },
    onDelete: function () { /* 同步 void 视为成功 */ }
  });
  s2.flush();
  click(byClass(s2.body, 'c-photoviewer__btn--del')[0]);
  click(byClass(s2.body, 'c-btn--danger')[0]);
  checkEq(s2.api.isOpen(), true, '关闭动画期间仍 open');
  s2.flush();
  checkEq(closes2.length, 1, '最后一张关闭回调一次');
  checkEq(closes2[0], 'delete-last', 'reason=delete-last');
  checkEq(s2.api.isOpen(), false, '已关闭');
});

console.log('\n===== 汇总 =====');
console.log('通过 ' + passCount + ' / 失败 ' + failCount);
if (failCount > 0) { process.exit(1); }
