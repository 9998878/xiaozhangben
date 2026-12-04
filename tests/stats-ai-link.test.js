'use strict';
/*
 * tests/stats-ai-link.test.js
 * 2.44.10 统计页→助手联动行为级回归：
 *   1.x 结构问句/疑问句不再掉进记账分支（旧版把年份 2026 当金额产 ¥2026 草稿）；
 *   2.x insight-qa 新增 structure 类型：本地算总额+分类占比+最大三笔；
 *   3.x respond 端到端：统计页预填问句拿到 insight 回复而不是记账预览；
 *   4.x 记账句路由不回归（无问号照常 create）。
 *   5.x 展开层与情境预填守卫（2.44.10 验收补漏）。
 * 运行：node tests/stats-ai-link.test.js
 * 加载方式与 assistant-batch-c.test.js 一致。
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
const schema = sandbox.XZB.Core.schema;
const insightQa = sandbox.XZB.Core.insightqa;
if (!asst || !schema || !insightQa) { throw new Error('核心模块未就绪'); }

const TODAY = '2026-12-02';
const ACCOUNTS = [
  { id: 'ac_wechat', name: '微信', type: 'wechat', archived: false },
  { id: 'ac_cash', name: '现金', type: 'cash', archived: false }
];
function makeCtx(transactions) {
  const cats = schema.seedData().categories;
  return asst.contextOf({
    db: {
      books: [{ id: 'bk_main', name: '默认账本', kind: 'expense' }],
      accounts: ACCOUNTS, categories: cats, transactions: transactions || [],
      settings: {}
    },
    bookId: 'bk_main', today: TODAY, nowTime: '20:41'
  });
}
function tx(id, cents, cat, date, note) {
  return {
    id, bookId: 'bk_main', type: 'expense', date: date || '2026-12-01', time: '12:00',
    amountCents: cents, categoryId: cat || 'ca_food', accountId: 'ac_wechat',
    note: note || '', deleted: false, updatedAt: '2026-12-02T00:00:00+08:00'
  };
}
const SEED = [
  tx('t1', 4225, 'ca_food', '2026-12-01', '房租'),
  tx('t2', 4088, 'ca_food', '2026-12-01', '电影'),
  tx('t3', 3951, 'ca_traffic', '2026-12-01', '超市'),
  tx('t4', 1200, 'ca_traffic', '2026-11-01', '打车')
];

section('1 意图路由：问句不进记账');
regCase('1.1 结构问句归 insight（旧版误归 create 产 ¥2026 草稿）', function () {
  checkEq(asst.detectIntent('2026年12月的支出结构是什么样的？'), 'insight', '结构问句意图');
});
regCase('1.2 带问号的含数字句兜底归 insight，不产记账草稿', function () {
  checkEq(asst.detectIntent('午饭 35？'), 'insight', '疑问句守卫');
});
regCase('1.3 为什么问句仍归 insight', function () {
  checkEq(asst.detectIntent('为什么2026年12月支出比上月增加了？'), 'insight', '为什么意图');
});
regCase('1.4 无问号记账句不回归', function () {
  checkEq(asst.detectIntent('午饭 35'), 'create', '记账意图');
  checkEq(asst.detectIntent('记一笔 打车 18'), 'create', '记一笔意图');
});
regCase('1.5 带问号的改账/删账仍走各自分支', function () {
  checkEq(asst.detectIntent('把打车那笔改成3号？'), 'update', '改账意图');
  checkEq(asst.detectIntent('删掉打车那笔？'), 'delete', '删账意图');
});
regCase('1.6 显式记账句带问号不被疑问守卫误伤', function () {
  checkEq(asst.detectIntent('记一笔 打车 18？'), 'create', '显式记账意图');
});

section('2 insight-qa structure 类型');
regCase('2.1 fromQuestion 识别结构问句并带月份', function () {
  const p = insightQa.fromQuestion('2026年12月的支出结构是什么样的？', makeCtx(SEED), {});
  check(p && p.type === 'structure', 'type=structure');
  checkEq(p.month, '2026-12', '月份来自问句');
});
regCase('2.2 build 本地答：总额+占比+笔数，口径声明齐全', function () {
  const p = insightQa.fromQuestion('2026年12月的支出结构是什么样的？', makeCtx(SEED), {});
  const r = insightQa.build(p, makeCtx(SEED));
  check(r.ok === true, 'build ok');
  checkEq(r.reply.type, 'structure', 'reply.type');
  check(r.reply.text.indexOf('¥122.64') >= 0, '总额 4225+4088+3951=12264 分');
  check(r.reply.text.indexOf('%') >= 0, '含占比');
  check(r.reply.metrics.length >= 2, 'metrics 两格');
  check(r.reply.rows.length === 3, '最大三笔证据');
  check(r.reply.assumption.indexOf('口径') === 0, '口径声明');
});
regCase('2.3 空账本结构问句回不足而不是报错', function () {
  const cx = makeCtx([]);
  const p = insightQa.fromQuestion('2026年12月的支出结构是什么样的？', cx, {});
  const r = insightQa.build(p, cx);
  check(r.ok === false, 'ok=false');
  check(r.message.indexOf('还没有支出记录') >= 0, '不足文案');
});

section('3 respond 端到端：预填问句拿到洞察而不是记账预览');
regCase('3.1 结构问句 respond 回 insight，无 draft/preview', function () {
  const cx = makeCtx(SEED);
  const out = asst.respond('2026年12月的支出结构是什么样的？', asst.initialState(), cx);
  checkEq(out.reply.kind, 'insight', 'reply.kind');
  check(!out.state.draft, '不产草稿');
  check(out.reply.text.indexOf('分类') >= 0, '回答谈分类分布');
});
regCase('3.2 为什么问句 respond 回 insight（环比本地答）', function () {
  const cx = makeCtx(SEED);
  const out = asst.respond('为什么2026年12月支出比上月增加了？', asst.initialState(), cx);
  checkEq(out.reply.kind, 'insight', 'reply.kind');
  check(!out.state.draft, '不产草稿');
});

section('4 源码锁：联动兜底不被回退');
const ASSISTANT_JS = fs.readFileSync(path.join(ROOT, 'js/screens/assistant.js'), 'utf8');
const STATS_JS = fs.readFileSync(path.join(ROOT, 'js/screens/stats.js'), 'utf8');
const REPORT_JS = fs.readFileSync(path.join(ROOT, 'js/screens/report.js'), 'utf8');
const CHARTS_JS = fs.readFileSync(path.join(ROOT, 'js/modules/charts.js'), 'utf8');
regCase('4.1 dispatch 洞察问句直走本地，不绕云端', function () {
  check(ASSISTANT_JS.indexOf("var insightLocal = as.detectIntent(raw) === 'insight';") >= 0, 'insightLocal 判定在');
  check(ASSISTANT_JS.indexOf('!opts.local && !insightLocal && readyNow()') >= 0, '远端分支排除洞察');
});
regCase('4.2 云端解读失败自动回落本地落档', function () {
  check(STATS_JS.indexOf('已改用本地解读') >= 0, '回落告知文案在');
  const seg = STATS_JS.slice(STATS_JS.indexOf('function settleReport('), STATS_JS.indexOf('function aiFailureShort('));
  check(seg.indexOf('archiveLocalReport(report, null);') >= 0, '失败分支落本地档');
  check(seg.indexOf("reason === 'empty'") >= 0, '无数据仍走报错');
  check(STATS_JS.indexOf("if (rec.source !== 'ai' ||") >= 0, '本地报告保留重新生成入口');
});
regCase('4.3 概览行即带环比与笔数（2.44.11 结构卡回归主导）', function () {
  check(STATS_JS.indexOf("card.className += ' is-expanded'") >= 0, '展开态类名已接线');
  check(INDEX_HTML.indexOf('.s-insights-structure .s-insights-legend__mom { display: block;') >= 0, '概览显示环比');
  check(INDEX_HTML.indexOf('.s-insights-structure .s-insights-legend__count { display: block;') >= 0, '概览显示笔数');
});
regCase('4.4 情境预填不覆盖输入草稿或未确认 draft/pending', function () {
  check(ASSISTANT_JS.indexOf("input.value = session.inputText || '';") >= 0, '重绘恢复输入草稿');
  check(ASSISTANT_JS.indexOf('var hasUnconfirmed = session.core && (session.core.draft || session.core.pending);') >= 0, '未确认态守卫');
  check(ASSISTANT_JS.indexOf("ctx.params.q && !input.value.trim() && !hasUnconfirmed") >= 0, '预填同时避开输入与未确认态');
});
regCase('4.5 报告详情使用正式 SVG 图标 API', function () {
  check(REPORT_JS.indexOf("typeof icons.node === 'function'") >= 0, '使用 icons.node');
  check(REPORT_JS.indexOf('icons.create(') < 0, '不再调用不存在的 icons.create');
});
regCase('4.6 结构卡 2.44.11：折叠前5+其他同环图口径，展开全量降序，摘要扁条置顶', function () {
  check(STATS_JS.indexOf('S.rankOpen ? cats.length : RULES.RANK_FOLDED') >= 0, '折叠/展开清单口径');
  check(STATS_JS.indexOf('height: 196') >= 0, '环图恢复 196px');
  check(STATS_JS.indexOf('s-insights-summary--strip') >= 0, '摘要扁条类名');
  const fn = STATS_JS.slice(STATS_JS.indexOf('function paintCards('), STATS_JS.indexOf('function paint('));
  check(fn.indexOf('summaryCard(report)') < fn.indexOf('structureCard(report)'), '摘要在结构卡前');
  check(fn.indexOf('structureCard(report)') < fn.indexOf('buildTrendCard(report)'), '结构卡在趋势前');
  check(fn.indexOf('buildTrendCard(report)') < fn.indexOf('coreCard(report)'), '核心结论移到趋势后');
  check(INDEX_HTML.indexOf('.s-insights-structure__body { flex-direction: column;') >= 0, '结构卡垂直布局');
});
regCase('4.7 排行两行左右对齐（2.44.13）：名↔金额、环比↔占比·笔数，其他行单行', function () {
  check(STATS_JS.indexOf('s-insights-legend__side') >= 0, '右列容器已接线');
  check(STATS_JS.indexOf('s-insights-legend__sub') >= 0, '第二行占比·笔数已接线');
  check(INDEX_HTML.indexOf('.s-insights-structure .s-insights-legend__main { flex-direction: column;') >= 0, '左列两行竖排');
  check(INDEX_HTML.indexOf('.s-insights-structure .s-insights-legend__side { display: flex; flex-direction: column;') >= 0, '右列两行竖排');
  check(INDEX_HTML.indexOf('.s-insights-structure .s-insights-legend__row.is-folded .s-insights-legend__side { flex-direction: row;') >= 0, '其他汇总行单行');
  check(REPORT_JS.indexOf("row.className += ' is-folded'") >= 0, '报告快照行单行对齐');
});
regCase('4.8 趋势卡重做（2.44.14）：粒度写窗口、形状含义短文案、均值虚线、读数行下钻', function () {
  check(STATS_JS.indexOf("'按日 · '") >= 0 && STATS_JS.indexOf("'按月 · 近12月'") >= 0, '粒度 tab 写明窗口');
  check(STATS_JS.indexOf('折线看节奏') >= 0 && STATS_JS.indexOf('柱状比大小') >= 0, '形状含义一句话');
  check(STATS_JS.indexOf("' · 虚线＝'") >= 0, '均值虚线说明');
  check(STATS_JS.indexOf('s-stats-trend__kind') >= 0, '收/支系列下拉');
  check(STATS_JS.indexOf('s-stats-trend__read') >= 0 && STATS_JS.indexOf('s-stats-trend__readlink') >= 0, '点按读数行＋下钻链接');
  check(STATS_JS.indexOf("'#/ledger?date='") >= 0, '按日下钻明细页当天');
  check(STATS_JS.indexOf("'#/stats?m='") >= 0, '按月下钻该月统计');
  check(STATS_JS.indexOf('valueOnPick: true') >= 0 && STATS_JS.indexOf("dots: 'all'") >= 0, '仅选中柱标值＋全点空心');
  check(CHARTS_JS.indexOf('opts.avg && finite(opts.avg.value) >= 0') >= 0, 'charts 均值虚线 additive');
  check(CHARTS_JS.indexOf('opts.valueOnPick === true') >= 0, 'charts 仅选中标值 additive');
  check(INDEX_HTML.indexOf('.s-stats-trend__read {') >= 0 && INDEX_HTML.indexOf('.s-stats-trend__cap {') >= 0, '读数行/含义小字样式');
  check(STATS_JS.indexOf("var opts = { from: month + '-01', to: to, granularity: 'month' };") >= 0, '按日窗口显式月窗（修 monthRange 落空旧 bug）');
  check(STATS_JS.indexOf('showMarkers: false') >= 0, '折线不画峰值标记保持图面干净');
});

(async function run() {
  let lastSection = '';
  for (const [sec, name, fn] of CASES) {
    if (sec !== lastSection) { console.log('\n[' + sec + ']'); lastSection = sec; }
    try {
      await fn();
      passCount += 1;
      console.log('  [PASS] ' + name);
    } catch (e) {
      failCount += 1;
      console.log('  [FAIL] ' + name + '\n         -> ' + (e && e.message));
    }
  }
  console.log('\n  通过 ' + passCount + ' / 失败 ' + failCount);
  console.log(failCount ? '  总结论：存在 FAIL' : '  总结论：全部 PASS');
  process.exit(failCount ? 1 : 0);
})();