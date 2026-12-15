'use strict';
/*
 * tests/core-stats-exports.test.js
 * XZB.Core.stats 导出键清单快照（v3.0 A6c）。
 *
 * 背景：Core.stats 里 6 个「导出后全仓零消费者」的 API（yearSummary / timeDistribution /
 * bookOverview / budgetUsage+usageStatus / heatmapData / topNotes，约 10 KB）长期占着入口
 * 并制造第二套预算口径；v3.0 一并下线并删掉只服务于它们的私有 helper。
 * 本测试锁死导出键集合：新增导出必须是有消费者的 API，同时更新快照，避免再长死导出。
 *
 * 运行：node tests/core-stats-exports.test.js（scripts/test.js 自动收集）。只读业务代码。
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const INDEX_HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

/* ============================== 极简测试骨架 ============================== */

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

function check(cond, label) { if (!cond) { throw new Error(label); } }

function checkEq(actual, expected, label) {
  if (actual !== expected) {
    throw new Error(label + '：期望 ' + JSON.stringify(expected) + '，实际 ' + JSON.stringify(actual));
  }
}

/* ============================== 沙箱装配（同 stats-mom 范式） ============================== */

function findInlineBlock(marker) {
  const re = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(INDEX_HTML))) {
    if (m[1].indexOf(marker) >= 0) { return m[1]; }
  }
  return null;
}

const BLOCKS = ['js/core/money.js', 'js/core/dates.js', 'js/core/schema.js', 'js/core/stats.js'];
const sandbox = { console: console };
vm.createContext(sandbox);
for (const marker of BLOCKS) {
  const code = findInlineBlock(marker);
  if (!code) { throw new Error('index.html 中找不到内联块：' + marker); }
  vm.runInContext(code, sandbox, { filename: marker.replace('js/core/', 'inline:') });
}
const statsApi = sandbox.XZB.Core.stats;
if (!statsApi) { throw new Error('XZB.Core.stats 不可用'); }

/* v3.0 导出键快照（21 项 = 17 函数 + 4 只读常量）。新增/删除导出时同步改这里并写清消费者。 */
const EXPECTED_KEYS = [
  'RANK_LIMIT_DEFAULT',
  'RANK_LIMIT_MAX',
  'TREND_POINTS_MAX',
  'WARN_PCT',
  'accountBalanceAt',
  'accountBalanceCents',
  'accountBalances',
  'accountComposition',
  'bookMonthTotals',
  'budgetProgress',
  'calendarHeatmap',
  'categoryRank',
  'compare',
  'creditAvailable',
  'goalProgress',
  'mom',
  'monthSummary',
  'netWorthCents',
  'rankByCategory',
  'summary',
  'trend'
];

/* v3.0 下线的 6 个零消费者导出（budgetUsage 的私有 usageStatus 一并下线，本就不在导出里） */
const REMOVED_KEYS = ['yearSummary', 'timeDistribution', 'bookOverview', 'budgetUsage', 'heatmapData', 'topNotes'];

test('1.1 导出键清单快照：恰好 21 项', function () {
  const actual = Object.keys(statsApi).sort();
  checkEq(actual.join(','), EXPECTED_KEYS.join(','), 'Core.stats 导出键与快照不一致');
  checkEq(actual.length, 21, '导出键数量');
});

test('1.2 v3.0 下线的 6 个零消费者导出不再存在', function () {
  REMOVED_KEYS.forEach(function (key) {
    checkEq(key in statsApi, false, key + ' 不应再导出');
    checkEq(typeof statsApi[key], 'undefined', key + ' 应为 undefined');
  });
  checkEq('usageStatus' in statsApi, false, 'usageStatus 从未导出，也不应被带回来');
});

test('1.3 导出对象冻结；在用的统计与余额唯一实现仍是函数', function () {
  check(Object.isFrozen(statsApi), 'Core.stats 应冻结');
  ['monthSummary', 'trend', 'mom', 'categoryRank', 'accountComposition', 'calendarHeatmap',
    'budgetProgress', 'goalProgress', 'accountBalanceCents', 'accountBalanceAt',
    'accountBalances', 'netWorthCents', 'bookMonthTotals', 'creditAvailable',
    'summary', 'compare', 'rankByCategory'].forEach(function (key) {
    checkEq(typeof statsApi[key], 'function', key + ' 应为 function');
  });
  checkEq(statsApi.WARN_PCT, 80, 'WARN_PCT 常量保留（预算预警阈值）');
  checkEq(statsApi.RANK_LIMIT_DEFAULT, 8, 'RANK_LIMIT_DEFAULT 保留');
});

test('1.4 被删 API 的私有 helper 不残留（入口块内零定义）', function () {
  const block = findInlineBlock('js/core/stats.js');
  check(block, 'stats 内联块存在');
  ['function splitBudgets(', 'function usageStatus(', 'function timeBucketKey(',
    'function normalizeYear(', 'TIME_BUCKETS', 'NOTE_LIMIT_DEFAULT'].forEach(function (needle) {
    checkEq(block.indexOf(needle), -1, '残留死 helper：' + needle);
  });
});

console.log('\n===== 汇总 =====');
console.log('通过 ' + passCount + ' / 失败 ' + failCount);
if (failCount > 0) { process.exit(1); }
