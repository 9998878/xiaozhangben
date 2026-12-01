'use strict';
/*
 * tests/assistant-caliber.test.js
 * 2.44.9 批次 B 回归（AI 助手深度调研 F39/F3/F53/F51）：
 *   F39 「不计收支」口径统一——queryTotals 与统计页/洞察同口径过滤 excludeStats；
 *       findTargets 不过滤（不计收支的账仍能改能删）。
 *   F3  控制词全锚定 + 复合句「算了，记午饭35」直接解析新账，不再吞尾巴。
 *   F53 nl 警告接通——「充话费100送20」多金额警告上屏，预览卡不再零提示。
 *   F51 聊天出口拒裸 JSON——模型误返 plan JSON 时不上屏，回落本地。
 *
 * 运行：node tests/assistant-caliber.test.js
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
const schema = sandbox.XZB.Core.schema;
const llm = asst.llm;
if (!asst || !schema) { throw new Error('核心模块未就绪'); }

const TODAY = '2026-11-13';
const ACCOUNTS = [{ id: 'ac_wechat', name: '微信', type: 'wechat', archived: false }];
function makeCtx(transactions) {
  const cats = schema.seedData().categories;
  return asst.contextOf({
    db: { books: [{ id: 'bk_main', name: '默认账本', kind: 'expense' }], accounts: ACCOUNTS, categories: cats, transactions: transactions || [] },
    bookId: 'bk_main', today: TODAY, nowTime: '20:41'
  });
}
function tx(id, cents, note, excludeStats) {
  return { id, bookId: 'bk_main', type: 'expense', date: '2026-11-10', time: '12:00', amountCents: cents, categoryId: 'ca_food', accountId: 'ac_wechat', note: note || '', deleted: false, excludeStats: excludeStats === true, updatedAt: '2026-11-13T00:00:00Z' };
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
function envelope(contentStr) {
  return { status: 200, text() { return Promise.resolve(JSON.stringify({ choices: [{ message: { content: contentStr }, finish_reason: 'stop' }] })); } };
}

/* ============================== F39：不计收支口径 ============================== */

section('F39：「不计收支」口径统一');

regCase('F39.1 查询合计排除 excludeStats：¥500(不计)+¥50 → 答 ¥50', function () {
  const cx = makeCtx([tx('t_ex', 50000, '报销', true), tx('t_ok', 5000, '午饭', false)]);
  const out = asst.respond('这个月花了多少', {}, cx);
  checkEq(out.reply.kind, 'query', '查询');
  checkEq(out.reply.totals.expenseCents, 5000, '只算计入收支的 ¥50');
  checkEq(out.reply.totals.count, 1, '命中 1 笔');
});

regCase('F39.2 queryTotals 直接口径与 sumWindow 一致', function () {
  const cx = makeCtx([tx('t_ex', 50000, '报销', true), tx('t_ok', 5000, '午饭', false)]);
  const f = asst.parseQuery('这个月花了多少', cx, null).filter;
  const totals = asst.queryTotals(cx, f);
  checkEq(totals.expenseCents, 5000, '排除不计收支');
});

regCase('F39.3 findTargets 不过滤 excludeStats：不计收支的账仍能定位修改', function () {
  const cx = makeCtx([tx('t_ex', 50000, '午饭', true)]);
  const r = asst.findTargets('把午饭那笔改成60', cx, {});
  checkEq(r.ok, true, '应定位到不计收支的账');
  checkEq(r.matches[0].id, 't_ex', '命中不计收支笔');
});

/* ============================== F3：控制词锚定 + 复合句 ============================== */

section('F3：控制词全锚定，复合句新账不蒸发');

regCase('F3.1 有草稿时「算了，记午饭35」→ 解析新账 ¥35，不是「不记了」', function () {
  const cx = makeCtx([]);
  const first = asst.respond('午饭28', {}, cx);
  checkEq(first.reply.kind, 'preview', '先造草稿');
  const out = asst.respond('算了，记午饭35', first.state, cx);
  checkEq(out.reply.kind, 'preview', '应出新账预览');
  checkEq(out.reply.plan.items[0].amountCents, 3500, '新账 ¥35');
});

