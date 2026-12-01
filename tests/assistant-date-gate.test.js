'use strict';
/*
 * tests/assistant-date-gate.test.js
 * 2.44.9 批次 A 回归（AI 助手深度调研 F52/F34/F45/F25）：
 *   F52 日期数字不得被当金额——「改成3号」改日期不改金额；「删除15号那笔」按日期定位；
 *       parseCents 裸兜底移除后裸数字「35」仍认、日期「3号」拒绝。
 *   F34 金额边界——「不超过100」是上界不是等值；「不少于100」是下界；无单位区间「100到200」认得。
 *   F45 日期词表统一——resolveRange 委托 nl：明天/后天/周X/上周X/下周X/下周/下个月；
 *       没说时间词的查询明示「按本月统计」。
 *   F25 云端 patch 非法日期明确报错，不再静默丢弃回落成金额修改。
 *
 * 运行：node tests/assistant-date-gate.test.js
 * 加载方式与 assistant-core-logic.test.js 一致：node vm 沙箱执行 index.html 内联核心块
 * + nl.js + core-assistant.js + insight-qa.js，localStorage/fetch 桩，不依赖真实网络。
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
  localStorage: ls,
  navigator: { onLine: true }
};
sandbox.global = sandbox;
vm.createContext(sandbox);

function findInlineBlock(marker) {
  const re = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(INDEX_HTML))) {
    if (m[1].indexOf(marker) >= 0) { return m[1]; }
  }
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
const llm = asst.llm;
if (!asst || !nl || !schema) { throw new Error('核心模块未就绪'); }

const TODAY = '2026-11-13'; /* 周五，与调研探针同基准 */
const ACCOUNTS = [
  { id: 'ac_cash', name: '现金', type: 'cash', archived: false },
  { id: 'ac_wechat', name: '微信', type: 'wechat', archived: false }
];
function makeCtx(transactions) {
  const cats = schema.seedData().categories;
  return asst.contextOf({
    db: { books: [{ id: 'bk_main', name: '默认账本', kind: 'expense' }], accounts: ACCOUNTS, categories: cats, transactions: transactions || [] },
    bookId: 'bk_main', today: TODAY, nowTime: '20:41'
  });
}
function tx(id, date, cents, categoryId, note) {
  return { id, bookId: 'bk_main', type: 'expense', date, time: '12:00', amountCents: cents, categoryId, accountId: 'ac_wechat', note: note || '', deleted: false, updatedAt: '2026-11-13T00:00:00Z' };
}

async function withFetch(stub, fn) {
  const prev = sandbox.fetch;
  sandbox.fetch = stub;
  try { return await fn(); } finally { sandbox.fetch = prev; }
}
function seedCompleteConfig() {
  ls.removeItem('xzb.ai.v1');
  const r1 = llm.setConfig({ baseURL: 'https://api.example.com/v1', model: 'gpt-4o-mini', key: 'sk-test-1234567890' });
  const r2 = llm.setConfig({ enabled: true });
  const r3 = llm.setConfig({ noticeAt: Date.now() });
  if (!(r1 && r1.ok) || !(r2 && r2.ok) || !(r3 && r3.ok)) { throw new Error('预置配置写入失败'); }
}
function planEnvelope(proposal) {
  return {
    status: 200,
    text() { return Promise.resolve(JSON.stringify({ choices: [{ message: { content: JSON.stringify(proposal) }, finish_reason: 'stop' }] })); }
  };
}

/* ============================== F52：日期数字不得当金额 ============================== */

section('F52：日期数字不得被当金额（改错账/删错目标）');

const TX_DAY15 = tx('tx_day15', '2026-11-15', 3500, 'ca_food', '午饭');
const TX_AMT15 = tx('tx_amt15', '2026-11-10', 1500, 'ca_transport', '打车');

regCase('F52.1 parseCents 裸兜底已删：「3号」拒绝、「35」仍认', function () {
  checkEq(nl.parseAmount('3号').ok, false, '3号 不得解析成金额');
  checkEq(nl.parseAmount('15号').ok, false, '15号 不得解析成金额');
  checkEq(nl.parseAmount('35').ok, true, '裸数字 35 仍认');
  checkEq(nl.parseAmount('35').cents, 3500, '35 → 3500 分');
});

regCase('F52.2 「把打车那笔改成3号」→ 改日期，不得产出 amountCents', function () {
  const cx = makeCtx([TX_AMT15]);
  const r = asst.buildUpdatePlan('把打车那笔改成3号', TX_AMT15, cx);
  checkEq(r.ok, true, '应成功');
  checkEq(r.plan.edit.patch.date, '2026-11-03', '应改到 3 号');
  check(!('amountCents' in r.plan.edit.patch), '不得带金额修改');
});

