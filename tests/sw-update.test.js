'use strict';
/*
 * tests/sw-update.test.js
 * 2.44.15「SW 更新自动接管」行为级回归：
 *   1. 启动时已有旧 controller（=更新场景）：新 SW 接管时前台不刷新（不打断输入），
 *      退到后台才刷新一次；回前台主动 reg.update()。
 *   2. 首装（无 controller）：controllerchange 不触发刷新。
 *   3. 接管时页面已在后台：立即刷新一次，且只一次。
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
  const state = { reloads: 0, updates: 0, visibility: 'visible' };
  const reg = { update() { state.updates += 1; return Promise.resolve(); } };
  const swApi = {
    controller: hasController ? {} : null,
    addEventListener(type, fn) { handlers[type] = fn; },
    register() { return Promise.resolve(reg); }
  };
  const sandbox = {
    console,
    navigator: { serviceWorker: swApi },
    location: { protocol: 'https:', reload() { state.reloads += 1; } },
    document: {
      get visibilityState() { return state.visibility; },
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
    tick() { return new Promise((r) => setTimeout(r, 0)); }
  };
}

section('用例 1：更新接管（启动时有旧 controller）');

(async function run() {
await test('1.1 前台接管不刷新；退后台刷新一次；回前台主动 update', async function () {
  const h = harness(true);
  await h.tick();
  check(h.state.updates >= 1, '注册后主动检查更新');
  h.fireController();
  checkEq(h.state.reloads, 0, '前台不打断');
  h.fireVisibility('hidden');
  checkEq(h.state.reloads, 1, '退后台刷新一次');
  h.fireVisibility('visible');
  check(h.state.updates >= 2, '回前台再检查更新');
  h.fireVisibility('hidden');
  checkEq(h.state.reloads, 1, '不重复刷新');
});

await test('1.2 接管时已在后台：立即刷新一次', async function () {
  const h = harness(true);
  await h.tick();
  h.state.visibility = 'hidden';
  h.fireController();
  checkEq(h.state.reloads, 1, '后台立即刷新');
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