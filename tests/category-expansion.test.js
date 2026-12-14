'use strict';
/*
 * tests/category-expansion.test.js
 * 自检脚本：2.26.9 新增 12 个系统支出分类（feature/category-expansion-20261106）。
 *
 * 运行：node tests/category-expansion.test.js
 *
 * 加载方式：
 *  - index.html 是单文件应用，业务代码在内联 <script> 块里。本脚本按块头注释
 *    提取 money / dates / schema / store / icons 五个内联块，在 node vm 沙箱里
 *    真实执行（这些块不读 DOM / 存储 / 网络），XZB.version 手动置为 '2.26.9'
 *    （模拟 app.js 末环赋值后的最终状态）。
 *  - js/modules/nl.js、ai-insights.js、core-assistant.js 直接读源文件进同一沙箱
 *    （它们底部有 XZB.Core.* 挂载，Node 下走 global 分支）。
 *  - store 的 catalogNeedsSync 未导出，从 store 块源码里按花括号配对“提升”
 *    isObject + catalogNeedsSync 两个纯函数真实源码执行（不是复写实现）。
 *  - 图标表（CAT_ICON / FALLBACK_SYSTEM_ICONS / SYSTEM_CATEGORY_KEYS / BUCKET_*）
 *    按字面量配对提升后求值，跑的是仓库里的真实数据。
 *
 * 本脚本只读业务代码，不修改任何业务文件。
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const INDEX_HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const SW_JS = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');

/* ============================== 极简测试骨架 ============================== */

let passCount = 0;
let failCount = 0;
let noteCount = 0;

function section(title) {
  console.log('\n===== ' + title + ' =====');
}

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

function note(msg) {
  noteCount += 1;
  console.log('  [NOTE] ' + msg);
}

function check(cond, label) {
  if (!cond) { throw new Error(label); }
}

function checkEq(actual, expected, label) {
  if (actual !== expected) {
    throw new Error(label + '：期望 ' + JSON.stringify(expected) + '，实际 ' + JSON.stringify(actual));
  }
}

function deepEq(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/* ============================== 源码提取工具 ============================== */

/* 跳过字符串与注释的花括号/方括号配对扫描：返回与 start 同层配对的收尾下标（含）。 */
function matchBracket(src, start, openCh, closeCh) {
  let depth = 0;
  let i = start;
  let state = ''; // '' | "'" | '"' | 'line' | 'block'
  while (i < src.length) {
    const ch = src[i];
    const next = src[i + 1];
    if (state === '') {
      if (ch === "'" || ch === '"') { state = ch; }
      else if (ch === '/' && next === '/') { state = 'line'; i += 1; }
      else if (ch === '/' && next === '*') { state = 'block'; i += 1; }
      else if (ch === openCh) { depth += 1; }
      else if (ch === closeCh) {
        depth -= 1;
        if (depth === 0) { return i; }
      }
    } else if (state === "'" || state === '"') {
      if (ch === '\\') { i += 1; }
      else if (ch === state) { state = ''; }
    } else if (state === 'line') {
      if (ch === '\n') { state = ''; }
    } else if (state === 'block') {
      if (ch === '*' && next === '/') { state = ''; i += 1; }
    }
    i += 1;
  }
  return -1;
}

/* 提取 `var NAME = [...]` / `var NAME = {...}` 字面量并求值（数据全是字符串/注释）。 */
function liftLiteral(src, varName) {
  const re = new RegExp('var\\s+' + varName + '\\s*=');
  const m = re.exec(src);
  if (!m) { return null; }
  let openIdx = m.index + m[0].length;
  while (openIdx < src.length && src[openIdx] !== '[' && src[openIdx] !== '{') { openIdx += 1; }
  if (openIdx >= src.length) { return null; }
  const openChar = src[openIdx];
  const closeChar = openChar === '[' ? ']' : '}';
  const closeIdx = matchBracket(src, openIdx, openChar, closeChar);
  if (closeIdx < 0) { return null; }
  const literal = src.slice(openIdx, closeIdx + 1);
  return new Function('return ' + literal)(); // 仅数据字面量，无执行体
}

/* 从块源码里提升一个具名 function 的完整源码（供 vm 里执行真实实现）。 */
function liftFunction(src, fnName) {
  const re = new RegExp('function\\s+' + fnName + '\\s*\\(');
  const m = re.exec(src);
  if (!m) { return null; }
  const openIdx = src.indexOf('{', m.index);
  const closeIdx = matchBracket(src, openIdx, '{', '}');
  if (closeIdx < 0) { return null; }
  return src.slice(m.index, closeIdx + 1);
}

/* 提取 index.html 的内联 <script> 块（按块头注释里的文件名锚点识别）。 */
function findInlineBlock(marker) {
  const re = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(INDEX_HTML))) {
    if (m[1].indexOf(marker) >= 0) { return m[1]; }
  }
  return null;
}

/* ============================== 沙箱装配 ============================== */

const CORE_MARKERS = ['js/core/money.js', 'js/core/dates.js', 'js/core/schema.js', 'js/core/store.js'];
const sandbox = { console: console };
vm.createContext(sandbox);

for (const marker of CORE_MARKERS) {
  const code = findInlineBlock(marker);
  if (!code) { throw new Error('index.html 中找不到内联块：' + marker); }
  vm.runInContext(code, sandbox, { filename: marker.replace('js/core/', 'inline:') });
}
const iconsBlock = findInlineBlock('var PATHS = {');
if (!iconsBlock) { throw new Error('index.html 中找不到 icons 模块内联块（var PATHS）'); }
vm.runInContext(iconsBlock, sandbox, { filename: 'inline:icons.js' });

/* 模拟 app.js（加载链最后一环）把版本置为当前发布版本之后的最终状态。 */
vm.runInContext("XZB.version = '2.28.6';", sandbox, { filename: 'inline:app-version-stub' });

const nlSrc = fs.readFileSync(path.join(ROOT, 'js/modules/nl.js'), 'utf8');
vm.runInContext(nlSrc, sandbox, { filename: 'js/modules/nl.js' });
const aiSrc = fs.readFileSync(path.join(ROOT, 'js/modules/ai-insights.js'), 'utf8');
vm.runInContext(aiSrc, sandbox, { filename: 'js/modules/ai-insights.js' });
const caSrc = fs.readFileSync(path.join(ROOT, 'js/modules/core-assistant.js'), 'utf8');
vm.runInContext(caSrc, sandbox, { filename: 'js/modules/core-assistant.js' });
/* 2.44.7 拆分：insight-qa 独立成 chunk，同沙箱随后加载，行为与拆分前一致 */
vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/modules/insight-qa.js'), 'utf8'), sandbox, { filename: 'js/modules/insight-qa.js' });

const schema = sandbox.XZB.Core.schema;
const store = sandbox.XZB.Core.store;
const nlApi = sandbox.XZB.Core.nl;
const aiInsights = sandbox.XZB.Core.aiInsights;
const iconsApi = sandbox.XZB.ui.icons;

/* store 未导出 catalogNeedsSync：从 store 块源码提升真实实现（含其依赖 isObject）。 */
const storeBlock = findInlineBlock('js/core/store.js');
vm.runInContext(
  liftFunction(storeBlock, 'isObject') + '\n' +
  liftFunction(storeBlock, 'catalogNeedsSync') + '\n' +
  'var schema = XZB.Core.schema;\n' +
  'globalThis.__catalogNeedsSync = catalogNeedsSync;',
  sandbox,
  { filename: 'inline:catalogNeedsSync.lifted' }
);
const catalogNeedsSync = sandbox.__catalogNeedsSync;

/* ============================== 固定数据 ============================== */

/* 12 个新分类：id -> 期望 sort（2.47.4 起等于 SEED_EXPENSE_ORDER 名次 × 10） */
const NEW_CATS = {
  ca_books: 180, ca_gift_money: 250, ca_gift: 170, ca_express: 300,
  ca_topup: 100, ca_laundry: 40, ca_bathing: 220, ca_haircut: 230,
  ca_electricity: 190, ca_aifee: 150, ca_documents: 160, ca_settings: 450
};
const NEW_IDS = Object.keys(NEW_CATS);

/* 12 个新分类：id -> 期望 icon key */
const EXPECTED_ICONS = {
  ca_books: 'book', ca_gift_money: 'envelope', ca_gift: 'gift', ca_express: 'package',
  ca_topup: 'recharge', ca_laundry: 'washer', ca_bathing: 'shower', ca_haircut: 'scissors',
  ca_electricity: 'bolt', ca_aifee: 'ai', ca_documents: 'file', ca_settings: 'settings'
};
const NEW_ICON_KEYS = Object.keys(EXPECTED_ICONS).map(function (id) { return EXPECTED_ICONS[id]; });