regCase('F52.3 「改成15号」→ 日期 15，不是 ¥15', function () {
  const cx = makeCtx([TX_AMT15]);
  const r = asst.buildUpdatePlan('把打车那笔改成15号', TX_AMT15, cx);
  checkEq(r.ok, true, '应成功');
  checkEq(r.plan.edit.patch.date, '2026-11-15', '日期 15');
  check(!('amountCents' in r.plan.edit.patch), '不得带金额修改');
});

regCase('F52.4 「改成明天」→ 日期明天（旧版「没听出要改哪个字段」）', function () {
  const cx = makeCtx([TX_AMT15]);
  const r = asst.buildUpdatePlan('把打车那笔改成明天', TX_AMT15, cx);
  checkEq(r.ok, true, '应成功');
  checkEq(r.plan.edit.patch.date, '2026-11-14', '明天');
});

regCase('F52.5 「改成32号」非法日期 → 明确报日期错', function () {
  const cx = makeCtx([TX_AMT15]);
  const r = asst.buildUpdatePlan('把打车那笔改成32号', TX_AMT15, cx);
  checkEq(r.ok, false, '应失败');
  checkEq(r.code, 'E_AS_DATE', '日期错误码');
});

regCase('F52.6 「删除15号那笔」命中 15 日的账，不是 ¥15 的账', function () {
  const cx = makeCtx([TX_DAY15, TX_AMT15]);
  const r = asst.findTargets('删除15号那笔', cx, {});
  checkEq(r.ok, true, '应定位成功');
  checkEq(r.matches.length, 1, '唯一命中');
  checkEq(r.matches[0].id, 'tx_day15', '命中 15 日那笔');
});

regCase('F52.7 正常金额修改不回归：「把打车那笔改成30」→ ¥30', function () {
  const cx = makeCtx([TX_AMT15]);
  const r = asst.buildUpdatePlan('把打车那笔改成30', TX_AMT15, cx);
  checkEq(r.ok, true, '应成功');
  checkEq(r.plan.edit.patch.amountCents, 3000, '金额 30');
});

regCase('F52.8 裸数字记账不回归：「充话费100」→ ¥100 预览', function () {
  const out = asst.respond('充话费100', {}, makeCtx([]));
  checkEq(out.reply.kind, 'preview', '预览');
  checkEq(out.reply.plan.items[0].amountCents, 10000, '金额 100');
});

/* ============================== F34：金额边界 ============================== */

section('F34：金额边界（不超过/不少于/无单位区间）');

regCase('F34.1 「不超过100」→ 上界 100，下界 0（旧版 min=max 等值）', function () {
  const f = asst.parseQuery('不超过100的支出', makeCtx([]), null).filter;
  checkEq(f.minCents, 0, '下界');
  checkEq(f.maxCents, 10000, '上界');
});

regCase('F34.2 「不少于100」→ 下界 100，上界 0（不被「少于」污染）', function () {
  const f = asst.parseQuery('不少于100的支出', makeCtx([]), null).filter;
  checkEq(f.minCents, 10000, '下界');
  checkEq(f.maxCents, 0, '上界');
});

regCase('F34.3 「至少100」→ 下界 100', function () {
  const f = asst.parseQuery('至少100的支出', makeCtx([]), null).filter;
  checkEq(f.minCents, 10000, '下界');
  checkEq(f.maxCents, 0, '上界');
});

regCase('F34.4 无单位区间「100到200的支出」→ 100~200，且归 query', function () {
  checkEq(asst.detectIntent('100到200的支出'), 'query', '意图归查询');
  const f = asst.parseQuery('100到200的支出', makeCtx([]), null).filter;
  checkEq(f.minCents, 10000, '下界');
  checkEq(f.maxCents, 20000, '上界');
});

regCase('F34.5 日期语境不误判区间：「3到5号」不是金额 3~5', function () {
  const f = asst.parseQuery('3到5号的支出', makeCtx([]), null).filter;
  checkEq(f.minCents, 0, '不得设金额下界');
  checkEq(f.maxCents, 0, '不得设金额上界');
});

