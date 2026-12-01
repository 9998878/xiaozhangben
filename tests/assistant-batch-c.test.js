'use strict';
/*
 * tests/assistant-batch-c.test.js
 * 2.44.9 批次 C（P3 小步项）行为级回归：
 *   F6/F6b 补问只认本字段、补金额时答另一笔完整账转新账；
 *   F54 「帮我记一笔」无金额也进记账流程不掉聊天；
 *   F9 上下文带 insightsEnabled（接活 insights 死门）；
 *   F18 创建撞软删同 id 不报冲突、原位复活不复制 id；
 *   F19 applyPlan 在 commit 克隆内复核 deleted/staleness；
 *   F36 转账筛选账户参与双边（转出或转入都命中）；
 *   F20 云端提案 source=remote（schema 枚举已扩）；
 *   F43 嵌词裸数字（苹果13手机壳）产型号核对警告，保守不改解析；
 *   F40 洞察默认月按 cx.today 而非真实今天。
 * 运行：node tests/assistant-batch-c.test.js
 * 加载方式与 assistant-caliber.test.js 一致。
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const INDEX_HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const CORE_JS = fs.readFileSync(path.join(ROOT, 'js/modules/core-assistant.js'), 'utf8');
const NL_JS = fs.readFileSync(path.join(ROOT, 'js/modules/nl.js'), 'utf8');

let passCount = 0, failCount = 0, currentSection = '';
function section(t) { currentSection = t; }
const CASES = [];
function regCase(name, fn) { CASES.push([currentSection, name, fn]); }
function check(cond, label) { if (!cond) { throw new Error(label); } }
function checkEq(actual, expected, label) {
  if (actual !== expected) {
    throw new Error(label + '：期望 ' + JSON.stringify(expected) + '，实际 ' + JSON.stringify(actual));
  }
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
const nl = sandbox.XZB.Core.nl;
const schema = sandbox.XZB.Core.schema;
const insightQa = sandbox.XZB.Core.insightqa;
const llm = asst.llm;
if (!asst || !nl || !schema || !insightQa) { throw new Error('核心模块未就绪'); }

const TODAY = '2026-11-13';
const ACCOUNTS = [
  { id: 'ac_wechat', name: '微信', type: 'wechat', archived: false },
  { id: 'ac_cash', name: '现金', type: 'cash', archived: false },
  { id: 'ac_alipay', name: '支付宝', type: 'alipay', archived: false }
];
function makeCtx(transactions, settings) {
  const cats = schema.seedData().categories;
  return asst.contextOf({
    db: {
      books: [{ id: 'bk_main', name: '默认账本', kind: 'expense' }],
      accounts: ACCOUNTS, categories: cats, transactions: transactions || [],
      settings: settings || {}
    },
    bookId: 'bk_main', today: TODAY, nowTime: '20:41'
  });
}
function tx(id, cents, note, extra) {
  return Object.assign({
    id, bookId: 'bk_main', type: 'expense', date: '2026-11-10', time: '12:00',
    amountCents: cents, categoryId: 'ca_food', accountId: 'ac_wechat',
    note: note || '', deleted: false, updatedAt: '2026-11-13T00:00:00Z'
  }, extra || {});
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

/* ============================== F6 / F6b ============================== */

section('F6/F6b：补问只认本字段，换账转新笔');

regCase('F6.1 补问分类时答「钱包」不被「钱」字劫持进金额分支', function () {
  const cx = makeCtx([]);
  const first = asst.respond('30', {}, cx);
  checkEq(first.reply.kind, 'preview', '先造草稿');
  const state = first.state;
  state.pending = { field: 'categoryId', itemIndex: 0, code: asst.E.AMBIGUOUS_CATEGORY, question: '选一个分类', options: [] };
  const out = asst.respond('钱包', state, cx);
  check(out.reply.code !== asst.E.NO_AMOUNT, '旧版 /^(金额|钱)/ 会劫持报 NO_AMOUNT');
  checkEq(out.reply.code, asst.E.AMBIGUOUS_CATEGORY, '应走分类分支报「没找到这个分类」');
});

regCase('F6.2 补问金额时纯数字只改金额', function () {
  const cx = makeCtx([]);
  const first = asst.respond('记一笔午饭', {}, cx);
  checkEq(first.state.pending.field, 'amount', '补问金额');
  const out = asst.respond('35', first.state, cx);
  checkEq(out.reply.kind, 'preview', '出预览');
  checkEq(out.reply.plan.items[0].amountCents, 3500, '¥35');
  checkEq(out.reply.plan.items[0].categoryId, 'ca_food', '分类仍是餐饮');
});