/* 契约 §2.2 ID 正则（与 index.html schema 块逐字一致） */
const ID_RE = /^(bk|ac|ca|tx|bg|cb|rc|gl|gd|sn|qi|ph)_[a-z0-9_]{3,20}$/;

const FIXED_AT = '2026-01-01T00:00:00+08:00';

function cloneJson(value) { return JSON.parse(JSON.stringify(value)); }

function byId(list, id) {
  for (let i = 0; i < list.length; i++) {
    if (list[i] && list[i].id === id) { return list[i]; }
  }
  return null;
}

/* 2.26.9 之前的 34 个支出分类：[id, 旧 sort]，数组顺序即此表顺序。
   2.47.4 起种子已是新顺序，不能再靠「sort <= 340」筛老库，必须显式列旧态。 */
const LEGACY_EXPENSE = [
  ['ca_food', 10], ['ca_transport', 20], ['ca_shopping', 30], ['ca_home', 40],
  ['ca_fun', 50], ['ca_health', 60], ['ca_study', 70], ['ca_comm', 80],
  ['ca_social', 90], ['ca_other_expense', 100], ['ca_daily', 110], ['ca_veggie', 120],
  ['ca_fruit', 130], ['ca_snack', 140], ['ca_sports', 150], ['ca_clothes', 160],
  ['ca_beauty', 170], ['ca_household', 180], ['ca_kids', 190], ['ca_elder', 200],
  ['ca_socialize', 210], ['ca_travel', 220], ['ca_smoke', 230], ['ca_digital', 240],
  ['ca_auto', 250], ['ca_pet', 260], ['ca_office', 270], ['ca_repair', 280],
  ['ca_donate', 290], ['ca_lottery', 300], ['ca_game', 310], ['ca_tools', 320],
  ['ca_appliance', 330], ['ca_family', 340]
];

/* v4 老库模拟：40 个旧分类（34 支出旧 sort/旧顺序 + 6 收入），旧别名是上一发布版
 * 种子落库后的存量状态（书/理发/礼物/随礼 挂在旧分类上），外加 1 条历史流水。 */
function buildLegacyDb() {
  const fresh = schema.createDb(FIXED_AT);
  const legacyCats = [];
  for (const pair of LEGACY_EXPENSE) {
    const cat = cloneJson(byId(fresh.categories, pair[0]));
    cat.sort = pair[1];
    legacyCats.push(cat);
  }
  for (const cat of fresh.categories) {
    if (cat.kind === 'income') { legacyCats.push(cloneJson(cat)); }
  }
  /* 旧库存量别名（逐字取自上一发布版种子的存量状态） */
  byId(legacyCats, 'ca_study').aliases = ['书', '课程', '培训', '学费'];
  byId(legacyCats, 'ca_beauty').aliases = ['化妆品', '理发', '护肤', '美甲', '口红'];
  byId(legacyCats, 'ca_social').aliases = ['红包', '礼物', '随礼', '请客'];

  const legacyTx = schema.normalizeTransaction({
    id: 'tx_food0001',
    bookId: 'bk_default',
    type: 'expense',
    amountCents: 12500,
    accountId: 'ac_cash',
    toAccountId: null,
    categoryId: 'ca_food',
    date: '2026-10-15',
    time: '12:30',
    note: '历史午饭记录',
    tags: ['历史'],
    reimburse: 'none'
  }, '2026-10-15T12:30:00+08:00');

  return {
    schemaVersion: 4,
    appVersion: '2.26.0',
    createdAt: FIXED_AT,
    updatedAt: FIXED_AT,
    books: cloneJson(fresh.books),
    accounts: cloneJson(fresh.accounts),
    categories: legacyCats,
    transactions: [legacyTx],
    budgets: [],
    categoryBudgets: [],
    recurring: [],
    goals: [],
    goalDeposits: [],
    settings: cloneJson(fresh.settings)
  };
}

/* nl.parse 最小 ctx：52 个种子分类 + 1 个最小合法账户 + 固定 today/nowTime */
function buildNlCtx() {
  return {
    today: '2026-11-06',
    nowTime: '12:00',
    accounts: [{
      id: 'ac_cash', name: '现金', type: 'cash', icon: 'wallet', color: '#34C759',
      openingBalanceCents: 0, limitCents: 0, billDay: null, dueDay: null,
      archived: false, sort: 10, note: ''
    }],
    categories: schema.seedData().categories,
    defaults: { type: 'expense' }
  };
}

/* core-assistant resolveCategory 的最小 cx */
function buildAssistantCx() {
  const seeds = schema.seedData().categories;
  return { categories: seeds, liveCategories: seeds.filter(function (c) { return c.hidden !== true; }) };
}

/* ============================== 用例 1：新库种子与 createDb ============================== */

section('用例 1：新库 seedData / createDb（52 分类 + 12 新分类元数据 + ID_RE + 别名约束）');

test('1.1 seedData() 共 52 个分类：46 支出 + 6 收入', function () {
  const cats = schema.seedData().categories;
  checkEq(cats.length, 52, '分类总数');
  const expense = cats.filter(function (c) { return c.kind === 'expense'; }).length;
  const income = cats.filter(function (c) { return c.kind === 'income'; }).length;
  checkEq(expense, 46, '支出分类数');
  checkEq(income, 6, '收入分类数');
});

test('1.2 12 个新 id 全部存在，且 kind=expense、system=true、sort = SEED_EXPENSE_ORDER 名次×10', function () {
  const cats = schema.seedData().categories;
  const order = schema.seedExpenseOrder;
  check(Array.isArray(order) && order.length === 46, 'seedExpenseOrder 应为 46 个 id 的数组');
  for (const id of NEW_IDS) {
    const cat = byId(cats, id);
    check(cat, '缺少新分类 ' + id);
    checkEq(cat.kind, 'expense', id + '.kind');
    checkEq(cat.system, true, id + '.system');
    checkEq(cat.sort, NEW_CATS[id], id + '.sort');
    checkEq(cat.sort, (order.indexOf(id) + 1) * 10, id + '.sort 应等于名次×10');
  }
});

test('1.3 createDb() 通过 schema.validateDb（ok=true）', function () {
  const db = schema.createDb(FIXED_AT);
  const result = schema.validateDb(db);
  checkEq(result.ok, true, 'validateDb(createDb()) -> ' + JSON.stringify(result));
});

test('1.4 seedData 的 52 个 id 全部匹配契约 ID_RE', function () {
  const cats = schema.seedData().categories;
  const bad = cats.filter(function (c) { return !ID_RE.test(c.id); });
  checkEq(bad.length, 0, '不匹配 ID_RE 的 id：' + bad.map(function (c) { return c.id; }).join(','));
});

test('1.5 全部 52 类 aliases 数 <=8、单条 <=10 字、类内无重复', function () {
  const cats = schema.seedData().categories;
  const problems = [];
  for (const cat of cats) {
    const aliases = Array.isArray(cat.aliases) ? cat.aliases : [];
    if (aliases.length > 8) { problems.push(cat.id + ' 别名数 ' + aliases.length); }
    const seen = Object.create(null);
    for (const alias of aliases) {
      if (Array.from(alias).length > 10) { problems.push(cat.id + ' 别名超长 ' + alias); }
      if (seen[alias]) { problems.push(cat.id + ' 别名重复 ' + alias); }
      seen[alias] = true;
    }
  }
  checkEq(problems.length, 0, problems.join('；'));
});

/* ============================== 用例 2：v4 老库启动同步 ============================== */

section('用例 2：v4 老库（40 旧分类 + 历史流水）catalogNeedsSync / syncCategoryCatalog');

test('2.0 装置自检：老库恰为 40 个分类，且自身先通过 validateDb', function () {
  const db = buildLegacyDb();
  checkEq(db.categories.length, 40, '老库分类数');
  check(byId(db.categories, 'ca_books') === null, '装置不应已含 ca_books');
  checkEq(byId(db.categories, 'ca_study').aliases.indexOf('书') >= 0, true, '装置 ca_study 应带旧别名「书」');
  const result = schema.validateDb(db);
  checkEq(result.ok, true, '老库装置本身应通过 validateDb -> ' + JSON.stringify(result));
});

test('2.1 catalogNeedsSync(老库) 返回 true（真实 store 源码提升执行）', function () {
  checkEq(catalogNeedsSync(buildLegacyDb()), true, '老库缺 12 个种子分类，应判定需要同步');
});

