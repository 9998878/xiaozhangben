'use strict';
/*
 * tests/version-probe.test.js
 * 2.47.2「版本探针 + 更新条」行为级回归：
 *   1. 远端版本与本地不一致 → 底部出现更新条，文案带两侧版本号。
 *   2. 版本一致 → 不出现任何提示。
 *   3. 点「立即更新」→ 只清 xzb2- 前缀缓存（不碰同源其他应用）、reg.update() 一次、reload 一次。
 *   4. 点「稍后」→ 条被移除、不重载。
 *   5. 探测失败（离线）→ 静默，不抛、不提示。
 *   6. 探针请求必须带时间戳与 no-store（否则又会被 HTTP 缓存糊住）。
 * 做法：从 index.html 切出探针真代码，vm + 微型 DOM/caches/fetch 桩真跑。
 * 只读业务代码，不修改任何业务文件。
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const INDEX_HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

let passCount = 0;
let failCount = 0;
function section(t) { console.log('\n===== ' + t + ' ====='); }
async function test(name, fn) {
  try { await fn(); passCount += 1; console.log('  [PASS] ' + name); }
  catch (e) { failCount += 1; console.log('  [FAIL] ' + name + '\n         -> ' + (e && e.message)); }
}
function check(cond, label) { if (!cond) { throw new Error(label); } }
function checkEq(a, b, label) {
  if (a !== b) { throw new Error(label + '：期望 ' + JSON.stringify(b) + '，实际 ' + JSON.stringify(a)); }
}

const start = INDEX_HTML.indexOf("var VERSION_PROBE_FILE = 'version.json';");
const end = INDEX_HTML.indexOf('function renderFatal(error) {');
if (start < 0 || end < 0 || end <= start) { throw new Error('index.html 切不出版本探针代码'); }
const SRC = INDEX_HTML.slice(start, end);

/* 微型 DOM：只实现探针用到的 createElement / getElementById / appendChild / removeChild /
   addEventListener / click。id 在 appendChild 时登记，与真实 DOM 的取用顺序一致。 */
function makeDoc() {
  const byId = {};
  function el(tag) {
    const node = {
      tagName: String(tag).toUpperCase(),
      id: '',
      className: '',
      textContent: '',
      type: '',
      disabled: false,
      children: [],
      parentNode: null,
      listeners: {},
      setAttribute(key, value) { if (key === 'id') { this.id = String(value); } this[key] = value; },
      appendChild(child) {
        child.parentNode = this;
        this.children.push(child);
        if (child.id) { byId[child.id] = child; }
        return child;
      },
      removeChild(child) {
        const i = this.children.indexOf(child);
        if (i >= 0) { this.children.splice(i, 1); }
        child.parentNode = null;
        if (child.id && byId[child.id] === child) { delete byId[child.id]; }
        return child;
      },
      addEventListener(type, fn) { this.listeners[type] = fn; },
      click() { if (typeof this.listeners.click === 'function') { this.listeners.click(); } }
    };
    return node;
  }
  const body = el('body');
  return { body, createElement: el, getElementById(id) { return byId[id] || null; } };
}

function harness(opts) {
  const o = opts || {};
  const doc = makeDoc();
  const state = { reloads: 0, updates: 0, deleted: [], fetchUrl: '', fetchOptions: null };
  const sandbox = {
    console,
    XZB: { version: o.local || '2.47.2' },
    document: doc,
    location: { reload() { state.reloads += 1; } },
    setTimeout() { return 1; },
    clearTimeout() {},
    caches: {
      keys() { return Promise.resolve(['xzb2-v2.47.1', 'xzb2-meta', 'other-app-v1']); },
      delete(key) { state.deleted.push(key); return Promise.resolve(true); }
    },
    fetch(url, options) {
      state.fetchUrl = url;
      state.fetchOptions = options || null;
      if (o.remote === null) { return Promise.reject(new Error('offline')); }
      return Promise.resolve({
        ok: true,
        json() { return Promise.resolve({ version: o.remote || '2.47.3' }); }
      });
    }
  };
  sandbox.global = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(SRC, sandbox, { filename: 'inline:version-probe' });

  const reg = { update() { state.updates += 1; return Promise.resolve(); } };
  vm.runInContext('probeRemoteVersion(regRef);'.replace('regRef', '__reg'), Object.assign(sandbox, { __reg: reg }));

  return {
    state,
    doc,
    bar() { return doc.getElementById('xzb-update-bar'); },
    button() {
      const bar = doc.getElementById('xzb-update-bar');
      return bar ? bar.children.filter((c) => c.className === 'xzb-update__btn')[0] || null : null;
    },
    later() {
      const bar = doc.getElementById('xzb-update-bar');
      return bar ? bar.children.filter((c) => c.className === 'xzb-update__close')[0] || null : null;
    },
    async tick() {
      for (let i = 0; i < 4; i += 1) { await new Promise((r) => setImmediate(r)); }
    }
  };
}