regCase('F6b 补金额时答「打车15」（不同分类+金额）→ 转新账', function () {
  const cx = makeCtx([]);
  const first = asst.respond('记一笔午饭', {}, cx);
  checkEq(first.state.pending.field, 'amount', '补问金额');
  const out = asst.respond('打车15', first.state, cx);
  checkEq(out.reply.kind, 'preview', '出预览');
  checkEq(out.reply.plan.items[0].amountCents, 1500, '新账 ¥15 而非吸收进午饭笔');
  checkEq(out.reply.plan.items[0].categoryId, 'ca_transport', '分类切到交通');
});

/* ============================== F54 ============================== */

section('F54：「记一笔」守卫不再要求先有金额');

regCase('F54.1 「帮我记一笔」「记一笔工资」进记账补问，不掉聊天', function () {
  const cx = makeCtx([]);
  for (const s of ['帮我记一笔', '记一笔工资']) {
    const out = asst.respond(s, {}, cx);
    check(out.reply.kind !== 'chat' && out.reply.kind !== 'hint', '「' + s + '」不得掉聊天/没听懂，实际 ' + out.reply.kind);
    checkEq(out.reply.kind, 'clarify', '「' + s + '」应补问金额');
    checkEq(out.reply.code, asst.E.NO_AMOUNT, '「' + s + '」补问码 NO_AMOUNT');
  }
});

/* ============================== F9 ============================== */

section('F9：上下文携带 insightsEnabled');

regCase('F9.1 默认 true，设置关闭后 false', function () {
  checkEq(makeCtx([]).insightsEnabled, true, '默认开');
  checkEq(makeCtx([], { insightsEnabled: false }).insightsEnabled, false, '设置关');
});

/* ============================== F18 / F19 ============================== */

section('F18/F19：软删同 id 与提交内复核');

regCase('F18.1 创建撞软删同 id：preflight 不报冲突，applyPlan 原位复活', function () {
  const cx = makeCtx([]);
  const parsed = asst.parseCreate('午饭15', cx);
  check(parsed.ok, 'parseCreate 应成功');
  const plan = parsed.plan;
  const collId = asst.idFor(plan.id, 0);
  const dead = tx(collId, 999, '旧尸', { deleted: true, deletedAt: '2026-11-12T00:00:00Z' });
  const cx2 = makeCtx([dead]);
  const pre = asst.preflight(plan, cx2);
  checkEq(pre.ok, true, '软删同 id 不报 CONFLICT_ID');
  const working = { transactions: [JSON.parse(JSON.stringify(dead))] };
  const applied = asst.applyPlan(plan, working, cx2);
  checkEq(applied.ok, true, 'applyPlan 成功');
  checkEq(working.transactions.length, 1, '原位复活不 push 重复 id');
  checkEq(working.transactions[0].deleted, false, '复活后 deleted=false');
  checkEq(working.transactions[0].amountCents, 1500, '金额是新账 ¥15');
});

regCase('F19.1 delete 在 commit 克隆内复核：目标已软删 → TARGET_MISSING', function () {
  const dead = tx('t_gone', 1500, '已删', { deleted: true });
  const cx = makeCtx([dead]);
  const plan = { id: 'pl_d', kind: 'delete', bookId: 'bk_main', items: [], edit: { ids: ['t_gone'], base: { updatedAt: dead.updatedAt } } };
  const working = { transactions: [JSON.parse(JSON.stringify(dead))] };
  const applied = asst.applyPlan(plan, working, cx);
  checkEq(applied.ok, false, '应拒绝');
  checkEq(applied.code, asst.E.TARGET_MISSING, 'TARGET_MISSING');
});

regCase('F19.2 update 在 commit 克隆内复核：updatedAt 漂移 → STALE', function () {
  const live = tx('t_live', 1500, '午饭', { updatedAt: '2026-11-13T09:00:00Z' });
  const cx = makeCtx([live]);
  const plan = { id: 'pl_u', kind: 'update', bookId: 'bk_main', items: [], edit: { ids: ['t_live'], base: { updatedAt: '2026-11-13T00:00:00Z' }, patch: { amountCents: 2000 } } };
  const working = { transactions: [JSON.parse(JSON.stringify(live))] };
  const applied = asst.applyPlan(plan, working, cx);
  checkEq(applied.ok, false, '应拒绝');
  checkEq(applied.code, asst.E.STALE, 'STALE');
  checkEq(working.transactions[0].amountCents, 1500, '不得照改');
});

/* ============================== F36 ============================== */

section('F36：转账筛选账户参与双边');