regCase('F34.6 端到端「不超过100的支出」：¥50/¥100/¥200 → 命中 2 笔 ¥150', function () {
  const cx = makeCtx([tx('t50', '2026-11-05', 5000, 'ca_food', '午饭'), tx('t100', '2026-11-06', 10000, 'ca_food', '午饭'), tx('t200', '2026-11-07', 20000, 'ca_food', '午饭')]);
  const out = asst.respond('不超过100的支出', {}, cx);
  checkEq(out.reply.kind, 'query', '查询');
  checkEq(out.reply.totals.count, 2, '命中 2 笔');
  checkEq(out.reply.totals.expenseCents, 15000, '合计 ¥150');
});

/* ============================== F45：日期词表统一 ============================== */

section('F45：resolveRange 委托 nl 日期引擎');

function rangeOf(text) { return asst.resolveRange(text, makeCtx([])); }

regCase('F45.1 明天/后天/大后天 → 单日', function () {
  checkEq(rangeOf('明天').from, '2026-11-14', '明天');
  checkEq(rangeOf('后天').from, '2026-11-15', '后天');
  checkEq(rangeOf('大后天').from, '2026-11-16', '大后天');
});

regCase('F45.2 上周三 → 单日（旧版被「上周」吞成整周）', function () {
  const r = rangeOf('上周三花了多少');
  checkEq(r.from, '2026-11-04', '上周三');
  checkEq(r.to, '2026-11-04', '单日');
});

regCase('F45.3 下周三 → 单日', function () {
  const r = rangeOf('下周三花了多少');
  checkEq(r.from, '2026-11-18', '下周三');
  checkEq(r.to, '2026-11-18', '单日');
});

regCase('F45.4 下周 → 整周范围；下个月 → 整月', function () {
  const w = rangeOf('下周花了多少');
  checkEq(w.from, '2026-11-16', '下周起点');
  checkEq(w.to, '2026-11-22', '下周末点');
  const m = rangeOf('下个月花了多少');
  checkEq(m.from, '2026-12-01', '下月起点');
  checkEq(m.to, '2026-12-31', '下月终点');
});

regCase('F45.5 范围词不回归：上周/本月/上上周/周末', function () {
  checkEq(rangeOf('上周花了多少').from, '2026-11-02', '上周起点');
  checkEq(rangeOf('本月花了多少').from, '2026-11-01', '本月起点');
  checkEq(rangeOf('上上周花了多少').from, '2026-10-26', '上上周起点');
  checkEq(rangeOf('这周末花了多少').from, '2026-11-14', '本周六');
});

regCase('F45.6 没说时间词的查询明示「按本月统计」', function () {
  const out = asst.respond('花了多少', {}, makeCtx([]));
  checkEq(out.reply.kind, 'query', '查询');
  check(out.reply.text.indexOf('按本月统计') >= 0, '应明示按本月统计：' + out.reply.text);
});

regCase('F45.7 创建路径明天不回归：「明天打车35」日期明天', function () {
  const out = asst.respond('明天打车35', {}, makeCtx([]));
  checkEq(out.reply.kind, 'preview', '预览');
  checkEq(out.reply.plan.items[0].date, '2026-11-14', '明天');
});

/* ============================== F25：云端非法日期 ============================== */

section('F25：云端 patch 非法日期明确报错');

regCase('F25.1 云端 update 带非法日期 → E_AS_DATE，不静默回落成金额修改', async function () {
  seedCompleteConfig();
  const cx = makeCtx([TX_AMT15]);
  const res = await withFetch(function () {
    return Promise.resolve(planEnvelope({ intent: 'update', edit: { targetHint: '打车', patch: { date: '2026-02-30' } } }));
  }, function () {
    return llm.respondRemote('把打车那笔改成2月30号', {}, cx);
  });
  checkEq(res.reply.kind, 'clarify', '应追问/报错而非预览');
  checkEq(res.reply.code, 'E_AS_DATE', '日期错误码');
});

regCase('F25.2 云端空 patch 回落本地：「改成3号」本地改日期不改金额', async function () {
  seedCompleteConfig();
  const cx = makeCtx([TX_AMT15]);
  const res = await withFetch(function () {
    return Promise.resolve(planEnvelope({ intent: 'update', edit: { targetHint: '打车', patch: {} } }));
  }, function () {
    return llm.respondRemote('把打车那笔改成3号', {}, cx);
  });
  checkEq(res.reply.kind, 'preview', '应出修改预览');
  checkEq(res.reply.plan.edit.patch.date, '2026-11-03', '改到 3 号');
  check(!('amountCents' in res.reply.plan.edit.patch), '不得带金额修改');
});

/* ============================== 主流程 ============================== */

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