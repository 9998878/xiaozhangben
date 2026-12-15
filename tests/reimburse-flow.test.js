'use strict';
/* v3.0 R5：报销闭环——详情属性行提供标记/撤销，只改状态不动账目；pending 口径排除 done。 */
const fs=require('fs');const path=require('path');const vm=require('vm');
const ROOT=path.resolve(__dirname,'..');
const SRC=fs.readFileSync(path.join(ROOT,'js','screens','ledger.js'),'utf8');
const STATS=fs.readFileSync(path.join(ROOT,'js','screens','stats.js'),'utf8');
let pass=0,fail=0;
function test(n,fn){try{fn();pass++;console.log('  [PASS] '+n);}catch(e){fail++;console.log('  [FAIL] '+n+' -> '+e.message);}}
function check(c,m){if(!c){throw new Error(m);}}
console.log('\n===== R5 报销闭环 =====');
test('1.1 详情属性行同时承载 done 显示与撤销动作',function(){
  check(SRC.indexOf("reimburseState === 'done' ? '撤销' : '标记已报销'")>=0,'动作文案缺失');
  check(SRC.indexOf("lines.push(['报销', reimburseState === 'done' ? '已报销' : '待报销（垫付）'])")>=0,'状态文案缺失');
  check(SRC.indexOf("pair[0] === '报销'")>=0,'动作未挂属性行');
});
test('1.2 写入只改 reimburse/reimburseAt，不生成收入流水',function(){
  check(SRC.indexOf("list[i].reimburse = next;")>=0,'未写状态');
  check(SRC.indexOf("list[i].reimburseAt = next === 'done' ? nowIso")>=0,'未写时刻');
  const fn=SRC.slice(SRC.indexOf('function setReimburseState('),SRC.indexOf('/* ---------------- M6'));
  check(!/createTransaction|list\.push/.test(fn),'不应新增流水');
});
test('1.3 pending 口径排除 done（明细筛选与统计横幅）',function(){
  check(SRC.indexOf("st.reimburseOnly && tx.reimburse !== 'pending'")>=0,'明细筛选未排除 done');
  check(STATS.indexOf("tx.reimburse !== 'pending'")>=0,'统计横幅未排除 done');
});
test('1.4 成功 toast 带撤销，动作只有一处（footer 4 键未扩）',function(){
  const detail=SRC.slice(SRC.indexOf('function openDetailSheet('),SRC.indexOf('/* 长按沿用同一张详情面板'));
  const acts=detail.slice(detail.indexOf('actions: ['));
  check(acts.indexOf('标记已报销')<0,'footer 不应再挂报销动作');
  check(SRC.indexOf("label: '撤销'")>=0,'缺少撤销动作');
});
console.log('\n通过 '+pass+' / 失败 '+fail);if(fail>0){process.exitCode=1;}
