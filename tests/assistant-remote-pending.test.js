'use strict';
/*
 * tests/assistant-remote-pending.test.js
 * 2.44.9 F29 回归（AI 助手深度调研）：云端追问持久补问态。
 *   - need_clarify 落 pending.field='remote-clarify'（带原话 raw + 选项），不再 cloneState 即丢；
 *   - 下一轮点选项 value（expense/income）合并「原话+补答」交本地承接出预览，不掉进自由聊天；
 *   - 多目标追问落 pending.field='target'，点 tx_id 走 answerTarget 出修改预览；
 *   - 补问态说「算了」可取消。
 *
 * 运行：node tests/assistant-remote-pending.test.js
 * 加载方式与 assistant-core-logic.test.js 一致。
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const INDEX_HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const CORE_JS = fs.readFileSync(path.join(ROOT, 'js/modules/core-assistant.js'), 'utf8');
const NL_JS = fs.readFileSync(path.join(ROOT, 'js/modules/nl.js'), 'utf8');

let passCount = 0;
let failCount = 0;
let currentSection = '';
function section(title) { currentSection = title; }
const CASES = [];
function regCase(name, fn) { CASES.push([currentSection, name, fn]); }
function check(cond, label) { if (!cond) { throw new Error(label); } }
function checkEq(actual, expected, label) {
  if (actual !== expected) { throw new Error(label + '：期望 ' + JSON.stringify(expected) + '，实际 ' + JSON.stringify(actual)); }
}

function makeLS() {
  const m = Object.create(null);
  return {
    getItem(k) { return Object.prototype.hasOwnProperty.call(m, k) ? m[k] : null; },
    setItem(k, v) { m[k] = String(v); },
    removeItem(k) { delete m[k]; }
  };
}
const ls = makeLS();
const sandbox = {
  console,
  fetch() { return Promise.reject(new Error('sandbox: no network')); },
  AbortController, setTimeout, clearTimeout, Date, JSON, Promise, Math, Number, String, Object, Array, isFinite,
  localStorage: ls, navigator: { onLine: true }
};
sandbox.global = sandbox;
vm.createContext(sandbox);
function findInlineBlock(marker) {
  const re = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(INDEX_HTML))) { if (m[1].indexOf(marker) >= 0) { return m[1]; } }
  return null;
}
for (const marker of ['js/core/money.js', 'js/core/dates.js', 'js/core/schema.js']) {
  const code = findInlineBlock(marker);
  if (!code) { throw new Error('index.html 中找不到内联块：' + marker); }
  vm.runInContext(code, sandbox, { filename: marker });
}
vm.runInContext(NL_JS, sandbox, { filename: 'nl.js' });
vm.runInContext(CORE_JS, sandbox, { filename: 'core-assistant.js' });
vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/modules/insight-qa.js'), 'utf8'), sandbox, { filename: 'insight-qa.js' });

const asst = sandbox.XZB.Core.assistant;
const schema = sandbox.XZB.Core.schema;
const llm = asst.llm;
const TODAY = '2026-11-13';
const ACCOUNTS = [{ id: 'ac_wechat', name: '微信', type: 'wechat', archived: false }, { id: 'ac_cash', name: '现金', type: 'cash', archived: false }];
function makeCtx(transactions) {
  const cats = schema.seedData().categories;
  return asst.contextOf({
    db: { books: [{ id: 'bk_main', name: '默认账本', kind: 'expense' }], accounts: ACCOUNTS, categories: cats, transactions: transactions || [] },
    bookId: 'bk_main', today: TODAY, nowTime: '20:41'
  });
}
function tx(id, date, cents, note) {
  return { id, bookId: 'bk_main', type: 'expense', date, time: '12:00', amountCents: cents, categoryId: 'ca_transport', accountId: 'ac_wechat', note: note || '打车', deleted: false, updatedAt: '2026-11-13T00:00:00Z' };
}
async function withFetch(stub, fn) {
  const prev = sandbox.fetch;
  sandbox.fetch = stub;
  try { return await fn(); } finally { sandbox.fetch = prev; }
}
function seedCompleteConfig() {
  ls.removeItem('xzb.ai.v1');
  llm.setConfig({ baseURL: 'https://api.example.com/v1', model: 'gpt-4o-mini', key: 'sk-test-1234567890' });
  llm.setConfig({ enabled: true });
  llm.setConfig({ noticeAt: Date.now() });
}
function envelope(proposal) {
  return { status: 200, text() { return Promise.resolve(JSON.stringify({ choices: [{ message: { content: JSON.stringify(proposal) }, finish_reason: 'stop' }] })); } };
}
const TYPE_CLARIFY = { intent: 'need_clarify', clarify: { question: '这是支出还是收入？', options: [{ label: '支出', value: 'expense' }, { label: '收入', value: 'income' }] } };

section('F29：云端追问落持久 pending');

regCase('F29.1 need_clarify 落 remote-clarify pending，保留原话', async function () {
  seedCompleteConfig();
  const res = await withFetch(function () { return Promise.resolve(envelope(TYPE_CLARIFY)); }, function () {
    return llm.respondRemote('炒土鸡50', {}, makeCtx([]));
  });
  checkEq(res.reply.kind, 'clarify', '应追问');
  check(res.state.pending, '应落 pending（旧版无）');
  checkEq(res.state.pending.field, 'remote-clarify', 'remote-clarify 态');
  checkEq(res.state.pending.raw, '炒土鸡50', '保留原话');
  checkEq(res.state.pending.options.length, 2, '保留选项');
});

regCase('F29.2 点选项 value=expense → 合并原话出预览，不掉聊天', async function () {
  seedCompleteConfig();
  const cx = makeCtx([]);
  const first = await withFetch(function () { return Promise.resolve(envelope(TYPE_CLARIFY)); }, function () {
    return llm.respondRemote('炒土鸡50', {}, cx);
  });
  const res = await withFetch(function () { return Promise.reject(new Error('补答不应再出站')); }, function () {
    return llm.respondRemote('expense', first.state, cx);
  });
  checkEq(res.reply.kind, 'preview', '应出预览（旧版 kind=chat 丢账）');
  checkEq(res.reply.plan.items[0].amountCents, 5000, '金额 ¥50 保留');
  checkEq(res.reply.plan.items[0].type, 'expense', '类型支出');
  check(!res.state.pending, '补问态已清');
});

regCase('F29.3 点选项 label=收入 → 类型收入', async function () {
  seedCompleteConfig();
  const cx = makeCtx([]);
  const first = await withFetch(function () { return Promise.resolve(envelope(TYPE_CLARIFY)); }, function () {
    return llm.respondRemote('炒土鸡50', {}, cx);
  });
  const res = await withFetch(function () { return Promise.reject(new Error('补答不应再出站')); }, function () {
    return llm.respondRemote('收入', first.state, cx);
  });
  checkEq(res.reply.kind, 'preview', '预览');
  checkEq(res.reply.plan.items[0].type, 'income', '类型收入');
});

regCase('F29.4 补问态说「算了」→ 取消，pending 清空', async function () {
  seedCompleteConfig();
  const cx = makeCtx([]);
  const first = await withFetch(function () { return Promise.resolve(envelope(TYPE_CLARIFY)); }, function () {
    return llm.respondRemote('炒土鸡50', {}, cx);
  });
  const res = await llm.respondRemote('算了', first.state, cx);
  checkEq(res.reply.kind, 'hint', '取消提示');
  check(!res.state.pending, 'pending 已清');
});

regCase('F29.5 多目标追问落 target pending，点 tx_id 出修改预览', async function () {
  seedCompleteConfig();
  const cx = makeCtx([tx('tx_a', '2026-11-10', 1500, '打车'), tx('tx_b', '2026-11-11', 2000, '打车')]);
  const first = await withFetch(function () {
    return Promise.resolve(envelope({ intent: 'update', edit: { targetHint: '打车', patch: { amountCents: 3000 } } }));
  }, function () {
    return llm.respondRemote('把打车那笔改成30', {}, cx);
  });
  checkEq(first.reply.kind, 'clarify', '多目标应追问');
  check(first.state.pending, '应落 pending');
  checkEq(first.state.pending.field, 'target', 'target 态');
  const res = await llm.respondRemote('tx_a', first.state, cx);
  checkEq(res.reply.kind, 'preview', '点选后出修改预览');
  check(res.state.draft, '应落修改草稿');
  checkEq(res.state.draft.edit.patch.amountCents, 3000, '改到 ¥30');
});

(async function main() {
  let lastSection = '';
  for (const [sec, name, fn] of CASES) {
    if (sec !== lastSection) { console.log('\n===== ' + sec + ' ====='); lastSection = sec; }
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
  console.log('\n通过 ' + passCount + ' / 失败 ' + failCount);
  process.exit(failCount ? 1 : 0);
}());