regCase('F36.1 「微信转账」只命中微信参与的那笔', function () {
  const cx = makeCtx([
    tx('t_w', 10000, '转现金', { type: 'transfer', categoryId: null, accountId: 'ac_wechat', toAccountId: 'ac_cash' }),
    tx('t_c', 20000, '转支付宝', { type: 'transfer', categoryId: null, accountId: 'ac_cash', toAccountId: 'ac_alipay' })
  ]);
  const f = asst.parseQuery('微信转账', cx, null).filter;
  checkEq(asst.queryTotals(cx, f).count, 1, '微信只参与 t_w');
});

regCase('F36.2 「现金转账」转入/转出都命中（双边）', function () {
  const cx = makeCtx([
    tx('t_w', 10000, '转现金', { type: 'transfer', categoryId: null, accountId: 'ac_wechat', toAccountId: 'ac_cash' }),
    tx('t_c', 20000, '转支付宝', { type: 'transfer', categoryId: null, accountId: 'ac_cash', toAccountId: 'ac_alipay' })
  ]);
  const f = asst.parseQuery('现金转账', cx, null).filter;
  checkEq(asst.queryTotals(cx, f).count, 2, '现金作为转入方(t_w)与转出方(t_c)都命中');
});

/* ============================== F20 ============================== */

section('F20：云端来源 source=remote');

regCase('F20.1 云端提案装配的 item/tx source=remote 且过 schema 校验', async function () {
  seedCompleteConfig();
  const cx = makeCtx([]);
  const res = await withFetch(function () {
    return Promise.resolve(envelope({ intent: 'create', items: [{ type: 'expense', amountCents: 3500, categoryId: 'ca_food', accountId: 'ac_wechat', date: TODAY, note: '午饭' }] }));
  }, function () {
    return llm.respondRemote('炒土鸡35', {}, cx);
  });
  checkEq(res.reply.kind, 'preview', '云端出预览');
  const item = res.reply.plan.items[0];
  checkEq(item.source, 'remote', 'item.source=remote');
  const txOut = asst.txOfItem(item, res.reply.plan, cx);
  checkEq(txOut.source, 'remote', '落库 tx.source=remote');
  const v = schema.validateTransaction(txOut, { today: TODAY });
  checkEq(v.ok, true, 'schema 接受 remote 来源，实际 ' + JSON.stringify(v.errors || []));
});

/* ============================== F43 ============================== */

section('F43：嵌词裸数字型号警告');

const NL_CTX = {
  today: TODAY, nowTime: '20:41', accounts: ACCOUNTS,
  categories: schema.seedData().categories, activeBookId: 'bk_main',
  defaults: { type: 'expense', accountId: 'ac_wechat', categoryId: null }
};
function bestOf(p) { return p.best || (p.candidates && p.candidates[0]) || {}; }
function warningsOf(p) {
  return (p.warnings || []).concat(bestOf(p).warnings || []);
}

regCase('F43.1 「苹果13手机壳」仍解析 13 元但产型号核对警告', function () {
  const p = nl.parse('苹果13手机壳', NL_CTX);
  checkEq(p.ok, true, '保守仍解析');
  checkEq(bestOf(p).amountCents, 1300, '¥13');
  check(warningsOf(p).some((w) => /型号/.test(w)), '应有型号警告，实际 ' + JSON.stringify(warningsOf(p)));
});

regCase('F43.2 空格隔开的正常金额不误报型号', function () {
  const p = nl.parse('盒马买水果 56', NL_CTX);
  checkEq(p.ok, true, '解析成功');
  check(!warningsOf(p).some((w) => /型号/.test(w)), '不得误报，实际 ' + JSON.stringify(warningsOf(p)));
});

/* ============================== F40 ============================== */

section('F40：洞察默认月按 cx.today');

regCase('F40.1 无月份词默认 cx.today 月（非真实今天）', function () {
  const p = insightQa.fromQuestion('预算还剩多少', { today: '2026-03-15' }, {});
  checkEq(p.month, '2026-03', '默认月应为 cx.today 月');
});

regCase('F40.2 「上个月」按 cx.today 推', function () {
  const p = insightQa.fromQuestion('上个月预算还剩多少', { today: '2026-03-15' }, {});
  checkEq(p.month, '2026-02', '上月=2026-02');
});

/* ============================== 跑 ============================== */

(async function run() {
  let lastSection = '';
  for (const [sec, name, fn] of CASES) {
    if (sec !== lastSection) { console.log('\n[' + sec + ']'); lastSection = sec; }
    try {
      await fn();
      passCount += 1;
      console.log('  [PASS] ' + name);
    } catch (error) {
      failCount += 1;
      console.log('  [FAIL] ' + name + '\n         -> ' + (error && error.message));
    }
  }
  console.log('\n  通过 ' + passCount + ' / 失败 ' + failCount);
  console.log(failCount ? '  总结论：存在 FAIL' : '  总结论：全部 PASS');
  process.exit(failCount ? 1 : 0);
})();