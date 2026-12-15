'use strict';
/* v3.0 R3：连续补记——「再记一笔」沿用本条日期与收支类型；转账回落支出；其余入口不受影响。 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
const SRC = fs.readFileSync(path.join(ROOT, 'js', 'screens', 'add.js'), 'utf8');
let pass=0, fail=0;
function test(n,fn){try{fn();pass++;console.log('  [PASS] '+n);}catch(e){fail++;console.log('  [FAIL] '+n+' -> '+e.message);}}
function check(c,m){if(!c){throw new Error(m);}}
function eq(a,b,m){if(a!==b){throw new Error(m+'：期望 '+JSON.stringify(b)+'，实际 '+JSON.stringify(a));}}
function lift(name){const st=SRC.indexOf('function '+name+'(');if(st<0){throw new Error('找不到 '+name);}const b=SRC.indexOf('{',st);let d=0;for(let i=b;i<SRC.length;i++){if(SRC[i]==='{'){d++;}else if(SRC[i]==='}'){d--;if(d===0){return SRC.slice(st,i+1);}}}throw new Error('花括号不配对');}
const sb={String:String,RegExp:RegExp};vm.createContext(sb);
['repeatType','repeatHash'].forEach(n=>vm.runInContext(lift(n),sb,{filename:'add.js:'+n}));
console.log('\n===== R3 连续补记 =====');
test('1.1 expense 沿用日期与类型',function(){eq(sb.repeatHash({date:'2026-12-10',type:'expense'}),'#/add?again=1&date=2026-12-10&type=expense','支出 hash');});
test('1.2 income 沿用日期与类型',function(){eq(sb.repeatHash({date:'2026-12-09',type:'income'}),'#/add?again=1&date=2026-12-09&type=income','收入 hash');});
test('1.3 转账回落支出，日期仍沿用',function(){eq(sb.repeatHash({date:'2026-12-08',type:'transfer'}),'#/add?again=1&date=2026-12-08&type=expense','转账回落');});
test('1.4 缺日期/非法日期回落到普通 #/add',function(){eq(sb.repeatHash({date:'2026-13-99',type:'expense'}),'#/add','非法日期');eq(sb.repeatHash(null),'#/add','空实体');});
test('1.5 只有 again=1 才读 type，默认支出',function(){eq(sb.repeatType(''),'expense','空串');eq(sb.repeatType('transfer'),'expense','transfer');eq(sb.repeatType('income'),'income','income');});
test('1.6 入口接线：成功 toast 带 again hash，日历补记仍只带 date',function(){check(SRC.indexOf('XZB.router.go(repeatHash(entity))')>=0,'toast 未接线');check(SRC.indexOf("String(context.params.again || '') === '1' && !!prefillDate")>=0,'again 门控缺失');check(SRC.indexOf('state.type = again ? againType :')>=0,'默认类型未受 again 控制');});
console.log('\n通过 '+pass+' / 失败 '+fail);if(fail>0){process.exitCode=1;}
