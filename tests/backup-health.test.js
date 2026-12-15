'use strict';
/*
 * tests/backup-health.test.js
 * v3.0 R1：备份健康度的纯函数契约——天数分档、14 天/20 笔双阈值、未来时刻与非法值回落。
 * 用 liftFunction 真跑 settings.js 里的函数源码，不锁字符串。
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const SRC = fs.readFileSync(path.join(ROOT, 'js', 'screens', 'settings.js'), 'utf8');

let pass = 0, fail = 0;
function test(name, fn) { try { fn(); pass++; console.log('  [PASS] ' + name); } catch (e) { fail++; console.log('  [FAIL] ' + name + ' -> ' + e.message); } }
function check(c, m) { if (!c) { throw new Error(m); } }
function eq(a, b, m) { if (a !== b) { throw new Error(m + '：期望 ' + JSON.stringify(b) + '，实际 ' + JSON.stringify(a)); } }

function lift(name) {
  const start = SRC.indexOf('function ' + name + '(');
  if (start < 0) { throw new Error('找不到函数 ' + name); }
  const brace = SRC.indexOf('{', start);
  let depth = 0;
  for (let i = brace; i < SRC.length; i++) {
    if (SRC[i] === '{') { depth++; }
    else if (SRC[i] === '}') { depth--; if (depth === 0) { return SRC.slice(start, i + 1); } }
  }
  throw new Error('花括号不配对：' + name);
}

const sandbox = { Date: Date, Number: Number, String: String, isFinite: isFinite, Math: Math,
  BACKUP_REMIND_DAYS: 14, BACKUP_REMIND_TX: 20 };
vm.createContext(sandbox);
['backupAgeDays', 'backupSubText', 'backupNeedsReminder'].forEach((n) => {
  vm.runInContext(lift(n), sandbox, { filename: 'settings.js:' + n });
});
const age = sandbox.backupAgeDays, sub = sandbox.backupSubText, needs = sandbox.backupNeedsReminder;
const NOW = Date.parse('2026-12-15T12:00:00+08:00');
const day = (n) => NOW - n * 86400000;

console.log('\n===== R1 备份健康度 =====');

test('1.1 天数分档：今天 / 1 天 / 14 天 / 40 天', function () {
  eq(age('2026-12-15T09:00:00+08:00', NOW), 0, '今天');
  eq(age('2026-12-14T09:00:00+08:00', NOW), 1, '1 天前');
  eq(age('2026-12-01T09:00:00+08:00', NOW), 14, '14 天前');
  eq(age('2026-11-05T09:00:00+08:00', NOW), 40, '40 天前');
});

test('1.2 非法/未来时刻按今天，文案分档', function () {
  eq(age('', NOW), 0, '空串按今天');
  eq(age('not-a-date', NOW), 0, '非法按今天');
  eq(age('2026-12-16T09:00:00+08:00', NOW), 0, '未来按今天');
  eq(sub('', NOW), '还没导出过', '从未导出');
  eq(sub('2026-12-15T09:00:00+08:00', NOW), '上次导出：今天', '今天');
  eq(sub('2026-12-12T09:00:00+08:00', NOW), '上次导出：3 天前', '3 天');
});

test('1.3 双阈值：>14 天且新增 ≥20 笔才提醒', function () {
  const at14 = new Date(day(14)).toISOString();
  const at15 = new Date(day(15)).toISOString();
  check(!needs(at14, 100, 130, NOW), '14 天不提醒');
  check(needs(at15, 100, 120, NOW), '15 天 + 20 笔提醒');
  check(!needs(at15, 100, 119, NOW), '15 天 + 19 笔不提醒');
  check(!needs(at15, 120, 130, NOW), '无新增不提醒');
  check(!needs(at15, 130, 120, NOW), '笔数倒退不提醒');
  check(!needs('', 100, 130, NOW), '没记过导出时刻不提醒');
});

test('1.4 月界与零值不产生 NaN / 负数', function () {
  eq(sub('2026-11-30T23:59:00+08:00', NOW), '上次导出：14 天前', '跨月 14 天');
  eq(age('2026-12-15T12:00:01+08:00', NOW), 0, '未来 1 秒按今天');
  check(!needs('2026-12-15T09:00:00+08:00', 0, 999, NOW), '今天不提醒');
});

console.log('\n通过 ' + pass + ' / 失败 ' + fail);
if (fail > 0) { process.exitCode = 1; }