test('2.2 catalogNeedsSync(createDb()) 返回 false（全量目录不误报）', function () {
  checkEq(catalogNeedsSync(schema.createDb(FIXED_AT)), false, '新库目录齐全，不应判定需要同步');
});

test('2.3 syncCategoryCatalog(老库) 后分类数补齐到 52', function () {
  const db = buildLegacyDb();
  schema.syncCategoryCatalog(db);
  checkEq(db.categories.length, 52, '同步后分类数');
  for (const id of NEW_IDS) {
    check(byId(db.categories, id), '同步后缺少 ' + id);
  }
});

test('2.4 三个旧分类的旧默认别名被摘除，其余别名原样保留', function () {
  const db = buildLegacyDb();
  schema.syncCategoryCatalog(db);
  const study = byId(db.categories, 'ca_study');
  const beauty = byId(db.categories, 'ca_beauty');
  const social = byId(db.categories, 'ca_social');
  checkEq(study.aliases.indexOf('书'), -1, 'ca_study 不应再含「书」');
  checkEq(beauty.aliases.indexOf('理发'), -1, 'ca_beauty 不应再含「理发」');
  checkEq(social.aliases.indexOf('礼物'), -1, 'ca_social 不应再含「礼物」');
  checkEq(social.aliases.indexOf('随礼'), -1, 'ca_social 不应再含「随礼」');
  checkEq(study.aliases.length, 3, 'ca_study 剩余别名数');
  check(deepEq(study.aliases, ['课程', '培训', '学费']), 'ca_study 剩余别名应为 [课程,培训,学费]，实际 ' + JSON.stringify(study.aliases));
  check(deepEq(beauty.aliases, ['化妆品', '护肤', '美甲', '口红']), 'ca_beauty 剩余别名应为 [化妆品,护肤,美甲,口红]，实际 ' + JSON.stringify(beauty.aliases));
  check(deepEq(social.aliases, ['红包', '请客']), 'ca_social 剩余别名应为 [红包,请客]，实际 ' + JSON.stringify(social.aliases));
});

test('2.5 历史 transaction 逐字段原样（同步不动流水）', function () {
  const db = buildLegacyDb();
  const before = cloneJson(db.transactions);
  schema.syncCategoryCatalog(db);
  checkEq(db.transactions.length, 1, '流水条数');
  check(deepEq(db.transactions, before),
    '流水被改动：before=' + JSON.stringify(before) + ' after=' + JSON.stringify(db.transactions));
  checkEq(db.transactions[0].categoryId, 'ca_food', '历史流水 categoryId');
  checkEq(db.transactions[0].amountCents, 12500, '历史流水金额（分）');
  checkEq(db.transactions[0].date, '2026-10-15', '历史流水日期');
  checkEq(db.transactions[0].note, '历史午饭记录', '历史流水备注');
});

test('2.6 同步后的老库通过 schema.validateDb', function () {
  const db = buildLegacyDb();
  schema.syncCategoryCatalog(db);
  const result = schema.validateDb(db);
  checkEq(result.ok, true, 'validateDb(同步后老库) -> ' + JSON.stringify(result));
});

test('2.7 幂等：再跑一次 syncCategoryCatalog 分类与别名均不变，其余表也不变', function () {
  const db = buildLegacyDb();
  schema.syncCategoryCatalog(db);
  const snapshot = cloneJson(db);
  schema.syncCategoryCatalog(db);
  checkEq(db.categories.length, 52, '二次同步后分类数');
  check(deepEq(db.categories, snapshot.categories), '二次同步改动了 categories');
  for (const key of ['books', 'accounts', 'transactions', 'budgets', 'categoryBudgets', 'recurring', 'goals', 'goalDeposits', 'settings']) {
    check(deepEq(db[key], snapshot[key]), '二次同步改动了 ' + key);
  }
  checkEq(catalogNeedsSync(db), false, '同步后的库 catalogNeedsSync 应为 false');
});

test('2.8 源码级：loadInternal 启动同步链 catalogNeedsSync -> syncCategoryCatalog -> validateDb -> writeStateRecord 按序存在', function () {
  const at = function (needle) {
    const idx = storeBlock.indexOf(needle);
    check(idx >= 0, 'store 块缺少启动同步关键步骤：' + needle);
    return idx;
  };
  const i1 = at('if (catalogNeedsSync(value))');
  const i2 = at('schema.syncCategoryCatalog(synced)');
  const i3 = at('schema.validateDb(synced).ok');
  const i4 = at('writeStateRecord({ key: STATE_KEY, value: clone(synced)');
  check(i1 < i2 && i2 < i3 && i3 < i4, '启动同步链调用顺序不对：' + [i1, i2, i3, i4].join(','));
});

/* ============================== 用例 3：同名自定义分类防冲突 ============================== */

section('用例 3：用户自建同名分类「书籍」时种子 ca_books 被跳过');

function buildLegacyDbWithUserBook() {
  const db = buildLegacyDb();
  db.categories.push({
    id: 'ca_user_book1',
    kind: 'expense',
    name: '书籍',
    icon: 'book',
    color: '#123456',
    sort: 999,
    hidden: false,
    system: false,
    aliases: [],
    createdAt: FIXED_AT,
    updatedAt: FIXED_AT,
    deleted: false
  });
  return db;
}

test('3.1 syncCategoryCatalog 后不出现 ca_books 种子（同 kind 同名跳过），用户分类保留', function () {
  const db = buildLegacyDbWithUserBook();
  schema.syncCategoryCatalog(db);
  checkEq(byId(db.categories, 'ca_books'), null, 'ca_books 不应被追加（用户已有同名「书籍」）');
  check(byId(db.categories, 'ca_user_book1') !== null, '用户自建分类不应被动');
  checkEq(db.categories.length, 52, '应为 40 旧分类 + 用户 1 + 补齐 11 个其余种子 = 52');
});

test('3.2 同名场景下 validateDb 通过（无 E_CATEGORY_DUP）', function () {
  const db = buildLegacyDbWithUserBook();
  schema.syncCategoryCatalog(db);
  const result = schema.validateDb(db);
  checkEq(result.ok, true, 'validateDb -> ' + JSON.stringify(result));
  if (!result.ok) { checkEq(result.code, 'E_CATEGORY_DUP', '失败码'); }
});

/* ============================== 用例 4：nl 解析路由 ============================== */

section('用例 4：nl.parse 一句话分类路由（52 种子分类 ctx，固定 today）');

function parseCategory(text) {
  const result = nlApi.parse(text, buildNlCtx());
  if (!result.ok) { throw new Error('parse(' + JSON.stringify(text) + ') 失败：' + result.code); }
  return result.best;
}

test('4.1 「礼物 200」-> ca_gift', function () {
  checkEq(parseCategory('礼物 200').categoryId, 'ca_gift');
});
test('4.2 「随礼 500」-> ca_gift_money', function () {
  checkEq(parseCategory('随礼 500').categoryId, 'ca_gift_money');
});
test('4.3 「理发 30」-> ca_haircut', function () {
  checkEq(parseCategory('理发 30').categoryId, 'ca_haircut');
});
test('4.4 「书籍 45」-> ca_books', function () {
  checkEq(parseCategory('书籍 45').categoryId, 'ca_books');
});
test('4.5 「电费 88」-> ca_electricity', function () {
  checkEq(parseCategory('电费 88').categoryId, 'ca_electricity');
});
test('4.6 「话费充值 50」-> ca_topup', function () {
  checkEq(parseCategory('话费充值 50').categoryId, 'ca_topup');
});
test('4.7 「游戏充值 68」-> ca_game（长词「游戏充值」赢过短词「充值」）', function () {
  checkEq(parseCategory('游戏充值 68').categoryId, 'ca_game');
});
test('4.8 「AI订阅 20」-> ca_aifee（验收必须命中）', function () {
  checkEq(parseCategory('AI订阅 20').categoryId, 'ca_aifee');
});
test('4.9 「礼物 200」金额换算为 20000 分', function () {
  checkEq(parseCategory('礼物 200').amountCents, 20000);
});
test('4.10 「ChatGPT 20」-> ca_aifee（别名表原文大小写）', function () {
  checkEq(parseCategory('ChatGPT 20').categoryId, 'ca_aifee');
});
test('4.11 「买 30」不因内置/种子别名黑名单之外的宽泛词误路由到新分类', function () {
  const best = parseCategory('买 30');
  check(NEW_IDS.indexOf(best.categoryId) < 0, '「买」不应路由到新分类，实际 ' + best.categoryId);
});

