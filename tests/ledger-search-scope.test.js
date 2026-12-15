'use strict';
/* v3.0 R2：全局搜索——本月/全部时间两档；tags 进入搜索文本；200 条上限；scope 参数白名单。
   §2（P2 修复回归）：scope 是用户生效态——同指纹重绘不得丢失；URL 派生不污染 persisted。 */
const fs=require('fs');const path=require('path');const vm=require('vm');
const ROOT=path.resolve(__dirname,'..');
const SRC=fs.readFileSync(path.join(ROOT,'js','screens','ledger.js'),'utf8');
let pass=0,fail=0;
function test(n,fn){try{fn();pass++;console.log('  [PASS] '+n);}catch(e){fail++;console.log('  [FAIL] '+n+' -> '+e.message);}}
function check(c,m){if(!c){throw new Error(m);}}
function lift(name){const st=SRC.indexOf('function '+name+'(');if(st<0){throw new Error('找不到 '+name);}const b=SRC.indexOf('{',st);let d=0;for(let i=b;i<SRC.length;i++){if(SRC[i]==='{'){d++;}else if(SRC[i]==='}'){d--;if(d===0){return SRC.slice(st,i+1);}}}throw new Error('花括号不配对');}
const maps={categories:{},accounts:{}};
const sb={String:String,Number:Number,Math:Math,Array:Array,fmt:function(n){return '¥'+n;},centsText:function(){return '';},categoryName:function(){return '餐饮';},accountName:function(a){return a||'';}};
vm.createContext(sb);
['searchText','matchQuery','applyFilters','dayTotalsOf'].forEach(n=>vm.runInContext(lift(n),sb,{filename:'ledger.js:'+n}));
vm.runInContext('var SEARCH_SCOPE_CAP = 200;',sb);
console.log('\n===== R2 全局搜索 =====');
const tx=(date,tags)=>({date:date,type:'expense',amountCents:100,tags:tags||[],categoryId:'ca_food'});
const list=[tx('2026-12-10'),tx('2026-11-10'),tx('2026-10-10',['房租'])];
test('1.1 本月口径只出本月结果',function(){
  const out=sb.applyFilters({all:list,month:'2026-12',scopeAll:false,query:'',type:'all',categoryIds:[],reimburseOnly:false,day:'',minCents:null,maxCents:null,maps:maps});
  check(out.length===1,'应只有 1 条本月流水');
});
test('1.2 全部时间跳过月份闸门',function(){
  const out=sb.applyFilters({all:list,month:'2026-12',scopeAll:true,query:'餐饮',type:'all',categoryIds:[],reimburseOnly:false,day:'',minCents:null,maxCents:null,maps:maps});
  check(out.length===3,'3 个月各 1 条都应命中，实际 '+out.length);
});
test('1.3 标签进入搜索文本',function(){
  const hay=sb.searchText(tx('2026-10-10',['房租']),maps);
  check(hay.indexOf('房租')>=0,'标签未进搜索文本');
});
test('1.4 200 条上限与 scope 白名单',function(){
  const many=[];for(let i=0;i<250;i++){many.push(tx('2026-01-'+String(i%28+1).padStart(2,'0')));}
  const out=sb.applyFilters({all:many,month:'2026-12',scopeAll:true,query:'餐饮',type:'all',categoryIds:[],reimburseOnly:false,day:'',minCents:null,maxCents:null,maps:maps});
  check(out.length===200,'应截断到 200，实际 '+out.length);
  check(SRC.indexOf("'ca', 'scope'")>=0,'scope 未进 URL_KEYS');
});
test('1.5 空关键词不启用全部时间（默认行为不变）',function(){
  const out=sb.applyFilters({all:list,month:'2026-12',scopeAll:true,query:'',type:'all',categoryIds:[],reimburseOnly:false,day:'',minCents:null,maxCents:null,maps:maps});
  check(out.length===1,'空词应仍只出本月');
});
console.log('\n===== R2 状态还原（P2 修复回归） =====');
['isValidMonth','sameIdList','stateFromSaved','scopeAllAtSeed','rememberState','savePersisted'].forEach(n=>vm.runInContext(lift(n),sb,{filename:'ledger.js:'+n}));
vm.runInContext('var lastState=null,lastUrlKey="",persisted=null,dates=null;var TYPE_KEYS=["all","expense","income","transfer"];function monthOf(){return "2026-12";}function today(){return "2026-12-15";}',sb);
const defaults={month:'2026-12',query:'',type:'all',categoryIds:[],minCents:null,maxCents:null,reimburseOnly:false,day:'',scopeAll:false};
const live={bookId:'b1',month:'2026-12',query:'房租',type:'all',categoryIds:[],minCents:null,maxCents:null,reimburseOnly:false,day:'',scopeAll:true,urlKey:'k1',urlDerived:{}};
test('2.1 rememberState 记录 scopeAll（生效态快照）',function(){
  sb.rememberState(live);
  check(sb.lastState.scopeAll===true,'lastState 未记录 scopeAll');
});
test('2.2 同指纹重绘保留「全部时间」与关键词（D4-10）',function(){
  sb.rememberState(live);
  const seed=sb.stateFromSaved(sb.lastState,defaults);
  check(seed.query==='房租','关键词丢失');
  check(sb.scopeAllAtSeed(seed,true,false)===true,'reuse 重绘把 scope 打回本月');
});
test('2.3 清空关键词后重绘回落本月',function(){
  sb.rememberState(Object.assign({},live,{query:'',scopeAll:false}));
  const seed=sb.stateFromSaved(sb.lastState,defaults);
  check(sb.scopeAllAtSeed(seed,true,false)===false,'空词应回落本月');
});
test('2.4 URL scope=all 只在首次进入打开，不覆盖 reuse 态',function(){
  check(sb.scopeAllAtSeed(defaults,false,true)===true,'首次进入 URL 应打开全部时间');
  check(sb.scopeAllAtSeed({scopeAll:false},true,true)===false,'reuse 时 URL 不得二次覆盖');
});
test('2.5 用户打开的 scope 写进 persisted，跨重进可还原',function(){
  vm.runInContext('persisted=null;',sb);
  sb.savePersisted(live);
  check(sb.persisted.scopeAll===true,'用户态 scope 未进 persisted');
  check(sb.scopeAllAtSeed(sb.stateFromSaved(sb.persisted,defaults),false,false)===true,'重进未还原全部时间');
});
test('2.6 D4-11：URL 派生的 scope 不污染 persisted',function(){
  vm.runInContext('persisted=null;',sb);
  sb.savePersisted(Object.assign({},live,{urlDerived:{scopeAll:true}}));
  check(sb.persisted.scopeAll===false,'URL 派生 scope 写回了 persisted');
});
console.log('\n通过 '+pass+' / 失败 '+fail);if(fail>0){process.exitCode=1;}
