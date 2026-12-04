'use strict';
/*
 * tests/reminder.test.js
 * 2.44.16「启动记账提醒」——XZB.Core.store.reminder 的 shouldPrompt 纯函数与内存模式往返。
 *
 * 运行：node tests/reminder.test.js（scripts/test.js 自动收集）
 *
 * 做法：vm 加载 index.html 的 core 内联块（money/dates/schema/store），向沙箱注入
 * 假 indexedDB 工厂（升 cs 中途抛错 → 降级内存），真跑 store.open() 后的
 * reminder.shouldPrompt / reminder.save / reminder.get，不复写实现。
 * 锁住：①当天已提示或有流水都不弹 ②非法日期一律不弹 ③内存模式下 save/get 往返
 * ④增量合并不冲掉既有字段。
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

function section(title) {
  console.log('\n===== ' + title + ' =====');
}

async function test(name, fn) {
  try {
    await fn();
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

/* ============================== 沙箱装配 ============================== */

function findInlineBlock(marker) {
  const re = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(INDEX_HTML))) {
    if (m[1].indexOf(marker) >= 0) { return m[1]; }
  }
  return null;
}

const sandbox = {
  console: console,
  setTimeout: setTimeout,
  clearTimeout: clearTimeout
};
vm.createContext(sandbox);
for (const marker of ['js/core/money.js', 'js/core/dates.js', 'js/core/schema.js', 'js/core/store.js']) {
  const code = findInlineBlock(marker);
  if (!code) { throw new Error('index.html 中找不到内联块：' + marker); }
  vm.runInContext(code, sandbox, { filename: 'inline:' + marker });
}

const store = sandbox.XZB.Core.store;
if (!store || !store.reminder || typeof store.__test === 'undefined') {
  throw new Error('XZB.Core.store.reminder 不可用（API 未挂载）');
}

/* 假 indexedDB：升级中途抛错 → abort → 请求 onerror（浏览器语义），store 落内存模式 */
function makeFakeIdb(opts) {
  const stores = {};
  const factory = {
    open: function () {
      const req = { result: null, error: null, transaction: null };
      const tx = {
        aborted: false,
        abort: function () { if (!this.aborted) { this.aborted = true; } }
      };
      const db = {
        objectStoreNames: { contains: function (n) { return Object.prototype.hasOwnProperty.call(stores, n); } },
        createObjectStore: function (n) {
          if (opts && opts.failOnStore === n) {
            const err = new Error('ConstraintError（模拟）：' + n);
            err.name = 'ConstraintError';
            throw err;
          }
          stores[n] = true;
          return { createIndex: function () { return {}; } };
        },
        close: function () {}
      };
      setTimeout(function () {
        req.result = db;
        req.transaction = tx;
        try {
          if (typeof req.onupgradeneeded === 'function') { req.onupgradeneeded(); }
        } catch (e) {
          tx.abort();
        }
        if (tx.aborted) {
          req.error = new Error('升级事务已中止');
          if (typeof req.onerror === 'function') { req.onerror(); }
        } else if (typeof req.onsuccess === 'function') {
          req.onsuccess();
        }
      }, 0);
      return req;
    }
  };
  return { factory: factory, stores: stores };
}

/* 走内存模式：让 snapshots 建仓失败，open 降级而不是带着半套 schema 提交 */
async function useMemoryMode() {
  const fake = makeFakeIdb({ failOnStore: 'snapshots' });
  store.__test.resetRuntime();
  store.__test.setDbName('xzb2-reminder-test');
  store.__test.setOpenTimeout(500);
  sandbox.indexedDB = fake.factory;
  const out = await store.open();
  checkEq(out.ok, true, 'open 走降级仍返回 ok');
  checkEq(out.mode, 'memory', '进入内存模式');
}

/* ============================== 用例 ============================== */