/* 大小写敏感性曾是既有行为（小写 chatgpt 命中不了 'ChatGPT' 别名）；
 * 迭代 2 起匹配大小写不敏感，路由断言移至用例 10.1，此处仅固化金额解析。 */
test('4.N 「chatgpt 20」（小写）解析成功，记录实际路由（观察项）', function () {
  const result = nlApi.parse('chatgpt 20', buildNlCtx());
  checkEq(result.ok, true, '小写 chatgpt 应能解析出金额');
  if (result.ok) {
    note('「chatgpt 20」实际路由 -> ' + result.best.categoryId +
      '（迭代2 起别名匹配大小写不敏感，路由已由用例 10.1 断言）');
  }
});

test('4.12 nl 内置黑名单源码断言：buildCategoryDict 的 system 别名黑名单只有「买」', function () {
  const m = /var blacklist = \{[^}]*\};/.exec(nlSrc);
  check(m, 'nl.js 中找不到 buildCategoryDict 的 blacklist 定义');
  checkEq(m[0], "var blacklist = { '买': true };", 'system 别名黑名单内容');
});

/* ============================== 用例 5：三桶归类 ============================== */

section('用例 5：ai-insights 三桶（必要/发展/享受）覆盖 12 个新分类');

const BUCKET_NECESSARY = liftLiteral(aiSrc, 'BUCKET_NECESSARY');
const BUCKET_DEVELOPMENT = liftLiteral(aiSrc, 'BUCKET_DEVELOPMENT');
const BUCKET_ENJOYMENT = liftLiteral(aiSrc, 'BUCKET_ENJOYMENT');

test('5.0 装置自检：三个桶字面量均可从 ai-insights.js 源码提升求值', function () {
  check(Array.isArray(BUCKET_NECESSARY), 'BUCKET_NECESSARY 提升失败');
  check(Array.isArray(BUCKET_DEVELOPMENT), 'BUCKET_DEVELOPMENT 提升失败');
  check(Array.isArray(BUCKET_ENJOYMENT), 'BUCKET_ENJOYMENT 提升失败');
});

test('5.1 necessary 桶含快递/洗衣服/洗澡/理发/电费/设置 6 个新分类', function () {
  for (const id of ['ca_express', 'ca_laundry', 'ca_bathing', 'ca_haircut', 'ca_electricity', 'ca_settings']) {
    check(BUCKET_NECESSARY.indexOf(id) >= 0, 'BUCKET_NECESSARY 缺少 ' + id);
  }
});

test('5.2 development 桶含书籍/ai/资料 3 个新分类', function () {
  for (const id of ['ca_books', 'ca_aifee', 'ca_documents']) {
    check(BUCKET_DEVELOPMENT.indexOf(id) >= 0, 'BUCKET_DEVELOPMENT 缺少 ' + id);
  }
});

test('5.3 enjoyment 桶含礼金/礼物/充值 3 个新分类', function () {
  for (const id of ['ca_gift_money', 'ca_gift', 'ca_topup']) {
    check(BUCKET_ENJOYMENT.indexOf(id) >= 0, 'BUCKET_ENJOYMENT 缺少 ' + id);
  }
});

test('5.4 12 个新 id 无跨桶重复（每个 id 在三桶合计恰出现 1 次）', function () {
  const all = BUCKET_NECESSARY.concat(BUCKET_DEVELOPMENT, BUCKET_ENJOYMENT);
  for (const id of NEW_IDS) {
    let count = 0;
    for (const bucket of [BUCKET_NECESSARY, BUCKET_DEVELOPMENT, BUCKET_ENJOYMENT]) {
      if (bucket.indexOf(id) >= 0) { count += 1; }
    }
    checkEq(count, 1, id + ' 在三桶中出现 ' + count + ' 次（应为 1）');
  }
  const seen = Object.create(null);
  for (const id of all) {
    if (seen[id]) { throw new Error('桶内重复 id：' + id); }
    seen[id] = true;
  }
});

test('5.5 ai-insights 模块在沙箱加载成功且导出 buildMonthlyMetrics/buildFallbackInsights', function () {
  checkEq(typeof aiInsights.buildMonthlyMetrics, 'function', 'buildMonthlyMetrics');
  checkEq(typeof aiInsights.buildFallbackInsights, 'function', 'buildFallbackInsights');
});

/* ============================== 用例 6：图标解析 ============================== */

section('用例 6：12 个新分类的 icon key 在 PATHS 注册表与三份图标表可解析');

test('6.1 icons.has(key) 为真：12 个 icon key 均在真实 PATHS 注册表（沙箱已执行 icons 块）', function () {
  for (const key of NEW_ICON_KEYS) {
    checkEq(iconsApi.has(key), true, 'PATHS 注册表缺少图标 key：' + key);
  }
});

test('6.2 icons.systemCategoryKeys()（真实代码）含全部 12 个新 icon key', function () {
  const keys = iconsApi.systemCategoryKeys();
  for (const key of NEW_ICON_KEYS) {
    check(keys.indexOf(key) >= 0, 'systemCategoryKeys() 缺少 ' + key);
  }
});

test('6.3 add.js CAT_ICON 对 12 个新 id 的映射逐项正确', function () {
  const catIcon = liftLiteral(fs.readFileSync(path.join(ROOT, 'js/screens/add.js'), 'utf8'), 'CAT_ICON');
  check(catIcon, 'add.js CAT_ICON 提取失败');
  for (const id of NEW_IDS) {
    checkEq(catIcon[id], EXPECTED_ICONS[id], 'CAT_ICON.' + id);
  }
});

test('6.4 settings.js FALLBACK_SYSTEM_ICONS 含全部 12 个新 icon key', function () {
  const fallback = liftLiteral(fs.readFileSync(path.join(ROOT, 'js/screens/settings.js'), 'utf8'), 'FALLBACK_SYSTEM_ICONS');
  check(Array.isArray(fallback), 'settings.js FALLBACK_SYSTEM_ICONS 提取失败');
  for (const key of NEW_ICON_KEYS) {
    check(fallback.indexOf(key) >= 0, 'FALLBACK_SYSTEM_ICONS 缺少 ' + key);
  }
});

test('6.5 index.html SYSTEM_CATEGORY_KEYS 字面量含 9 个新增 icon key', function () {
  const keys = liftLiteral(iconsBlock, 'SYSTEM_CATEGORY_KEYS');
  check(Array.isArray(keys), 'SYSTEM_CATEGORY_KEYS 提取失败');
  for (const key of ['envelope', 'package', 'recharge', 'shower', 'scissors', 'bolt', 'ai', 'file', 'settings']) {
    check(keys.indexOf(key) >= 0, 'SYSTEM_CATEGORY_KEYS 缺少 ' + key);
  }
});

/* ============================== 用例 7：版本一致性 ============================== */

section('用例 7：版本号 2.47.5 三处一致，无旧版本残留');

test('7.1 index.html 含 XZB.version = \'2.47.5\'', function () {
  check(/XZB\.version\s*=\s*'2\.47\.5'/.test(INDEX_HTML), 'index.html 未找到 XZB.version = \'2.47.5\'');
});

test('7.2 sw.js CACHE_NAME=\'xzb2-v2.47.5\' 且 CACHE_LABEL 含 2.47.5', function () {
  check(/CACHE_NAME\s*=\s*'xzb2-v2\.47\.5'/.test(SW_JS), 'sw.js CACHE_NAME 不是 xzb2-v2.47.5');
  const m = /CACHE_LABEL\s*=\s*'([^']*)'/.exec(SW_JS);
  check(m, 'sw.js 找不到 CACHE_LABEL');
  check(m[1].indexOf('2.47.5') >= 0, 'CACHE_LABEL 不含 2.47.5：' + m[1]);
});

test('7.3 版本载体里无上一版 2.47.4 残留', function () {
  const old = '2.47.4'; // 上一发布版（字面量）
  check(INDEX_HTML.indexOf("XZB.version = '" + old + "'") < 0, 'index.html 仍有旧 XZB.version');
  check(SW_JS.indexOf('xzb2-v' + old) < 0, 'sw.js CACHE_NAME 仍含旧版本');
  check(SW_JS.indexOf('小账本2-v' + old) < 0, 'sw.js CACHE_LABEL 仍含旧版本');
});

/* ============================== 用例 8：备份回灌 ensureShape ============================== */

section('用例 8：schema.ensureShape 老库回灌（导入链路补齐新分类）');

