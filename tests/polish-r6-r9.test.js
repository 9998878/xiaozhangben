'use strict';
/*
 * tests/polish-r6-r9.test.js
 * 第二批（2.46.0）纯样式 / 命中区改动守卫：R6 记账页金额区、R9 月份切换按钮热区。
 *
 * 口径契约：
 *   R6 —— .s-add-draft 高度 88px；金额 48px/52px（--fs-money-display / --lh-money-display）、
 *        左对齐（margin-left:0 + text-align:left）、与分类同一左沿（align-self:flex-start）；
 *        分类小标退为左下辅助（13px + 20px 图标），视觉盒收小后必须用 ::after 把命中区补回 ≥44 高；
 *        位数降档：≥10 字符挂 is-len-2、≥13 字符挂 is-len-3（add.js syncDraft），长金额不裁切。
 *        不新增令牌（零值态用既有 --c-money-dim；2.47.0 复核改判：架构文档 D6「该令牌不存在」有误，
 *        它在 index.html:156 / :637 早已定义、此前零引用，2.46.0 期间暂用 --c-text-3 顶替）。
 *   R9 —— .s-insights-monthbtn 视觉盒 32×32 一字不改，命中区用 ::after inset:-6px 扩到 44×44；
 *        其余三项（dock collapse / props chip）已有 ::after 扩区，本轮只复核不改。
 *
 * 只读业务代码，不修改任何业务文件。
 * 运行：node tests/polish-r6-r9.test.js（scripts/test.js 自动收集）
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const INDEX_HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const ADD_JS = fs.readFileSync(path.join(ROOT, 'js', 'screens', 'add.js'), 'utf8');

let passCount = 0;
let failCount = 0;

function section(title) { console.log('\n===== ' + title + ' ====='); }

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

function blockOf(selector) {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp('(?:^|\\n)' + esc + '\\s*\\{([\\s\\S]*?)\\}');
  const m = re.exec(INDEX_HTML);
  if (!m) { throw new Error('index.html 找不到规则 ' + selector); }
  return m[1];
}

/* ============================== R6 金额区 ============================== */

section('R6：记账页金额区');

test('1.1 金额区容器高 96px，分类独立成行（v3.0：flex-direction:column）', function () {
  const css = blockOf('.s-add-draft');
  check(/min-height:\s*96px/.test(css), 'min-height 应为 96px');
  check(/flex-direction:\s*column/.test(css), '分类应独立于金额上方');
  check(/display:\s*flex/.test(css), 'display: flex');
});

test('1.2 金额 48px / 行高 52px，左对齐且与分类同一左沿', function () {
  const css = blockOf('.s-add-draft__amt');
  check(/font-size:\s*var\(--fs-money-display\)/.test(css), '字号应为 --fs-money-display（48px）');
  check(/line-height:\s*var\(--lh-money-display\)/.test(css), '行高应为 --lh-money-display（52px）');
  check(/align-self:\s*flex-start/.test(css), 'align-self: flex-start（左对齐）');
  check(/margin-left:\s*0/.test(css), 'margin-left: 0（左沿与分类对齐）');
  check(/text-align:\s*left/.test(css), 'text-align: left');
  check(/white-space:\s*nowrap/.test(css), '单行不折行');
});

test('1.3 金额令牌取值确为 48 / 52（不新增令牌）', function () {
  check(/--fs-money-display:\s*3rem/.test(INDEX_HTML), '--fs-money-display 应为 3rem（48px）');
  check(/--lh-money-display:\s*3\.25rem/.test(INDEX_HTML), '--lh-money-display 应为 3.25rem（52px）');
  /* 不新增令牌：本轮 R6 只引用既有令牌。
     零值态最终用 --c-money-dim（2.47.0 复核改判：架构文档 D6「该令牌不存在」的前提有误，
     该令牌在 index.html:156 / :637 早已定义，此前零引用）。 */
  const before = (INDEX_HTML.match(/--[a-z0-9-]+:\s*[^;]+;/gi) || []).length;
  check(before > 500, '令牌总量异常（应仍是既有 596 令牌体系）');
});

