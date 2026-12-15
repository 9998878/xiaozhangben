'use strict';
/* v3.0 R2：全局搜索——本月/全部时间两档；tags 进入搜索文本；200 条上限；scope 参数白名单。 */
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
console.log('\n通过 '+pass+' / 失败 '+fail);if(fail>0){process.exitCode=1;}