test('8.1 ensureShape(老库模拟对象) 后 52 类齐全且 validateDb 通过', function () {
  const db = schema.ensureShape(buildLegacyDb());
  checkEq(db.categories.length, 52, 'ensureShape 后分类数');
  for (const id of NEW_IDS) {
    check(byId(db.categories, id), 'ensureShape 后缺少 ' + id);
  }
  const result = schema.validateDb(db);
  checkEq(result.ok, true, 'validateDb(ensureShape 后) -> ' + JSON.stringify(result));
});

test('8.2 ensureShape 同样摘除三个旧分类的旧默认别名', function () {
  const db = schema.ensureShape(buildLegacyDb());
  checkEq(byId(db.categories, 'ca_study').aliases.indexOf('书'), -1, 'ca_study 不应含「书」');
  checkEq(byId(db.categories, 'ca_beauty').aliases.indexOf('理发'), -1, 'ca_beauty 不应含「理发」');
  const social = byId(db.categories, 'ca_social');
  check(social.aliases.indexOf('礼物') < 0 && social.aliases.indexOf('随礼') < 0, 'ca_social 不应含「礼物」/「随礼」');
});

test('8.3 ensureShape 保留历史流水的关键业务字段', function () {
  const legacy = buildLegacyDb();
  const before = legacy.transactions[0];
  const db = schema.ensureShape(legacy);
  checkEq(db.transactions.length, 1, '流水条数');
  const after = db.transactions[0];
  for (const key of ['id', 'bookId', 'type', 'amountCents', 'accountId', 'categoryId', 'date', 'time', 'note', 'reimburse']) {
    checkEq(after[key], before[key], 'tx.' + key);
  }
  check(deepEq(after.tags, before.tags), 'tx.tags 被改动：' + JSON.stringify(after.tags));
});

/* ============================== 用例 9（补充）：core-assistant resolveCategory ============================== */

section('用例 9（补充）：core-assistant.resolveCategory / EXTRA_ALIASES');

test('9.1 resolveCategory 按最长 token 路由：礼物/随礼/理发/电费 -> 新分类', function () {
  const cx = buildAssistantCx();
  const resolve = sandbox.XZB.Core.assistant.resolveCategory;
  checkEq(typeof resolve, 'function', 'XZB.Core.assistant.resolveCategory 应为函数');
  checkEq(resolve('礼物', 'expense', cx).id, 'ca_gift', '礼物');
  checkEq(resolve('随礼', 'expense', cx).id, 'ca_gift_money', '随礼');
  checkEq(resolve('理发', 'expense', cx).id, 'ca_haircut', '理发');
  checkEq(resolve('电费', 'expense', cx).id, 'ca_electricity', '电费');
});

test('9.2 resolveCategory 最长 token 优先：「游戏充值」-> ca_game（旧分类，sort 更小）', function () {
  const cx = buildAssistantCx();
  const resolve = sandbox.XZB.Core.assistant.resolveCategory;
  checkEq(resolve('游戏充值', 'expense', cx).id, 'ca_game', '游戏充值应归旧分类 ca_game');
});

test('9.3 EXTRA_ALIASES 含全部 12 个新 id，且 ca_social 词表已不含 礼物/随礼', function () {
  const extra = liftLiteral(caSrc, 'EXTRA_ALIASES');
  check(extra, 'core-assistant.js EXTRA_ALIASES 提取失败');
  for (const id of NEW_IDS) {
    check(Array.isArray(extra[id]) && extra[id].length > 0, 'EXTRA_ALIASES 缺少 ' + id);
  }
  check(extra.ca_social.indexOf('礼物') < 0, 'EXTRA_ALIASES.ca_social 不应再含「礼物」');
  check(extra.ca_social.indexOf('随礼') < 0, 'EXTRA_ALIASES.ca_social 不应再含「随礼」');
});

/* ============================== 用例 10（迭代2）：别名匹配大小写不敏感 ============================== */

section('用例 10（迭代2）：别名匹配大小写不敏感（nl 与 resolveCategory 双路径）');

test('10.1 nl：小写拉丁别名命中 ca_aifee', function () {
  checkEq(parseCategory('chatgpt 20').categoryId, 'ca_aifee', 'chatgpt');
  checkEq(parseCategory('openai 30').categoryId, 'ca_aifee', 'openai');
  checkEq(parseCategory('claude 15').categoryId, 'ca_aifee', 'claude');
  checkEq(parseCategory('gemini 25').categoryId, 'ca_aifee', 'gemini');
  checkEq(parseCategory('ai 20').categoryId, 'ca_aifee', 'ai');
});

test('10.2 nl：纯 ASCII 词内子串不误中，CJK 毗邻正常命中', function () {
  const email = parseCategory('email 20');
  check(email.categoryId !== 'ca_aifee', 'email 不应误路由 ca_aifee，实际 ' + email.categoryId);
  checkEq(parseCategory('ai课 30').categoryId, 'ca_aifee', 'ai课');
});

test('10.3 resolveCategory：小写别名命中、email 不误中（与 nl 同语义）', function () {
  const cx = buildAssistantCx();
  const resolve = sandbox.XZB.Core.assistant.resolveCategory;
  checkEq(resolve('chatgpt 会员', 'expense', cx).id, 'ca_aifee', 'chatgpt');
  checkEq(resolve('openai api 费', 'expense', cx).id, 'ca_aifee', 'openai');
  check(resolve('email 费', 'expense', cx).id !== 'ca_aifee',
    'email 不应误中，实际 ' + (resolve('email 费', 'expense', cx).id || '无'));
});

/* ============================== 用例 11（2.27.1）：清除本机数据删 AI 密钥 ============================== */

section('用例 11（2.27.1）：「清除本机数据」必须连带删除 AI 密钥（xzb.ai.v1）');

/* runWipe 在 lock 内联块里（function runWipe(writeMarker)），按花括号配对提升真实源码断言 */
const runWipeSrc = liftFunction(INDEX_HTML, 'runWipe');
if (!runWipeSrc) { throw new Error('index.html 中提取不到 runWipe 函数（声明形式变更需同步本用例）'); }

test('11.1 runWipe 清理段在 clearPrefs 之后调用 opts.clearAiKey', function () {
  const iPrefs = runWipeSrc.indexOf('opts.clearPrefs()');
  const iAi = runWipeSrc.indexOf('opts.clearAiKey()');
  check(iPrefs >= 0, 'runWipe 缺少 clearPrefs 调用（结构变更需同步本用例）');
  check(iAi > iPrefs, 'runWipe 缺少 opts.clearAiKey() 调用，或未排在 clearPrefs 之后');
});

test('11.2 lock.configure 注入 clearAiKey：优先 llm.clearKey()，带 xzb.ai.v1 直接删除兜底', function () {
  const iCfg = INDEX_HTML.indexOf('clearAiKey: function');
  check(iCfg >= 0, 'XZB.lock.configure 未注入 clearAiKey');
  check(INDEX_HTML.indexOf('llm.clearKey()', iCfg) >= 0,
    'clearAiKey 应优先调 XZB.core.assistant.llm.clearKey()');
  check(INDEX_HTML.indexOf("removeItem('xzb.ai.v1')", iCfg) >= 0,
    'clearAiKey 缺少 localStorage.removeItem(\'xzb.ai.v1\') 兜底（core-assistant 为懒加载 chunk，锁屏 wipe 时未必已加载）');
});

/* ============================== 用例 12（2.28.1）：云端词表 kind 标注与系统保底排序 ============================== */

section('用例 12（2.28.1）：云端词表——pairText 标注收支方向、categoryPairs 系统保底排序');

/* pairText 是纯函数（core-assistant.js 内），提升真实源码进沙箱执行 */
vm.runInContext(liftFunction(caSrc, 'pairText'), sandbox, { filename: 'lift:pairText' });

test('12.1 pairText(list, true) 输出「id 名称 [收入|支出]」，不带 withKind 保持原样', function () {
  const out = sandbox.pairText([
    { id: 'ca_salary', name: '工资', kind: 'income' },
    { id: 'ca_food', name: '吃饭', kind: 'expense' },
    { id: 'ca_x', name: '怪', kind: 'weird' }
  ], true);
  checkEq(out, 'ca_salary 工资 [收入]\nca_food 吃饭 [支出]\nca_x 怪 [支出]', 'kind 标注（非 income 一律支出）');
  const plain = sandbox.pairText([{ id: 'ac_cash', name: '现金' }]);
  checkEq(plain, 'ac_cash 现金', '账户清单不带 kind');
});

test('12.2 系统提示词占位符声明 kind 标注，systemText 只给分类开 withKind（源码级）', function () {
  check(caSrc.indexOf('分类清单（id 名称 [收入|支出]）：<CATEGORIES>') >= 0, '占位符未声明 kind 标注');
  check(caSrc.indexOf('pairText(cats, true)') >= 0, 'systemText 未给分类清单开 withKind');
  check(caSrc.indexOf('pairText(accts)') >= 0 && caSrc.indexOf('pairText(accts, true)') < 0,
    '账户清单应保持不带 kind');
});

