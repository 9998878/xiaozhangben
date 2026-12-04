'use strict';
/*
 * tests/sw-update.test.js
 * 2.44.15「SW 更新自动接管」+ 2.44.17「不再无限等退后台」行为级回归：
 *   1. 更新场景前台接管：没在输入、不在记账页 → 立即刷新一次（旧逻辑等退后台，
 *      iOS 后台冻结 JS 导致 hidden 回调跑不到，旧内容一直留着）。
 *   2. 前台接管但正在输入 / 在记账页 → 不打断，退后台才刷新。
 *   3. iOS 冻结场景：hidden 回调没跑，回前台（无输入）补刷一次。
 *   4. 接管时已在后台：立即刷新一次，且只一次。
 *   5. 首装（无 controller）：controllerchange 不触发刷新。
 *   6. 2.44.18 防循环：自动刷新 30 秒节流，窗口内重复接管不再立即刷；超窗放行。
 * 做法：从 index.html 切出 registerServiceWorker 真函数，vm + navigator/document/location 桩真跑。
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
function checkEq(a, b, label) { if (a !== b) { throw new Error(label + '：期望 ' + JSON.stringify(b) + '，实际 ' + JSON.stringify(a)); } }

const start = INDEX_HTML.indexOf('function registerServiceWorker()');
const end = INDEX_HTML.indexOf('function dismissBoot()');
if (start < 0 || end < 0 || end <= start) { throw new Error('index.html 切不出 registerServiceWorker'); }
const FN_SRC = INDEX_HTML.slice(start, end);

function harness(hasController) {
  const handlers = {};
  const docHandlers = {};
  const state = { reloads: 0, updates: 0, visibility: 'visible', active: null, hash: '', store: {} };
  const reg = { update() { state.updates += 1; return Promise.resolve(); } };
  const swApi = {
    controller: hasController ? {} : null,
    addEventListener(type, fn) { handlers[type] = fn; },
    register() { return Promise.resolve(reg); }
  };
  const sandbox = {
    console,
    navigator: { serviceWorker: swApi },
    sessionStorage: {
      getItem(k) { return Object.prototype.hasOwnProperty.call(state.store, k) ? state.store[k] : null; },
      setItem(k, v) { state.store[k] = String(v); }
    },
    location: {
      protocol: 'https:',
      get hash() { return state.hash; },
      reload() { state.reloads += 1; }
    },
    document: {
      get visibilityState() { return state.visibility; },
      get activeElement() { return state.active; },
      addEventListener(type, fn) { docHandlers[type] = fn; }
    }
  };
  sandbox.global = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(FN_SRC + '\nregisterServiceWorker();', sandbox, { filename: 'inline:registerServiceWorker' });
  return {
    state,
    fireController() { if (handlers.controllerchange) handlers.controllerchange(); },
    fireVisibility(v) { state.visibility = v; if (docHandlers.visibilitychange) docHandlers.visibilitychange(); },
    /* 模拟自动刷新后落到的新页面：闭包状态（reloading/pendingReload）重置，
       sessionStorage 与可见性沿用——和真机 reload 后的世界一致 */
    freshPage() { vm.runInContext(FN_SRC + '\nregisterServiceWorker();', sandbox, { filename: 'inline:registerServiceWorker' }); },
    tick() { return new Promise((r) => setTimeout(r, 0)); }
  };
}

(async function run() {
section('用例 1：更新接管（启动时有旧 controller）');

await test('1.1 前台接管且无输入：立即刷新一次，不重复（2.44.17）', async function () {
  const h = harness(true);
  await h.tick();
  check(h.state.updates >= 1, '注册后主动检查更新');
  h.fireController();
  checkEq(h.state.reloads, 1, '无输入前台接管应立即刷新');
  h.fireVisibility('hidden');
  h.fireVisibility('visible');
  checkEq(h.state.reloads, 1, '不重复刷新');
  check(h.state.updates >= 2, '回前台仍主动检查更新');
});

await test('1.2 接管时已在后台：立即刷新一次', async function () {
  const h = harness(true);
  await h.tick();
  h.state.visibility = 'hidden';
  h.fireController();
  checkEq(h.state.reloads, 1, '后台立即刷新');
});

await test('1.3 前台接管但输入框聚焦：不打断，退后台才刷新', async function () {
  const h = harness(true);
  await h.tick();
  h.state.active = { tagName: 'INPUT', isContentEditable: false };
  h.fireController();
  checkEq(h.state.reloads, 0, '输入中不打断');
  h.state.active = null;
  h.fireVisibility('hidden');
  checkEq(h.state.reloads, 1, '退后台刷新一次');
});

await test('1.4 前台接管但在记账页（#/add）：不打断，退后台才刷新', async function () {
  const h = harness(true);
  await h.tick();
  h.state.hash = '#/add';
  h.fireController();
  checkEq(h.state.reloads, 0, '记账页不打断');
  h.fireVisibility('hidden');
  checkEq(h.state.reloads, 1, '退后台刷新一次');
});

await test('1.5 iOS 冻结：hidden 回调没跑，回前台（无输入）补刷一次', async function () {
  const h = harness(true);
  await h.tick();
  h.state.active = { tagName: 'TEXTAREA', isContentEditable: false };
  h.fireController();
  checkEq(h.state.reloads, 0, '输入中先挂起');
  /* 模拟 iOS：退后台时 JS 被冻结，visibilitychange→hidden 没有执行 */
  h.state.visibility = 'visible';
  h.state.active = null;
  h.fireVisibility('visible');
  checkEq(h.state.reloads, 1, '回前台补刷');
});

await test('1.6 防循环：30 秒内第二次自动接管不再立即刷新（2.44.18）', async function () {
  const h = harness(true);
  await h.tick();
  h.fireController();
  checkEq(h.state.reloads, 1, '首次自动刷新');
  h.freshPage();
  await h.tick();
  /* 模拟构建错位：刚刷完又触发 controllerchange */
  h.fireController();
  checkEq(h.state.reloads, 1, '窗口内不重复自动刷新');
  /* 退后台路径不受节流影响 */
  h.fireVisibility('hidden');
  checkEq(h.state.reloads, 2, '退后台仍可刷新');
});

await test('1.7 防循环窗口过期后放行正常更新', async function () {
  const h = harness(true);
  await h.tick();
  h.fireController();
  checkEq(h.state.reloads, 1, '首次自动刷新');
  h.freshPage();
  await h.tick();
  h.state.store['xzb-sw-reload-at'] = String(Date.now() - 31000);
  h.fireController();
  checkEq(h.state.reloads, 2, '超窗后允许再次自动刷新');
});

section('用例 2：首装（无 controller）不刷新');

await test('2.1 controllerchange 不触发刷新', async function () {
  const h = harness(false);
  await h.tick();
  h.fireController();
  h.fireVisibility('hidden');
  checkEq(h.state.reloads, 0, '首装不刷新');
});

console.log('\n===== 汇总 =====');
console.log('通过 ' + passCount + ' / 失败 ' + failCount);
if (failCount > 0) { process.exit(1); }
})();