(async function () {

  section('1 shouldPrompt 纯函数：什么时候该弹');

  await test('1.1 今天没弹过、也没有流水 → 弹', async function () {
    checkEq(store.reminder.shouldPrompt({}, '2026-12-04', false), true, '{} + 无流水');
  });

  await test('1.2 今天已经提示过 → 不弹（一天一次）', async function () {
    checkEq(store.reminder.shouldPrompt({ lastDate: '2026-12-04' }, '2026-12-04', false), false, '同日已提示');
  });

  await test('1.3 今天已经有流水 → 不弹', async function () {
    checkEq(store.reminder.shouldPrompt({}, '2026-12-04', true), false, '当日有流水');
  });

  await test('1.4 上次提示是昨天 → 今天照弹', async function () {
    checkEq(store.reminder.shouldPrompt({ lastDate: '2026-12-03' }, '2026-12-04', false), true, '跨天重置');
  });

  await test('1.5 非法日期一律不弹（不猜今天）', async function () {
    checkEq(store.reminder.shouldPrompt({}, '', false), false, '空日期');
    checkEq(store.reminder.shouldPrompt({}, '12/04/2026', false), false, '非 ISO 日期');
  });

  await test('1.6 state 为 null / 非对象时不抛错', async function () {
    checkEq(store.reminder.shouldPrompt(null, '2026-12-04', false), true, 'null state');
    checkEq(store.reminder.shouldPrompt(undefined, '2026-12-04', true), false, 'undefined state + 有流水');
  });

  section('2 内存模式：save / get 往返与增量合并');

  await useMemoryMode();

  await test('2.1 初始 get 返回空对象', async function () {
    const value = await store.reminder.get();
    check(value && typeof value === 'object', 'get 返回对象');
    checkEq(value.lastDate === undefined, true, '初始没有 lastDate');
  });

  await test('2.2 save 写入 lastDate 后可读回', async function () {
    const out = await store.reminder.save({ lastDate: '2026-12-04' });
    checkEq(out.ok, true, 'save ok');
    const value = await store.reminder.get();
    checkEq(value.lastDate, '2026-12-04', 'lastDate 落库');
  });

  await test('2.3 增量合并：后续 patch 不冲掉既有字段', async function () {
    await store.reminder.save({ muted: true });
    const value = await store.reminder.get();
    checkEq(value.lastDate, '2026-12-04', 'lastDate 保留');
    checkEq(value.muted, true, 'muted 合并进来');
  });

  await test('2.4 写入后 shouldPrompt 立刻不再弹', async function () {
    const value = await store.reminder.get();
    checkEq(store.reminder.shouldPrompt(value, '2026-12-04', false), false, '当天不再弹');
    checkEq(store.reminder.shouldPrompt(value, '2026-12-05', false), true, '第二天照弹');
  });

  await test('2.5 resetRuntime 清掉 memReminder（测试间不串状态）', async function () {
    await store.reminder.save({ lastDate: '2026-12-04' });
    store.__test.resetRuntime();
    await useMemoryMode();
    const value = await store.reminder.get();
    checkEq(value.lastDate === undefined, true, 'reset 后 lastDate 已清');
  });

  section('3 门面与接线');

  await test('3.1 XZB.app.reminder 门面存在且转发到 store', async function () {
    const code = findInlineBlock('reminder: Object.freeze({');
    check(!!code, 'index.html 有 reminder 门面');
    check(indexHas('get: function () { return store && store.reminder'), '门面 get 转发');
    check(indexHas('shouldPrompt: function (state, today, hasTxToday)'), '门面透传 shouldPrompt');
  });

  await test('3.2 首页只在 afterMount 排期一次，且受 reminderChecked 守卫', async function () {
    const home = fs.readFileSync(path.join(ROOT, 'js', 'screens', 'home.js'), 'utf8');
    check(home.indexOf('scheduleReminder(view);') >= 0, 'afterMount 调用 scheduleReminder');
    check(/if \(reminderChecked\) \{ return; \}/.test(home), 'reminderChecked 守卫');
    check(/hasTxOn\(view\.db, today\)/.test(home), '按当日流水判断');
    check(/data-reminder/.test(home), '弹窗带 data-reminder 标记');
  });

  await test('3.3 两个按钮都写 lastDate（当天不再弹）', async function () {
    const home = fs.readFileSync(path.join(ROOT, 'js', 'screens', 'home.js'), 'utf8');
    const hits = home.match(/markReminderShown\(today\);/g) || [];
    checkEq(hits.length, 2, '去记一笔 / 今天先不记了 各写一次');
    check(home.indexOf("router.hash({ view: 'add'") >= 0, '去记一笔跳记账页');
  });

  section('4 复查修复回归（2.44.16 自检）');

  await test('4.1 reminderSave 接住 tx.onabort（abort 不触发 onerror，漏接则 Promise 永悬）', async function () {
    const start = INDEX_HTML.indexOf('function reminderSave');
    const end = INDEX_HTML.indexOf('/* ============================== API 组装', start);
    const block = INDEX_HTML.slice(start, end);
    check(/tx\.onabort = function/.test(block), 'reminderSave 缺 tx.onabort');
  });

  await test('4.2 遮罩真压暗且层级走令牌（不许硬编码 2200）', async function () {
    const start = INDEX_HTML.indexOf('.c-reminder-mask {');
    const block = INDEX_HTML.slice(start, INDEX_HTML.indexOf('}', start));
    check(/background:\s*rgba\(0, 0, 0, \.32\)/.test(block), '遮罩缺压暗背景');
    check(/z-index:\s*var\(--z-menu\)/.test(block), '层级未走 --z-menu 令牌');
  });

  await test('4.3 弹窗有 dialog 语义（role/aria-modal/aria-labelledby）', async function () {
    const home = fs.readFileSync(path.join(ROOT, 'js', 'screens', 'home.js'), 'utf8');
    check(home.indexOf("'role', 'dialog'") >= 0, '缺 role=dialog');
    check(home.indexOf("'aria-modal', 'true'") >= 0, '缺 aria-modal');
    check(home.indexOf("'aria-labelledby', 'c-reminder-title'") >= 0, '缺 aria-labelledby');
    check(home.indexOf("title.id = 'c-reminder-title'") >= 0, '标题缺对应 id');
  });

  function indexHas(fragment) {
    return INDEX_HTML.indexOf(fragment) >= 0;
  }

  console.log('\n===== 结果 =====');
  console.log('通过 ' + passCount + ' / 失败 ' + failCount);
  if (failCount > 0) { process.exit(1); }
})();