/* categoryPairs 依赖 short + LLM_MAX_CATEGORIES + LLM_NAME_MAX：一并提升/抠值（数值从源码取，不硬编码） */
vm.runInContext(liftFunction(caSrc, 'short'), sandbox, { filename: 'lift:short' });
const mMaxCat = /var LLM_MAX_CATEGORIES = (\d+)/.exec(caSrc);
const mNameMax = /var LLM_NAME_MAX = (\d+)/.exec(caSrc);
if (!mMaxCat || !mNameMax) { throw new Error('core-assistant.js 中找不到 LLM_MAX_CATEGORIES / LLM_NAME_MAX 定义'); }
vm.runInContext('var LLM_MAX_CATEGORIES = ' + mMaxCat[1] + '; var LLM_NAME_MAX = ' + mNameMax[1] + ';',
  sandbox, { filename: 'lift:llm-constants' });
vm.runInContext(liftFunction(caSrc, 'categoryPairs'), sandbox, { filename: 'lift:categoryPairs' });

test('12.3 categoryPairs：system 全保底，用户分类按 sort 升序补足，截断不再先砍用户分类', function () {
  const cats = [];
  for (let i = 0; i < 55; i++) { cats.push({ id: 'ca_sys' + i, name: '系统' + i, kind: 'expense', system: true, sort: 10 + i * 10 }); }
  for (let u = 0; u < 10; u++) { cats.push({ id: 'ca_user' + u, name: '自定义' + u, kind: 'expense', system: false, sort: 900 + u * 10 }); }
  const out = sandbox.categoryPairs(cats);
  checkEq(out.length, mMaxCat[1] | 0, '输出受上限约束');
  const ids = out.map(function (x) { return x.id; });
  for (let i = 0; i < 55; i++) {
    check(ids.indexOf('ca_sys' + i) >= 0, '系统分类 ca_sys' + i + ' 必须保底（旧实现会被截断丢尾）');
  }
  const users = ids.filter(function (id) { return id.indexOf('ca_user') === 0; });
  checkEq(users.length, 5, '用户分类只进 sort 最小的 5 个');
  checkEq(users[0], 'ca_user0', '用户分类按 sort 升序');
  checkEq(users[4], 'ca_user4', '用户分类按 sort 升序');
  checkEq(out[0].kind, 'expense', 'kind 字段随 pair 保留（供 pairText 标注）');
});

/* ============================== 用例 13（2.28.1）：种子别名窄升级（ca_aifee 双向陷阱解除） ============================== */

section('用例 13（2.28.1）：种子别名窄升级——同 id 老库回填缺失别名、不越 8 条上限');

test('13.1 老库 ca_aifee 缺「Gemini」：判定需同步，sync 后补齐、整库校验过、判定回落 false', function () {
  const db = schema.createDb(FIXED_AT);
  const aifee = db.categories.find(function (c) { return c.id === 'ca_aifee'; });
  aifee.aliases = aifee.aliases.filter(function (a) { return a !== 'Gemini'; });
  checkEq(aifee.aliases.length, 7, '装置：ca_aifee 7 条');
  checkEq(sandbox.catalogNeedsSync(db), true, '缺种子别名应判定需要同步（旧实现恒 false）');
  schema.syncCategoryCatalog(db);
  const after = db.categories.find(function (c) { return c.id === 'ca_aifee'; });
  checkEq(after.aliases.length, 8, '回填到 8 条');
  check(after.aliases.indexOf('Gemini') >= 0, 'Gemini 应被回填');
  checkEq(schema.validateDb(db).ok, true, '回填后整库校验通过');
  checkEq(sandbox.catalogNeedsSync(db), false, '补齐后不再判定需要同步');
});

test('13.2 幂等：回填后再同步一次，分类零变化', function () {
  const db = schema.createDb(FIXED_AT);
  const aifee = db.categories.find(function (c) { return c.id === 'ca_aifee'; });
  aifee.aliases = aifee.aliases.filter(function (a) { return a !== 'Gemini'; });
  schema.syncCategoryCatalog(db);
  const snap = JSON.stringify(db.categories);
  schema.syncCategoryCatalog(db);
  checkEq(JSON.stringify(db.categories), snap, '二次同步不得有任何变化');
});

test('13.3 上限封顶：7 条（缺 2 个种子词、含 1 用户词）只补 1 条，用户词优先保留，满员后不再触发', function () {
  const db = schema.createDb(FIXED_AT);
  const aifee = db.categories.find(function (c) { return c.id === 'ca_aifee'; });
  aifee.aliases = aifee.aliases.filter(function (a) { return a !== 'Gemini' && a !== 'Claude'; }).concat(['用户自留词']);
  checkEq(aifee.aliases.length, 7, '装置：7 条（缺 Claude/Gemini、多用户词）');
  checkEq(sandbox.catalogNeedsSync(db), true, '有空位且缺词 → 需同步');
  schema.syncCategoryCatalog(db);
  const after = db.categories.find(function (c) { return c.id === 'ca_aifee'; });
  checkEq(after.aliases.length, 8, '封顶 8 条');
  check(after.aliases.indexOf('用户自留词') >= 0, '用户自有别名优先保留');
  check(after.aliases.indexOf('Claude') >= 0, '按种子顺序只回填到有空位的第一个（Claude）');
  check(after.aliases.indexOf('Gemini') < 0, '没有空位，Gemini 不回填');
  checkEq(sandbox.catalogNeedsSync(db), false, '满员后不再触发（避免每次启动空转同步）');
});

test('13.4 摘除词不复活：老库残留「书」+ 缺「学费」，同步后「书」仍被摘、种子词正常补', function () {
  const db = schema.createDb(FIXED_AT);
  const study = db.categories.find(function (c) { return c.id === 'ca_study'; });
  checkEq(JSON.stringify(study.aliases), JSON.stringify(['课程', '培训', '学费']), '种子现状锚点');
  study.aliases = ['课程', '书']; /* 缺 培训/学费，且残留已摘除的「书」 */
  schema.syncCategoryCatalog(db);
  const after = db.categories.find(function (c) { return c.id === 'ca_study'; });
  checkEq(JSON.stringify(after.aliases), JSON.stringify(['课程', '培训', '学费']), '摘 1 补 2：与种子对齐且「书」不复活');
  checkEq(schema.validateDb(db).ok, true, '整库校验通过');
});

/* ============================== 用例 15（2.28.2）：ca_veggie 死键修复与 iconOk 白名单启用 ============================== */

section('用例 15（2.28.2）：ca_veg 死键改正为 ca_veggie、iconOk 白名单真正启用');

test('15.1 resolveCategory(买菜/菜市场) → ca_veggie（旧 ca_veg 键是改名残留，词永远路由失败）', function () {
  const cx = buildAssistantCx();
  const resolve = sandbox.XZB.Core.assistant.resolveCategory;
  checkEq(resolve('买菜', 'expense', cx).id, 'ca_veggie', '买菜');
  checkEq(resolve('菜市场买菜 30', 'expense', cx).id, 'ca_veggie', '菜市场');
});

test('15.2 iconOk 保持宽松（2.28.3 回退 2.28.2 的严格白名单）：未知图标不得挡住整库加载', function () {
  vm.runInContext(liftFunction(INDEX_HTML, 'iconOk'), sandbox, { filename: 'lift:iconOk' });
  checkEq(sandbox.iconOk('wallet'), true, '合法图标通过');
  checkEq(sandbox.iconOk('legacy-icon-from-old-version'), true,
    '未知图标必须放行——严格校验会让带旧图标键的老库 E_STORAGE_CORRUPT（2.28.2 教训）');
  checkEq(sandbox.iconOk(''), false, '空串仍拒绝');
});

/* ============================== 用例 16：自定义分类永久保存 ============================== */

/* 2.28.3 主宫格改版回归：自定义分类（含被收藏的）不再进主宫格、统一收进「全部」面板，
 * 前提是它们必须永久保存。本组用例锁住启动加载链里唯一会动分类元数据的入口
 * syncCategoryCatalog（种子窄合并 + 别名清理 + 图标升级）：
 * 用户自建分类（system:false）无论何种字段形态都必须逐字段原样。 */

section('用例 16：自定义分类永久保存——启动目录同步链不碰用户自建分类');