test('1.4 分类升为独立一行（28px 图标 + 20px 文案）并补命中区', function () {
  check(/width:\s*28px/.test(INDEX_HTML.slice(INDEX_HTML.indexOf('.s-add-draft__cat .s-add-draft__ico'), INDEX_HTML.indexOf('.s-add-draft__cat .s-add-draft__ico') + 200)), '图标应升到 28px');
  check(/font-size:\s*var\(--fs-title-3\)/.test(INDEX_HTML.slice(INDEX_HTML.indexOf('.s-add-draft__cat .s-add-draft__name'), INDEX_HTML.indexOf('.s-add-draft__cat .s-add-draft__name') + 200)), '分类名应为 20px（--fs-title-3）');
  const cat = blockOf('.s-add-draft__cat');
  check(/position:\s*relative/.test(cat), '父元素必须 position: relative');
  check(/min-height:\s*28px/.test(cat), '视觉盒收小到 28px');
  const hit = blockOf('.s-add-draft__cat::after');
  check(/content:\s*""/.test(hit), '伪元素需 content:""');
  check(/position:\s*absolute/.test(hit), 'position: absolute');
  check(/inset:\s*-8px\s+0/.test(hit), '纵向扩 8px（28+16=44）');
});

test('1.5 零值态用既有 --c-money-dim 弱化（2.47.0 复核改判）', function () {
  const css = blockOf('.s-add-draft__amt.is-empty');
  check(/color:\s*var\(--c-money-dim\)/.test(css), '零值态应为 --c-money-dim');
  check(css.indexOf('--c-text-3') < 0, '不应再退回 --c-text-3');
  /* 令牌必须真实存在（浅 / 深两处），否则零值态会掉成继承色 */
  /* 2.48.0 对比度修复：浅色 #0000005C（2.50:1）→ #00000073（3.32:1），48px 大字过 3:1 */
  check(/--c-money-dim:\s*#00000073/.test(INDEX_HTML), '浅色 --c-money-dim 应为 #00000073');
  check(/--c-money-dim:\s*#FFFFFF5C/.test(INDEX_HTML), '深色 --c-money-dim 应为 #FFFFFF5C');
});

test('1.6 位数降档：CSS 两档 + add.js 按字符数挂类', function () {
  const len2 = blockOf('.s-add-draft__amt.is-len-2');
  const len3 = blockOf('.s-add-draft__amt.is-len-3');
  check(/font-size:\s*var\(--fs-money-hero\)/.test(len2), 'is-len-2 应降到 --fs-money-hero（34px）');
  check(/font-size:\s*var\(--fs-money-hero-3\)/.test(len3), 'is-len-3 应降到 --fs-money-hero-3（26px）');
  check(ADD_JS.indexOf("draftAmt.classList.toggle('is-len-2', lastDraftAmtLen >= 10 && lastDraftAmtLen < 13)") >= 0,
    'add.js 未按 ≥10 字符挂 is-len-2');
  check(ADD_JS.indexOf("draftAmt.classList.toggle('is-len-3', lastDraftAmtLen >= 13)") >= 0,
    'add.js 未按 ≥13 字符挂 is-len-3');
  check(ADD_JS.indexOf('lastDraftAmtLen = amtText.length;') >= 0, 'add.js 未按 amtText 字符数计档');
});

/* ============================== R9 热区 ============================== */

section('R9：月份切换按钮命中区');

test('2.1 monthbtn 视觉盒 32×32 一字未改，且已 position:relative', function () {
  const css = blockOf('.s-insights-monthbtn');
  check(/width:\s*32px/.test(css), 'width 应仍为 32px');
  check(/height:\s*32px/.test(css), 'height 应仍为 32px');
  check(/position:\s*relative/.test(css), '需 position: relative');
  check(!/min-height:\s*44px/.test(css), '不得改视觉盒（不写 min-height:44px）');
  check(!/padding/.test(css), '不得加 padding');
});

test('2.2 伪元素外扩 6px → 命中区 44×44', function () {
  const css = blockOf('.s-insights-monthbtn::after');
  check(/content:\s*""/.test(css), 'content:""');
  check(/position:\s*absolute/.test(css), 'position: absolute');
  check(/inset:\s*-6px/.test(css), 'inset: -6px（32+12=44）');
});

test('2.3 其余三项已有 ::after 扩区，本轮未改（复核用）', function () {
  const collapse = blockOf('.s-add-dock__collapse::after');
  check(/inset:\s*-5px\s+-5px/.test(collapse), 'dock collapse 扩区被改动');
  const chip = blockOf('.s-add-props__chip::after');
  check(/inset:\s*-6px\s+0/.test(chip), 'props chip 扩区被改动');
  const ledgerChip = blockOf('.s-ledger-chip::after');
  check(/inset:\s*calc\(-1 \* var\(--sp-3\)\)\s*calc\(-1 \* var\(--sp-1\)\)/.test(ledgerChip),
    'ledger chip 扩区被改动');
});

/* ============================== 汇总 ============================== */

console.log('\n===== 汇总 =====');
console.log('通过 ' + passCount + ' / 失败 ' + failCount);
if (failCount > 0) { process.exit(1); }
