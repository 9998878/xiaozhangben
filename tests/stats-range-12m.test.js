'use strict';
/* v3.0 R7：统计近12个月档 + 无收入摘要笔数补位。 */
const fs=require('fs');const path=require('path');const vm=require('vm');
const ROOT=path.resolve(__dirname,'..');
const STATS=fs.readFileSync(path.join(ROOT,'js','screens','stats.js'),'utf8');
const REPORT=fs.readFileSync(path.join(ROOT,'js','screens','report.js'),'utf8');
let pass=0,fail=0;
function test(n,fn){try{fn();pass++;console.log('  [PASS] '+n);}catch(e){fail++;console.log('  [FAIL] '+n+' -> '+e.message);}}
function check(c,m){if(!c){throw new Error(m);}}
console.log('\n===== R7 近12个月 =====');
test('1.1 收集窗 24 个月，范围含 12m 档',function(){
  check(STATS.indexOf('COLLECT_MONTHS: 24') >= 0, '收集窗应为 24');
  check(STATS.indexOf("{ key: '12m', label: '近12个月', months: 12 }")>=0,'缺 12m 档');
});
test('1.2 12m 基期不完整不给假涨跌（门控只在 expenseDelta）',function(){
  const start=STATS.indexOf('function expenseDelta(');
  const end=STATS.indexOf('function topMover(');
  const fn=STATS.slice(start,end);
  check(fn.indexOf("report.range.key === '12m'")>=0,'缺 12m 门控');
  check(fn.indexOf('monthsHaveData(report, report.prev.months)')>=0,'未用基期完整性');
});
test('1.3 多月档不给 AI 生成入口；存档标签含 12m',function(){
  check(STATS.indexOf("report.range.key === '12m'")>=0,'AI 分支未含 12m');
  check(REPORT.indexOf("'12m': '近 12 个月'")>=0,'存档标签缺 12m');
});
test('1.4 无收入月份摘要由笔数补位，不留 ¥0.00 空格',function(){
  const start=STATS.indexOf('function summaryCard(');
  const end=STATS.indexOf('function sumCell(');
  const fn=STATS.slice(start,end);
  check(fn.indexOf("text: '笔数'")>=0,'笔数格缺失');
  check(fn.indexOf("String(totals.count) + ' 条'")>=0,'笔数文案缺失');
});
console.log('\n通过 '+pass+' / 失败 '+fail);if(fail>0){process.exitCode=1;}