function buildLegacyDbWithUserCats() {
  const db = buildLegacyDb();
  const userCats = [
    { id: 'ca_user_smoke', kind: 'expense', name: '烟钱', icon: 'cat', color: '#a1b2c3',
      sort: 900, hidden: false, system: false, aliases: ['烟'], createdAt: FIXED_AT, updatedAt: FIXED_AT, deleted: false },
    { id: 'ca_user_catfood', kind: 'expense', name: '猫粮', icon: 'tag', color: '#ff8800',
      sort: 910, hidden: true, system: false, aliases: ['喵粮'], createdAt: FIXED_AT, updatedAt: FIXED_AT, deleted: false },
    { id: 'ca_user_side', kind: 'income', name: '副业', icon: 'coins', color: '#00aa66',
      sort: 920, hidden: false, system: false, aliases: [], createdAt: FIXED_AT, updatedAt: FIXED_AT, deleted: false }
  ];
  userCats.forEach(function (c) { db.categories.push(c); });
  return { db: db, userCats: userCats };
}

test('16.1 syncCategoryCatalog 后，用户自建分类逐字段原样（含 hidden/别名/图标/颜色）', function () {
  const fx = buildLegacyDbWithUserCats();
  schema.syncCategoryCatalog(fx.db);
  fx.userCats.forEach(function (cat) {
    const after = byId(fx.db.categories, cat.id);
    check(after !== null, '用户分类「' + cat.name + '」不应被目录同步删除');
    checkEq(JSON.stringify(after), JSON.stringify(cat), '用户分类「' + cat.name + '」应逐字段原样');
  });
});

test('16.2 分类数 = 40 旧 + 12 种子 + 3 用户；再跑一次（模拟重启二次加载）仍原样', function () {
  const fx = buildLegacyDbWithUserCats();
  schema.syncCategoryCatalog(fx.db);
  checkEq(fx.db.categories.length, 55, '40 旧分类 + 补齐 12 种子 + 3 用户 = 55');
  schema.syncCategoryCatalog(fx.db);
  checkEq(fx.db.categories.length, 55, '二次同步不应增删分类');
  fx.userCats.forEach(function (cat) {
    const after = byId(fx.db.categories, cat.id);
    checkEq(JSON.stringify(after), JSON.stringify(cat), '二次同步后「' + cat.name + '」仍逐字段原样');
  });
});

test('16.3 带用户自建分类的库同步后仍通过 validateDb', function () {
  const fx = buildLegacyDbWithUserCats();
  schema.syncCategoryCatalog(fx.db);
  const result = schema.validateDb(fx.db);
  checkEq(result.ok, true, 'validateDb -> ' + JSON.stringify(result));
});

/* ============================== 用例 17：设置页真页签 ============================== */

/* 2.28.7「我的」页改版回归：吸顶胶囊从滚动定位升级为真页签（点谁只看谁）。
 * 锁四件事：面板 hidden 切换、scrollspy 退场、停留页签记忆、总览/危险区并入数据面板。 */

const settingsSrc17 = fs.readFileSync(path.join(ROOT, 'js/screens/settings.js'), 'utf8');

section('用例 17：设置页真页签——面板切换、记忆停留、数据面板聚合');

test('17.1 四组预建进 .s-settings-panel，切换走 hidden', function () {
  check(settingsSrc17.indexOf("className: 's-settings-panel'") !== -1, 'panelFor 应生成 s-settings-panel 面板壳');
  check(settingsSrc17.indexOf("panel.id = 'settings-group-' + key") !== -1, '面板 id 保留 settings-group- 前缀供 tocTarget 定位');
  check(settingsSrc17.indexOf('panel.hidden = key !== initial') !== -1, '初始渲染应按停留页签置 hidden');
  check(settingsSrc17.indexOf('panel.hidden = TOC_GROUPS[i][0] !== key') !== -1, '切换应对四面板统一置 hidden');
});

test('17.2 scrollspy 退场：bindTocScroll 不复存在，选中后容器滚回顶', function () {
  check(settingsSrc17.indexOf('bindTocScroll') === -1, 'scrollspy 监听应整体删除，页签选中不再由滚动推导');
  check(settingsSrc17.indexOf('function tocSelect(') !== -1, '应有 tocSelect 承担页签切换');
  check(settingsSrc17.indexOf('host.scrollTop = 0') !== -1, '切页签后滚动容器应归零，避免继承上一页签的滚动位置');
});

test('17.3 停留页签落 prefs（settingsTab），非法值回退第一组', function () {
  check(settingsSrc17.indexOf("var SETTINGS_TAB_KEY = 'settingsTab'") !== -1, '应有 SETTINGS_TAB_KEY 常量');
  check(settingsSrc17.indexOf('prefsSet(ctx, SETTINGS_TAB_KEY, key)') !== -1, '切换时应写 prefs');
  check(settingsSrc17.indexOf('return TOC_GROUPS[0][0]') !== -1, 'initialTab 对非法值应回退第一组');
});

test('17.4 四页签聚合：总览回首页签、安全并入数据、显示与关于合并为偏好', function () {
  check(settingsSrc17.indexOf("['manage', sectionOverview(ctx, db), sectionManage(ctx, db)]") !== -1,
    '首页签应以总览卡开头（2.26.0 首屏先交代数据规模）');
  check(settingsSrc17.indexOf("['data', sectionData(ctx, db), sectionSecurity(ctx, db), sectionDanger(ctx, db)]") !== -1,
    '数据页签应为 备份+安全+危险区 三卡聚合');
  check(settingsSrc17.indexOf("['about', sectionAppearance(ctx), sectionAbout(ctx, db)]") !== -1,
    '偏好页签应合并显示与关于');
  check(settingsSrc17.indexOf("['security',") === -1, '安全不再独占页签');
  check(settingsSrc17.indexOf("['appearance',") === -1, '显示不再独占页签');
  check(settingsSrc17.indexOf('root.appendChild(sectionDanger') === -1, '危险区不应再直接挂在主屏根部');
  check(settingsSrc17.indexOf('root.appendChild(sectionOverview') === -1, '总览卡不应再直接挂在主屏根部');
});

/* ============================== 用例 18：撤销历史移除 ============================== */

/* 2.28.8「不要撤回机制」：持久化的撤销历史整体移除——保存好的账不可再被翻旧账撤回。
 * 锁死：机制模块、commit 记录钩子、全部 UI 入口均不得复活；
 * 另一套「删除后 5 秒内撤销」（内存快照栈，会话级，撤不了老账）不受影响。 */

const settingsSrc18 = fs.readFileSync(path.join(ROOT, 'js/screens/settings.js'), 'utf8');
const assistantSrc18 = fs.readFileSync(path.join(ROOT, 'js/screens/assistant.js'), 'utf8');
const coreAssistantSrc18 = fs.readFileSync(path.join(ROOT, 'js/modules/core-assistant.js'), 'utf8');
const ledgerSrc18 = fs.readFileSync(path.join(ROOT, 'js/screens/ledger.js'), 'utf8');
const indexHtml18 = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

section('用例 18：撤销历史已移除——翻旧账撤回不复存在，5 秒删除撤销保留');

test('18.1 持久化 history 模块不再存在', function () {
  check(indexHtml18.indexOf('js/core/history.js') === -1, 'index.html 不应再内联 core/history.js 模块');
  check(indexHtml18.indexOf('core.history = api') === -1, 'index.html 不应再挂载 XZB.core.history');
  check(indexHtml18.indexOf('function recordHistory') === -1, 'commit 不应再记录撤销历史');
  check(indexHtml18.indexOf("rawPrefs.indexOf('assistant.history.v1')") !== -1, '应保留旧撤销记录的一次性清理');
});

test('18.2 屏幕层撤销入口全部退场', function () {
  check(settingsSrc18.indexOf('撤销历史') === -1, '设置页不应再有撤销历史入口');
  check(assistantSrc18.indexOf('renderHistory') === -1, 'assistant.js 不应再有撤销历史屏');
  check(assistantSrc18.indexOf('#/assistant/history') === -1, '不应再有撤销历史路由');
  check(assistantSrc18.indexOf('showUndoBar') === -1 && assistantSrc18.indexOf('undoBar') === -1,
    '屏内 8 秒撤销条应随机制移除');
});

test('18.3 对话层不再读历史、不再执行逆操作', function () {
  check(coreAssistantSrc18.indexOf('core.history') === -1, 'core-assistant 不应再读写 core.history');
  check(coreAssistantSrc18.indexOf('function undoEntry') === -1 && coreAssistantSrc18.indexOf('function revertEntry') === -1,
    'undo 执行链应移除');
  check(coreAssistantSrc18.indexOf('撤销功能已经下线') !== -1, '对助手说「撤销」应得到固定引导回复');
  check(coreAssistantSrc18.indexOf('删除后可以从撤销历史恢复') === -1, '删除确认不应再承诺可从撤销历史恢复');
});