(async function run() {
section('用例 1：版本不一致 → 更新条');

await test('1.1 远端 2.47.3 / 本地 2.47.2 → 出现更新条且文案带两侧版本', async function () {
  const h = harness({ remote: '2.47.3', local: '2.47.2' });
  await h.tick();
  const bar = h.bar();
  check(bar, '应出现 #xzb-update-bar');
  const text = bar.children.filter((c) => c.className === 'xzb-update__text')[0];
  check(text, '应有文案节点');
  check(text.textContent.indexOf('2.47.3') >= 0, '文案缺远端版本：' + text.textContent);
  check(text.textContent.indexOf('2.47.2') >= 0, '文案缺本地版本：' + text.textContent);
  checkEq(h.state.reloads, 0, '仅提示，不自动重载');
});

await test('1.2 探针请求带时间戳且 no-store（不被 HTTP 缓存糊住）', async function () {
  const h = harness({ remote: '2.47.3' });
  await h.tick();
  check(/version\.json\?t=\d+/.test(h.state.fetchUrl), 'URL 应带 ?t=时间戳：' + h.state.fetchUrl);
  check(h.state.fetchOptions && h.state.fetchOptions.cache === 'no-store', 'fetch 应带 cache: no-store');
});

await test('1.3 版本一致 → 不出现更新条', async function () {
  const h = harness({ remote: '2.47.2', local: '2.47.2' });
  await h.tick();
  checkEq(h.bar(), null, '版本一致不应提示');
  checkEq(h.state.reloads, 0, '不重载');
});

await test('1.4 远端落后（version.json 忘了跟着发版）→ 不提示', async function () {
  const h = harness({ remote: '2.46.9', local: '2.47.2' });
  await h.tick();
  checkEq(h.bar(), null, '远端更旧不应提示，否则会清缓存重载后再提示');
});

await test('1.5 段位比较按数字而非字典序（2.47.10 > 2.47.9）', async function () {
  const newer = harness({ remote: '2.47.10', local: '2.47.9' });
  await newer.tick();
  check(newer.bar(), '2.47.10 应被判为更新');
  const older = harness({ remote: '2.47.9', local: '2.47.10' });
  await older.tick();
  checkEq(older.bar(), null, '2.47.9 不应被判为更新');
});

section('用例 2：更新条交互');

await test('2.1 点「立即更新」→ 只清 xzb2- 缓存 + update 一次 + reload 一次', async function () {
  const h = harness({ remote: '2.47.3' });
  await h.tick();
  check(h.button(), '应有「立即更新」按钮');
  h.button().click();
  await h.tick();
  checkEq(h.state.deleted.length, 2, '只删两条本应用缓存');
  check(h.state.deleted.indexOf('xzb2-v2.47.1') >= 0, '应删旧版本缓存');
  check(h.state.deleted.indexOf('xzb2-meta') >= 0, '应删预取清单缓存');
  check(h.state.deleted.indexOf('other-app-v1') < 0, '不得删同源其他应用缓存');
  checkEq(h.state.updates, 1, 'reg.update 一次');
  checkEq(h.state.reloads, 1, 'reload 一次');
  checkEq(h.bar(), null, '重载前移除更新条');
});

await test('2.2 点「稍后」→ 条移除且不重载', async function () {
  const h = harness({ remote: '2.47.3' });
  await h.tick();
  check(h.later(), '应有「稍后」按钮');
  h.later().click();
  await h.tick();
  checkEq(h.bar(), null, '条应被移除');
  checkEq(h.state.reloads, 0, '不重载');
  checkEq(h.state.updates, 0, '不触发 update');
});

section('用例 3：异常与降级');

await test('3.1 探测失败（离线）→ 静默，不抛不提示', async function () {
  const h = harness({ remote: null });
  await h.tick();
  checkEq(h.bar(), null, '离线不应提示');
  checkEq(h.state.reloads, 0, '不重载');
});

await test('3.2 页面无 fetch（老浏览器）→ 直接返回', async function () {
  const doc = makeDoc();
  const sandbox = { console, XZB: { version: '2.47.2' }, document: doc, location: { reload() {} } };
  sandbox.global = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(SRC, sandbox, { filename: 'inline:version-probe' });
  vm.runInContext('probeRemoteVersion({});', sandbox);
  checkEq(doc.getElementById('xzb-update-bar'), null, '无 fetch 时静默');
});

console.log('\n===== 汇总 =====');
console.log('通过 ' + passCount + ' / 失败 ' + failCount);
if (failCount > 0) { process.exit(1); }
})();
