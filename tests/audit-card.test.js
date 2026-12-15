'use strict';
/*
 * tests/audit-card.test.js —— 「账单体检」UI 退场锁（2.44.12）
 *
 * 2.39.0~2.44.11 本文件锁体检卡的渲染控制流；2.44.12 用户判定体检发现
 * （疑似重复/断档/突增/离群）误报多、价值低，统计页卡片与报告详情段整体退场。
 * 现改为反向锁：UI 不得复活；v3.0（D13）起统计页生成报告时不再跑 audit、
 * 报告存档不再带 audit 字段（旧存档字段仍兼容不读），stats DEPS 断开 audit；
 * audit.js 文件 / ROWS 条目 / 声明标签 / 预缓存保留，待 v3.1 整删。
 * 算法本身的行为级用例仍在 tests/audit.test.js。
 * 运行：node tests/audit-card.test.js（scripts/test.js 自动收集）。只读业务代码。
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
let passCount = 0;
let failCount = 0;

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

function check(cond, label) {
  if (!cond) { throw new Error(label); }
}

function checkEq(actual, expected, label) {
  if (actual !== expected) { throw new Error(label + '：期望 ' + JSON.stringify(expected) + '，实际 ' + JSON.stringify(actual)); }
}

const STATS_JS = fs.readFileSync(path.join(ROOT, 'js', 'screens', 'stats.js'), 'utf8');
const REPORT_JS = fs.readFileSync(path.join(ROOT, 'js', 'screens', 'report.js'), 'utf8');
const INDEX_HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const SW_JS = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');

console.log('\n===== 用例 1：体检 UI 退场（统计页 + 报告详情） =====');

test('1.1 stats.js 不再含体检卡代码（auditCard / openAuditRows / AUDIT_ICONS / 账单体检文案）', function () {
  check(STATS_JS.indexOf('function auditCard(') < 0, 'auditCard 函数复活');
  check(STATS_JS.indexOf('function openAuditRows(') < 0, 'openAuditRows 复活');
  check(STATS_JS.indexOf('AUDIT_ICONS') < 0, 'AUDIT_ICONS 复活');
  check(STATS_JS.indexOf('账单体检') < 0, '统计页仍出现账单体检文案');
});

test('1.2 paintCards 不再调用 auditCard，值得留意之后直接行动建议', function () {
  const fn = STATS_JS.slice(STATS_JS.indexOf('function paintCards('), STATS_JS.indexOf('function paint('));
  check(fn.indexOf('auditCard(') < 0, 'paintCards 仍调用 auditCard');
  const a = fn.indexOf('tipsCard(report)');
  const c = fn.indexOf('actionsCard(report)');
  check(a >= 0 && c > a, '留意 → 行动 顺序：' + [a, c].join(','));
});

test('1.3 report.js 报告详情不再渲染账单体检段', function () {
  check(REPORT_JS.indexOf('账单体检') < 0, '报告详情仍渲染账单体检');
  check(REPORT_JS.indexOf('s-report-audit') < 0, 's-report-audit 渲染复活');
});

console.log('\n===== 用例 2：审计算法模块保留，但报告生成不再调用 =====');

test('2.1 统计页不再采集 audit：auditSnapshot / payload.audit / Core.audit.run 全部退场', function () {
  check(STATS_JS.indexOf('function auditSnapshot(') < 0, 'auditSnapshot 复活');
  check(STATS_JS.indexOf('auditSnapshot(') < 0, '仍引用 auditSnapshot');
  check(STATS_JS.indexOf('audit.run(') < 0, '仍调用 audit.run');
  check(STATS_JS.indexOf('Core.audit') < 0, '仍读取 Core.audit');
  check(!/^\s*audit:/m.test(STATS_JS), 'payload 仍带 audit 字段');
});

test('2.2 audit.js 文件与算法仍可加载且 run 可用（v3.1 整删前的唯一保留面）', function () {
  const sandbox = { console };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', 'modules', 'audit.js'), 'utf8'), sandbox, { filename: 'js/modules/audit.js' });
  const api = sandbox.XZB.Core.audit;
  check(api && typeof api.run === 'function', 'XZB.Core.audit.run 不可用');
  const r = api.run({ transactions: [], today: '2026-12-04', scope: { bookId: '', hasBooks: true, archived: {} } });
  checkEq(r.ok, true, '空账本 run 应 ok');
  checkEq(r.score, 100, '空账本体检分 100');
});

console.log('\n===== 用例 3：chunk 清单保留，stats 依赖已断开 =====');

test('3.1 index.html 有 audit chunk 声明标签与 ROWS 条目，但 stats DEPS 已不含 audit', function () {
  check(/<script type="text\/xzb-module" data-xzb-chunk="audit" src="js\/modules\/audit\.js"><\/script>/.test(INDEX_HTML), '声明标签');
  check(INDEX_HTML.indexOf("['audit', 'modules/audit']") >= 0, 'ROWS 条目');
  check(INDEX_HTML.indexOf("stats: ['charts', 'ai-insights']") >= 0, 'stats DEPS 应为 charts/ai-insights');
  check(INDEX_HTML.indexOf("stats: ['charts', 'ai-insights', 'audit']") < 0, 'stats DEPS 仍依赖 audit');
});

test('3.2 sw.js 预缓存含 audit.js', function () {
  check(SW_JS.indexOf("'./js/modules/audit.js'") >= 0, 'PRECACHE 缺 audit.js');
});

console.log('\n===== 汇总 =====');
console.log('通过 ' + passCount + ' / 失败 ' + failCount);
if (failCount > 0) { process.exit(1); }