test('18.4 5 秒删除撤销（内存栈）保留不受影响', function () {
  check(indexHtml18.indexOf('UNDO_LIMIT = 30') !== -1, 'A 机制 undoStack 限长应保留');
  check(ledgerSrc18.indexOf("label: '撤销'") !== -1, '流水页删除后的 5 秒撤销 toast 应保留');
  check(ledgerSrc18.indexOf('app.undo()') !== -1, '流水页撤销应走内存快照栈 app.undo()');
});

/* ============================== 用例 19（2.47.4）：支出分类按消费频次重排 ============================== */

section('用例 19（2.47.4）：支出分类顺序重排——种子 / 老库迁移 / 解析决胜');

test('19.1 种子：46 个支出分类的数组顺序与 sort 都等于 SEED_EXPENSE_ORDER（名次×10）', function () {
  const cats = schema.seedData().categories;
  const order = schema.seedExpenseOrder;
  const expense = cats.filter(function (c) { return c.kind === 'expense'; });
  checkEq(expense.length, 46, '支出分类数');
  check(deepEq(expense.map(function (c) { return c.id; }), order),
    '数组顺序应与 SEED_EXPENSE_ORDER 逐项一致');
  for (let i = 0; i < expense.length; i += 1) {
    checkEq(expense[i].sort, (i + 1) * 10, expense[i].id + '.sort');
  }
  /* add.js 的 categoriesFor 按库内顺序铺开：系统支出分类必须整体排在收入之前 */
  const kinds = cats.map(function (c) { return c.kind; });
  check(kinds.lastIndexOf('expense') < kinds.indexOf('income'), '系统支出分类应全部排在收入分类之前');
  checkEq(schema.categoryOrderNeedsSync(cats), false, '新库不应判定需要重排');
});

test('19.2 消费频次口径固化：前 12 名与账本统计一致，「其他」收尾', function () {
  const expected = ['ca_food', 'ca_smoke', 'ca_transport', 'ca_laundry', 'ca_home', 'ca_sports',
    'ca_study', 'ca_daily', 'ca_fruit', 'ca_topup', 'ca_shopping', 'ca_fun'];
  check(deepEq(schema.seedExpenseOrder.slice(0, 12), expected),
    '前 12 名应按笔数降序（并列按金额）：' + schema.seedExpenseOrder.slice(0, 12).join(','));
  checkEq(schema.seedExpenseOrder[schema.seedExpenseOrder.length - 1], 'ca_other_expense', '「其他」收尾');
});

test('19.3 老库（34 旧支出 + 旧 sort + 旧数组顺序）：判定需同步，同步后顺序与 sort 全部对齐', function () {
  const db = buildLegacyDb();
  checkEq(schema.categoryOrderNeedsSync(db.categories), true, '老库应判定需要重排');
  checkEq(catalogNeedsSync(db), true, 'catalogNeedsSync 应为 true');
  schema.syncCategoryCatalog(db);
  const expense = db.categories.filter(function (c) { return c.kind === 'expense' && c.system === true; });
  checkEq(expense.length, 46, '同步后系统支出分类数');
  check(deepEq(expense.map(function (c) { return c.id; }), schema.seedExpenseOrder), '同步后数组顺序');
  for (let i = 0; i < expense.length; i += 1) {
    checkEq(expense[i].sort, (i + 1) * 10, expense[i].id + '.sort');
  }
  checkEq(schema.categoryOrderNeedsSync(db.categories), false, '同步后不再判定需要重排');
  checkEq(catalogNeedsSync(db), false, '同步后 catalogNeedsSync 应为 false');
  checkEq(schema.validateDb(db).ok, true, '同步后整库校验通过');
});

test('19.4 幂等：二次同步零变化', function () {
  const db = buildLegacyDb();
  schema.syncCategoryCatalog(db);
  const snap = JSON.stringify(db);
  schema.syncCategoryCatalog(db);
  checkEq(JSON.stringify(db), snap, '二次同步不得有任何变化');
});

test('19.5 迁移不碰收入分类与用户自建分类（字段与相对顺序）', function () {
  const fx = buildLegacyDbWithUserCats();
  const incomeBefore = fx.db.categories.filter(function (c) { return c.kind === 'income'; })
    .map(function (c) { return c.id + '|' + c.sort; });
  schema.syncCategoryCatalog(fx.db);
  const incomeAfter = fx.db.categories.filter(function (c) { return c.kind === 'income'; })
    .map(function (c) { return c.id + '|' + c.sort; });
  check(deepEq(incomeAfter, incomeBefore), '收入分类的顺序与 sort 不应变动');
  fx.userCats.forEach(function (cat) {
    const after = byId(fx.db.categories, cat.id);
    checkEq(JSON.stringify(after), JSON.stringify(cat), '用户自建分类「' + cat.name + '」应逐字段原样');
  });
  checkEq(fx.db.categories[fx.db.categories.length - 1].id, 'ca_user_side', '用户自建分类仍排在最后');
});

test('19.6 ensureShape（导入/回灌链）同样重排', function () {
  const db = schema.ensureShape(buildLegacyDb());
  const expense = db.categories.filter(function (c) { return c.kind === 'expense' && c.system === true; });
  check(deepEq(expense.map(function (c) { return c.id; }), schema.seedExpenseOrder), '导入后数组顺序');
  checkEq(schema.categoryOrderNeedsSync(db.categories), false, '导入后不再判定需要重排');
  checkEq(schema.validateDb(db).ok, true, '导入后整库校验通过');
});

test('19.7 解析决胜随新顺序变化：健身→运动、日用品/超市→日用、买烟/买酒→烟酒（助手）、水果→水果（助手）', function () {
  checkEq(parseCategory('健身 30').categoryId, 'ca_sports', 'nl 健身');
  checkEq(parseCategory('日用品 20').categoryId, 'ca_daily', 'nl 日用品');
  checkEq(parseCategory('超市 50').categoryId, 'ca_daily', 'nl 超市');
  const cx = buildAssistantCx();
  const resolve = sandbox.XZB.Core.assistant.resolveCategory;
  checkEq(resolve('健身', 'expense', cx).id, 'ca_sports', '助手 健身');
  checkEq(resolve('日用品', 'expense', cx).id, 'ca_daily', '助手 日用品');
  checkEq(resolve('超市', 'expense', cx).id, 'ca_daily', '助手 超市');
  checkEq(resolve('买烟 20', 'expense', cx).id, 'ca_smoke', '助手 买烟');
  checkEq(resolve('买酒 30', 'expense', cx).id, 'ca_smoke', '助手 买酒');
  checkEq(resolve('水果 15', 'expense', cx).id, 'ca_fruit', '助手 水果');
});

test('19.8 常见歧义词归属不变：奶茶/零食/聚餐→餐饮、衣服/买鞋→购物、游戏→娱乐、机票/加油/油费→交通、家具/维修→居住', function () {
  checkEq(parseCategory('奶茶 15').categoryId, 'ca_food', '奶茶');
  checkEq(parseCategory('零食 10').categoryId, 'ca_food', '零食');
  checkEq(parseCategory('聚餐 100').categoryId, 'ca_food', '聚餐');
  checkEq(parseCategory('衣服 100').categoryId, 'ca_shopping', '衣服');
  checkEq(parseCategory('买鞋 200').categoryId, 'ca_shopping', '买鞋');
  checkEq(parseCategory('游戏 30').categoryId, 'ca_fun', '游戏');
  checkEq(parseCategory('游戏充值 68').categoryId, 'ca_game', '游戏充值');
  checkEq(parseCategory('机票 500').categoryId, 'ca_transport', '机票');
  checkEq(parseCategory('加油 200').categoryId, 'ca_transport', '加油');
  checkEq(parseCategory('油费 300').categoryId, 'ca_transport', '油费');
  checkEq(parseCategory('家具 500').categoryId, 'ca_home', '家具');
  checkEq(parseCategory('维修 100').categoryId, 'ca_home', '维修');
});

/* ============================== 汇总 ============================== */

console.log('\n=========================================');
console.log('通过 ' + passCount + ' / 失败 ' + failCount + ' / 观察项 ' + noteCount);
if (failCount === 0) {
  console.log('总结论：全绿 PASS');
} else {
  console.log('总结论：存在 FAIL，见上方 [FAIL] 明细');
}
console.log('=========================================');
process.exit(failCount === 0 ? 0 : 1);