regCase('F3.2 有草稿时「继续记一笔午饭35」→ 新账 ¥35（旧版端回旧草稿）', function () {
  const cx = makeCtx([]);
  const first = asst.respond('午饭28', {}, cx);
  const out = asst.respond('继续记一笔午饭35', first.state, cx);
  checkEq(out.reply.kind, 'preview', '应出新账预览');
  checkEq(out.reply.plan.items[0].amountCents, 3500, '新账 ¥35');
});

regCase('F3.3 纯「算了」仍取消草稿（不回归）', function () {
  const cx = makeCtx([]);
  const first = asst.respond('午饭28', {}, cx);
  const out = asst.respond('算了', first.state, cx);
  checkEq(out.reply.kind, 'hint', '取消提示');
  check(out.reply.text.indexOf('不记') >= 0, '取消文案');
  check(!out.state.draft, '草稿已清');
});

regCase('F3.4 冲突气泡「放弃并重新解析」按钮仍认（全锚定不回归）', function () {
  const cx = makeCtx([]);
  const first = asst.respond('午饭28', {}, cx);
  const conflict = asst.respond('打车15', first.state, cx);
  checkEq(conflict.reply.kind, 'conflict', '新句触发冲突气泡');
  const dropped = asst.respond('放弃并重新解析', conflict.state, cx);
  checkEq(dropped.reply.kind, 'preview', '放弃后重解析新句');
  checkEq(dropped.reply.plan.items[0].amountCents, 1500, '重解析打车 ¥15');
});

/* ============================== F53：nl 警告接通 ============================== */

section('F53：nl 警告与置信度接通预览卡');

regCase('F53.1 「充话费100送20」多金额警告上屏（旧版 warnings 全空）', function () {
  const out = asst.respond('充话费100送20', {}, makeCtx([]));
  checkEq(out.reply.kind, 'preview', '预览');
  const warns = out.reply.warnings || [];
  check(warns.some(function (w) { return w.indexOf('多个金额') >= 0; }), '应含多金额警告：' + JSON.stringify(warns));
});

regCase('F53.2 预览行携带 warnings 字段供界面渲染', function () {
  const out = asst.respond('充话费100送20', {}, makeCtx([]));
  const row = out.reply.rows && out.reply.rows[0];
  check(row && Array.isArray(row.warnings) && row.warnings.length > 0, '行级 warnings 非空');
});

regCase('F53.3 干净单金额句不误报警告', function () {
  const out = asst.respond('午饭35', {}, makeCtx([]));
  const warns = out.reply.warnings || [];
  check(!warns.some(function (w) { return w.indexOf('多个金额') >= 0; }), '单金额不应有多金额警告');
});

/* ============================== F51：聊天出口拒裸 JSON ============================== */

section('F51：聊天出口不得展示裸 JSON');

regCase('F51.1 模型误返 plan JSON → 不上屏，回落本地', async function () {
  seedCompleteConfig();
  const cx = makeCtx([]);
  const res = await withFetch(function () {
    return Promise.resolve(envelope(JSON.stringify({ intent: 'need_clarify', clarify: { question: '这是支出还是收入？', options: [] } })));
  }, function () {
    return llm.respondRemote('你好呀', {}, cx);
  });
  check(res && res.reply, '应有回复');
  check(!(res.reply.kind === 'chat' && String(res.reply.text).charAt(0) === '{'), '不得把裸 JSON 当聊天上屏');
  check(String(res.reply.text).indexOf('"intent"') < 0, '回复不得含 JSON 原文');
});

regCase('F51.2 正常聊天文本仍上屏（不回归）', async function () {
  seedCompleteConfig();
  const cx = makeCtx([]);
  const res = await withFetch(function () {
    return Promise.resolve(envelope('你好呀，今天过得怎么样？'));
  }, function () {
    return llm.respondRemote('你好呀', {}, cx);
  });
  checkEq(res.reply.kind, 'chat', '正常聊天');
  check(res.reply.text.indexOf('你好') >= 0, '聊天文本上屏');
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