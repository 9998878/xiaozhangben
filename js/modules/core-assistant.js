/* 小账本 2.0 · js/core/assistant.js · owner: 助手（T-AS） */
(function (global) {
  'use strict';

  var XZB = global.XZB || (global.XZB = {});
  var core = XZB.core || (XZB.core = XZB.Core = XZB.Core || XZB.core || {});

  var MAX_BATCH = 20;
  var MAX_NOTE = 80;
  var MAX_TARGETS = 5;
  var MAX_ROWS = 20;
  var DRAFT_KEY = 'assistant.draft.v1';
  var DRAFT_TTL_MS = 24 * 3600 * 1000;

  var AI_KEY = 'xzb.ai.v1';
  var AI_VERSION = 1;
  var AI_MAX_BYTES = 4096;
  var AI_MAX_URL = 300;
  var AI_MAX_MODEL = 100;
  var AI_MAX_KEY = 300;
  var LLM_TIMEOUT_MS = 6000;

  var LLM_PLAN_TIMEOUT_MS = 20000;

  var LLM_PRESET_PLAN_TIMEOUT_MS = 12000;
  var LLM_SOFT_MS = 8000;
  var LLM_BUDGET_MS = 24000;

  var LLM_RETRY = 0;
  var LLM_BACKOFF_MS = 600;
  var LLM_RETRY_AFTER_CAP = 1500;
  var LLM_MAX_RAW = 512;
  var LLM_MAX_BODY = 4096;

  var LLM_MAX_TOKENS = 1500;
  var LLM_MAX_ACCOUNTS = 12;
  var LLM_MAX_CATEGORIES = 60;
  var LLM_NAME_MAX = 24;
  var LLM_MAX_CENTS = 999999999999;

  var AI_PRESET = {
    id: 'ovh-free',
    baseURL: 'https://oai.endpoints.kepler.ai.cloud.ovh.net/v1',
    model: 'Meta-Llama-3_3-70B-Instruct'
  };
  var LEGACY_PRESET = {
    baseURL: 'https://text.pollinations.ai/openai',
    model: 'openai'
  };

  var OTHER_CATEGORY_IDS = { 'ca_other_expense': true, 'ca_other_income': true };

  var E = {
    NO_AMOUNT: 'E_AS_NO_AMOUNT',
    AMBIGUOUS_ACCOUNT: 'E_AS_AMBIGUOUS_ACCOUNT',
    AMBIGUOUS_CATEGORY: 'E_AS_AMBIGUOUS_CATEGORY',
    TRANSFER_NEED_TO: 'E_AS_TRANSFER_NEED_TO',
    BATCH_TOO_LARGE: 'E_AS_BATCH_TOO_LARGE',
    DUP: 'E_AS_DUP',
    STALE: 'E_AS_STALE',
    TARGET_MISSING: 'E_AS_TARGET_MISSING',
    TARGET_MULTI: 'E_AS_TARGET_MULTI',
    CONFLICT_ID: 'E_AS_CONFLICT_ID',
    READONLY_STORAGE: 'E_AS_READONLY_STORAGE',
    INVALID: 'E_AS_INVALID',
    DATE_INVALID: 'E_AS_DATE',
    UNKNOWN: 'E_AS_UNKNOWN',

    NOT_CONFIGURED: 'E_AS_NOT_CONFIGURED',
    AI_DISABLED: 'E_AS_AI_DISABLED',
    NOT_ACKED: 'E_AS_NOT_ACKED',
    NET_CONFIG: 'E_AS_NET_CONFIG',
    NET_TIMEOUT: 'E_AS_NET_TIMEOUT',
    NET_RATE: 'E_AS_NET_RATE',
    NET_BAD: 'E_AS_NET_BAD',

    NET_OFFLINE: 'E_AS_NET_OFFLINE',

    MIXED: 'E_AS_NET_MIXED'
  };

  var M = {
    E_AS_NO_AMOUNT: '没听清金额，补一个数字就行（例如「午饭 35」）',
    E_AS_AMBIGUOUS_CATEGORY: '有多个分类对得上，选一个',
    E_AS_BATCH_TOO_LARGE: '一次最多记 20 笔，请分两次发给我',
    E_AS_DUP: '发现相似的账，确认还要记吗',
    E_AS_STALE: '这笔账刚刚被改过，请重新发起这次操作',
    E_AS_TARGET_MISSING: '没找到对应的账目，说清楚一点（日期/金额/分类）',
    E_AS_TARGET_MULTI: '有多笔都对得上，选一笔',
    E_AS_CONFLICT_ID: '这笔账已经存在且内容不同，已停止写入',
    E_AS_READONLY_STORAGE: '当前是临时存储模式，助手暂不写入，可先导出备份',
    E_AS_INVALID: '有字段不通过校验，已整批中止',
    E_AS_DATE: '日期对不上，说清楚是哪天',
    E_AS_UNKNOWN: '这句我还听不懂，换个说法或点下面的快捷入口',
    E_AS_NOT_CONFIGURED: '还没配置联网模型，当前是本地模式',
    E_AS_AI_DISABLED: '联网已关闭，当前是本地模式',
    E_AS_NOT_ACKED: '已配置联网模型：先同意隐私告知再联网（小助手或设置页均可）',
    E_AS_NET_CONFIG: '联网配置不完整或不合法（检查地址/模型/密钥）',
    E_AS_NET_TIMEOUT: '联网超时，已用本地模式继续',
    E_AS_NET_RATE: '模型太忙（限流），已用本地模式继续',
    E_AS_NET_BAD: '模型返回的内容看不懂，已用本地模式继续',
    E_AS_NET_OFFLINE: '当前没有网络，已用本地模式继续',
    E_AS_NET_MIXED: '网站是 https，接口地址不能填 http://（浏览器会当作混合内容拦掉），请换成 https:// 地址'
  };

  var TYPE_TEXT = { expense: '支出', income: '收入', transfer: '转账' };
  var WEEK_CN = ['日', '一', '二', '三', '四', '五', '六'];

  var SPLIT_RE = /[，,；;、\n]+/;

  var BRIDGE_RE = /(?:然后|还有|另外|再记(?:一笔)?|再加上|以及)\s*/;

  function dep(name) {
    return core[name] || null;
  }

  function datesApi() { return dep('dates'); }
  function moneyApi() { return dep('money'); }
  function nlApi() { return dep('nl'); }
  function schemaApi() { return dep('schema'); }

  function nowIso() {
    var api = datesApi();
    if (api && typeof api.nowIso === 'function') { return api.nowIso(); }
    return new Date().toISOString();
  }

  function todayStr() {
    var api = datesApi();
    if (api && typeof api.todayStr === 'function') { return api.todayStr(); }
    var d = new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  function nowTime() {
    var api = datesApi();
    if (api && typeof api.nowTime === 'function') { return api.nowTime(); }
    var d = new Date();
    return pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  function pad(n) { return n < 10 ? '0' + n : String(n); }

  function addDays(dateStr, delta) {
    var api = datesApi();
    if (api && typeof api.addDays === 'function') { return api.addDays(dateStr, delta); }
    var parts = String(dateStr).split('-');
    var d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    d.setDate(d.getDate() + delta);
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  function isValidDate(value) {
    var api = datesApi();
    if (api && typeof api.isValidDateStr === 'function') { return api.isValidDateStr(value); }
    return /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''));
  }

  function formatCents(cents) {
    var api = moneyApi();
    if (api && typeof api.formatCents === 'function') { return api.formatCents(cents, { sign: false }); }
    return '¥' + ((Number(cents) || 0) / 100).toFixed(2);
  }

  var CENTS_CACHE = {};
  var CENTS_CACHE_N = 0;
  var CENTS_CACHE_MAX = 256;

  function parseCents(text) {
    var raw = String(text || '');
    if (!raw) { return null; }
    if (Object.prototype.hasOwnProperty.call(CENTS_CACHE, raw)) { return CENTS_CACHE[raw]; }
    var out = null;
    var nl = nlApi();
    if (nl && typeof nl.parseAmount === 'function') {
      var res = nl.parseAmount(raw);
      if (res && res.ok) { out = res.cents; }
    }
    if (out === null) {
      var money = moneyApi();
      if (money && typeof money.parseAmount === 'function') {
        var mout = money.parseAmount(raw);
        if (mout && mout.ok) { out = mout.cents; }
        else if (typeof mout === 'number' && Number.isInteger(mout)) { out = mout; }
      }
    }

    if (CENTS_CACHE_N >= CENTS_CACHE_MAX) { CENTS_CACHE = {}; CENTS_CACHE_N = 0; }
    CENTS_CACHE[raw] = out;
    CENTS_CACHE_N += 1;
    return out;
  }

  function norm(text) {
    var s = String(text === undefined || text === null ? '' : text);
    if (s.normalize) { s = s.normalize('NFKC'); }
    return s.replace(/\s+/g, ' ').trim();
  }

  function short(str, limit) {
    var s = String(str || '');
    var cap = limit || MAX_NOTE;
    return s.length > cap ? s.slice(0, cap) : s;
  }

  function hash32(str) {
    var h = 0x811c9dc5;
    var s = String(str);
    for (var i = 0; i < s.length; i += 1) {
      h ^= s.charCodeAt(i);
      h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
    }
    return h.toString(36);
  }

  function contextOf(input) {
    var raw = input || {};
    var db = raw.db || {};
    var settings = raw.settings || db.settings || {};
    var books = Array.isArray(db.books) ? db.books : [];
    var bookId = raw.bookId || settings.activeBookId || '';
    var book = null;
    for (var i = 0; i < books.length; i += 1) {
      if (books[i] && books[i].id === bookId) { book = books[i]; break; }
    }
    if (!book && books.length) { book = books[0]; bookId = book.id; }
    var accounts = Array.isArray(db.accounts) ? db.accounts : [];
    var categories = Array.isArray(db.categories) ? db.categories : [];
    return {
      db: db,
      bookId: bookId,
      book: book,
      today: isValidDate(raw.today) ? raw.today : todayStr(),
      nowTime: /^\d{2}:\d{2}$/.test(String(raw.nowTime || '')) ? raw.nowTime : nowTime(),
      settings: settings,
      readonly: raw.readonly === true,

      insightsEnabled: settings.insightsEnabled !== false,
      accounts: accounts,
      categories: categories,
      liveAccounts: accounts.filter(function (a) { return a && a.archived !== true; }),
      liveCategories: categories.filter(function (c) { return c && c.hidden !== true; })
    };
  }

  function cxIndex(cx) {
    if (!cx || typeof cx !== 'object') { return null; }
    if (cx.__idx) { return cx.__idx; }
    var idx = {
      acct: Object.create(null), cat: Object.create(null),
      liveAcct: Object.create(null), liveCat: Object.create(null),
      recent: undefined, defAcct: undefined, tokens: null, txLen: 0
    };
    var i;
    var accounts = Array.isArray(cx.accounts) ? cx.accounts : [];
    for (i = 0; i < accounts.length; i += 1) {
      if (accounts[i] && accounts[i].id && !idx.acct[accounts[i].id]) { idx.acct[accounts[i].id] = accounts[i]; }
    }
    var categories = Array.isArray(cx.categories) ? cx.categories : [];
    for (i = 0; i < categories.length; i += 1) {
      if (categories[i] && categories[i].id && !idx.cat[categories[i].id]) { idx.cat[categories[i].id] = categories[i]; }
    }
    var liveA = Array.isArray(cx.liveAccounts) ? cx.liveAccounts : [];
    for (i = 0; i < liveA.length; i += 1) {
      if (liveA[i] && liveA[i].id && !idx.liveAcct[liveA[i].id]) { idx.liveAcct[liveA[i].id] = liveA[i]; }
    }
    var liveC = Array.isArray(cx.liveCategories) ? cx.liveCategories : [];
    for (i = 0; i < liveC.length; i += 1) {
      if (liveC[i] && liveC[i].id && !idx.liveCat[liveC[i].id]) { idx.liveCat[liveC[i].id] = liveC[i]; }
    }
    idx.txLen = ((cx.db && cx.db.transactions) || []).length;
    try {
      Object.defineProperty(cx, '__idx', { value: idx, enumerable: false, writable: true, configurable: true });
    } catch (e) { return idx;  }
    return idx;
  }

  function idxRefresh(idx, cx) {
    var n = ((cx.db && cx.db.transactions) || []).length;
    if (idx.txLen !== n) {
      idx.txLen = n;
      idx.recent = undefined;
      idx.defAcct = undefined;
    }
  }

  function accountById(cx, id) {
    var idx = cxIndex(cx);
    if (idx) { return idx.acct[id] || null; }
    return findIn(cx.accounts, id);
  }
  function categoryById(cx, id) {
    var idx = cxIndex(cx);
    if (idx) { return idx.cat[id] || null; }
    return findIn(cx.categories, id);
  }

  function findIn(list, id) {
    for (var i = 0; i < list.length; i += 1) {
      if (list[i] && list[i].id === id) { return list[i]; }
    }
    return null;
  }

  function accountName(cx, id) {
    var acct = accountById(cx, id);
    return acct ? String(acct.name || '账户') : '';
  }

  function categoryName(cx, id) {
    var cat = categoryById(cx, id);
    return cat ? String(cat.name || '分类') : '';
  }

  function recentAccountId(cx) {
    var idx = cxIndex(cx);
    if (idx) {
      idxRefresh(idx, cx);
      if (idx.recent !== undefined) { return idx.recent; }
    }
    var list = (cx.db && cx.db.transactions) || [];
    var best = null;
    var bestAt = '';
    for (var i = 0; i < list.length; i += 1) {
      var tx = list[i];
      if (!tx || tx.deleted === true || !tx.accountId) { continue; }
      if (idx ? !idx.liveAcct[tx.accountId] : !findIn(cx.liveAccounts, tx.accountId)) { continue; }
      var at = String(tx.createdAt || tx.updatedAt || tx.date || '');
      if (!best || at > bestAt) { best = tx.accountId; bestAt = at; }
    }
    if (idx) { idx.recent = best; }
    return best;
  }

  function defaultAccountId(cx) {
    var idx = cxIndex(cx);
    if (idx) {
      idxRefresh(idx, cx);
      if (idx.defAcct !== undefined) { return idx.defAcct; }
    }
    var fromSettings = cx.settings && cx.settings.defaultAccountId;
    var out = '';
    if (fromSettings && (idx ? idx.liveAcct[fromSettings] : findIn(cx.liveAccounts, fromSettings))) {
      out = fromSettings;
    } else {
      var recent = recentAccountId(cx);
      out = recent || (cx.liveAccounts.length ? cx.liveAccounts[0].id : '');
    }
    if (idx) { idx.defAcct = out; }
    return out;
  }

  function defaultToAccountId(cx, fromId) {
    var list = cx.liveAccounts || [];
    for (var i = 0; i < list.length; i += 1) {
      if (list[i] && list[i].id && list[i].id !== fromId) { return list[i].id; }
    }
    return '';
  }

  function fallbackCategoryId(cx, type) {
    if (type === 'income') { return 'ca_other_income'; }
    return 'ca_other_expense';
  }

  var INTENT_RULES = [

    { intent: 'undo', re: /^(撤销|撤回|回退|反悔|undo)/i },
    { intent: 'update', re: /(改成|改为|改到|修改|调成|换成|更正|改一下)/ },
    { intent: 'delete', re: /(删除|删掉|去掉|移除)(这|那|刚才|上一)?笔?|把.{1,6}删了|将.{1,6}删了/ },

    { intent: 'insight', re: /(为什么|啥原因|什么原因|差在哪|差在哪儿|多在哪|多在哪里|环比|贡献|变化)/ },
    { intent: 'insight', re: /(预算|超支|超不超|照这样|按这样|照这个花法|还能用|还能花)/ },
    { intent: 'insight', re: /(每天|一天|每日).{0,6}(少花|省)|(能省|省下)/ },
    { intent: 'insight', re: /(最大|最高|排行|最多).{0,6}(三笔|3笔|几笔|几条|哪些)/ },
    { intent: 'insight', re: /(趋势|走势|连续.{0,4}(涨|升|增))/ },

    { intent: 'insight', re: /(结构|分布|构成|是什么样的|什么样|长什么样)/ },
    { intent: 'insight', re: /(小钱|高频|容易忽略|零碎|零零碎碎)/ },

    { intent: 'insight', re: /^那?.{2,8}呢[?？]*$/ },
    { intent: 'query', re: /(超过|大于|高于|不到|低于|少于|不少于|至多|不多于)\s*\d+\s*(?:元|块)?\s*(?:的)?(支出|收入|花销|开销|转账|账)/ },

    { intent: 'query', re: /\d+(?:\.\d+)?\s*(?:元|块)?\s*(?:到|至)\s*\d+(?:\.\d+)?\s*(?:元|块)?\s*(?:的)?(支出|收入|花销|开销|转账|账)/ },
    { intent: 'query', re: /(多少|几笔|几笔账|统计|汇总|合计|平均|查询|查一下|查一查|看看.*(账|花|支出|收入)|排行|占比)/ }
  ];

  function detectIntent(text) {
    var s = norm(text);
    if (!s) { return 'unknown'; }

    var cents = parseCents(s);

    if (/^(请|帮我|帮忙)?记(一笔|一记|个|上|下|一笔账)/.test(s)) { return 'create'; }
    for (var i = 0; i < INTENT_RULES.length; i += 1) {
      if (INTENT_RULES[i].re.test(s)) { return INTENT_RULES[i].intent; }
    }

    if (/[?？]$/.test(s)) { return 'insight'; }
    if (cents) { return 'create'; }
    return 'unknown';
  }

  function guardText(s) {
    var guards = [];
    function guard(pattern) {
      s = s.replace(pattern, function (match) {
        guards.push(match);
        return '\u0001' + (guards.length - 1) + '\u0002';
      });
    }

    guard(/\d+\.\d+/g);

    guard(/\d{4}-\d{2}-\d{2}/g);
    guard(/\d{1,2}月\d{1,2}[日号]/g);
    guard(/\d{1,2}[:：]\d{2}/g);

    guard(/从[^，。；;\n]{0,12}?(?:转|转到|转到账)[^，。；;\n]{0,16}/g);
    return { s: s, guards: guards };
  }

  function splitSegments(text, cx) {
    var s = norm(text);
    if (!s) { return []; }

    var g = guardText(s);
    s = g.s;
    var guards = g.guards;

    var parts = s.split(SPLIT_RE);
    var out = [];
    for (var i = 0; i < parts.length; i += 1) {
      var chunk = parts[i];
      var bridges = chunk.split(BRIDGE_RE);
      for (var b = 0; b < bridges.length; b += 1) {
        var piece = restore(bridges[b], guards).trim();
        if (!piece) { continue; }
        if (!/\d/.test(piece) && out.length) {

          out[out.length - 1] = out[out.length - 1] + '，' + piece;
        } else {
          out.push(piece);
        }
      }
    }

    if (cx) {
      var expanded = [];
      for (var k = 0; k < out.length; k += 1) {
        var multi = splitAmountPairs(out[k], cx);
        for (var m = 0; m < multi.length; m += 1) { expanded.push(multi[m]); }
      }
      out = expanded;
    }
    return out;
  }

  function splitAmountPairs(piece, cx) {
    var g = guardText(piece);
    var re = /(\u0001\d+\u0002)|([\u4e00-\u9fa5A-Za-z]{1,12}?)(\d+(?:\.\d+)?)(块钱|元|块)?/g;
    var pairs = [];
    var m;
    while ((m = re.exec(g.s)) !== null) {
      if (m[1]) { continue;  }
      pairs.push({ start: m.index });
      if (pairs.length > MAX_BATCH) { return [piece]; }
    }
    if (pairs.length < 2) { return [piece]; }
    var segs = [];
    for (var i = 0; i < pairs.length; i += 1) {
      var from = i === 0 ? 0 : pairs[i].start;
      var to = i + 1 < pairs.length ? pairs[i + 1].start : g.s.length;
      var seg = restore(g.s.slice(from, to), g.guards).trim();
      if (!seg || !parseCents(seg) || !resolveCategory(seg, null, cx).ok) { return [piece]; }
      segs.push(seg);
    }
    return segs;
  }

  function restore(text, guards) {
    return String(text).replace(/\u0001(\d+)\u0002/g, function (all, idx) {
      var v = guards[Number(idx)];
      return v === undefined ? all : v;
    });
  }

  var TYPE_HINTS = {
    income: /(收入|工资|奖金|红包收|进账|到账|退款|报销到账|利息|分红|卖出|收到)/,
    expense: /(支出|花了|花费|消费|付了|买了|交|缴|充值)/,
    transfer: /(转账|转给|转到|还款|还信用卡|提现|转入|转出)/
  };

  function typeFromText(text) {
    var s = String(text || '');
    var hit = null;
    var order = ['transfer', 'income', 'expense'];
    for (var i = 0; i < order.length; i += 1) {
      if (TYPE_HINTS[order[i]].test(s)) {
        if (hit && hit !== order[i]) { return { type: hit, conflict: order[i] }; }
        hit = order[i];
      }
    }
    return { type: hit, conflict: null };
  }

  var EXTRA_ALIASES = {

    ca_food: ['吃饭', '午饭', '晚饭', '早饭', '外卖', '咖啡', '奶茶', '零食',
      '麦当劳', '肯德基', '\u661f\u5df4\u514b', '瑞幸', '喜茶', '奈雪', '烧烤', '火锅', '美团', '饿了么',
      '炒菜', '炒饭', '炒面', '米线', '米粉', '宵夜'],
    ca_transport: ['打车', '地铁', '公交', '高铁', '油费', '停车', '加油',
      '滴滴', '曹操', '叫车', '网约车', '火车票'],
    ca_shopping: ['购物', '网购', '买衣服', '超市', '淘宝', '京东', '拼多多', '盒马', '山姆', '电商'],
    ca_home: ['房租', '水电', '物业', '燃气', '宽带'],
    ca_fun: ['电影', '游戏', '演出', '会员', '旅游'],
    ca_health: ['看病', '买药', '体检'],
    ca_social: ['红包', '请客'],
    ca_salary: ['工资', '薪水'],
    ca_daily: ['日用', '纸巾', '洗衣液'],

    ca_snack: ['甜品', '蛋糕'],

    ca_veggie: ['买菜', '菜市场', '水果', '生鲜'],

    ca_books: ['书籍', '买书', '图书', '小说', '漫画', '纸质书', '电子书'],
    ca_gift_money: ['礼金', '随礼', '份子钱', '喜宴', '红包支出'],
    ca_gift: ['礼物', '礼品', '生日礼物', '节日礼物', '伴手礼'],
    ca_express: ['快递', '寄快递', '运费', '邮费', '顺丰', '菜鸟'],
    ca_topup: ['充值', '话费充值', '手机充值', '会员充值', '账户充值', '点卡', 'Q币'],
    ca_laundry: ['洗衣服', '洗衣', '干洗', '衣物洗护', '洗鞋'],
    ca_bathing: ['洗澡', '洗浴', '澡堂', '浴资'],
    ca_haircut: ['理发', '剪发', '美发', '烫发', '染发'],
    ca_electricity: ['电费', '购电', '充电费', '电量', '阶梯电价'],
    ca_aifee: ['AI', '人工智能', 'AI订阅', '大模型', 'ChatGPT', 'OpenAI', 'Claude', 'Gemini'],
    ca_documents: ['资料', '材料', '文档', '文件', '资料费', '文献', '论文下载'],
    ca_settings: ['设置', '系统设置', '软件设置', '配置服务']
  };

  var MERGED_ALIASES = null;
  function mergedAliases() {
    var nl = nlApi();
    var base = (nl && nl.categoryAliases && typeof nl.categoryAliases === 'object') ? nl.categoryAliases : null;
    if (!base) { return EXTRA_ALIASES; }
    if (MERGED_ALIASES) { return MERGED_ALIASES; }
    var out = {};
    var id;
    for (id in EXTRA_ALIASES) {
      if (Object.prototype.hasOwnProperty.call(EXTRA_ALIASES, id)) { out[id] = EXTRA_ALIASES[id].slice(); }
    }
    for (id in base) {
      if (!Object.prototype.hasOwnProperty.call(base, id) || !Array.isArray(base[id])) { continue; }
      var list = out[id] || (out[id] = []);
      for (var w = 0; w < base[id].length; w += 1) {
        var word = base[id][w];
        if (word && list.indexOf(word) < 0) { list.push(word); }
      }
    }
    MERGED_ALIASES = out;
    return out;
  }

  function isAsciiAlnumCh(ch) {
    return (ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z');
  }

  function isAllAsciiAlnum(s) {
    if (!s) { return false; }
    for (var i = 0; i < s.length; i++) {
      if (!isAsciiAlnumCh(s.charAt(i))) { return false; }
    }
    return true;
  }

  function aliasTokens(cx) {
    var idx = cxIndex(cx);
    if (idx && idx.tokens) { return idx.tokens; }
    var tokens = [];
    function push(cat, token) {
      if (!cat) { return; }
      var t = String(token || '').trim();
      if (!t) { return; }
      var lw = t.toLowerCase();
      tokens.push({ cat: cat, t: t, lw: lw.length === t.length ? lw : null, ascii: isAllAsciiAlnum(t) });
    }
    var cats = Array.isArray(cx.liveCategories) ? cx.liveCategories : [];
    for (var i = 0; i < cats.length; i += 1) {
      var cat = cats[i];
      if (!cat) { continue; }
      push(cat, cat.name);
      var aliases = Array.isArray(cat.aliases) ? cat.aliases : [];
      for (var a = 0; a < aliases.length; a += 1) { push(cat, aliases[a]); }
    }
    var extra = mergedAliases();
    for (var key in extra) {
      if (!Object.prototype.hasOwnProperty.call(extra, key)) { continue; }
      var target = idx ? (idx.cat[key] || null) : findIn(cx.categories, key);
      if (!target) { continue; }
      var list = extra[key];
      for (var j = 0; j < list.length; j += 1) { push(target, list[j]); }
    }
    if (idx) { idx.tokens = tokens; }
    return tokens;
  }

  function resolveCategory(text, kind, cx) {
    var s = String(text || '');
    var hay = s.toLowerCase();
    var ci = hay.length === s.length;
    var best = null;
    var bestLen = 0;
    var tokens = aliasTokens(cx);
    for (var i = 0; i < tokens.length; i += 1) {
      var tok = tokens[i];
      var cat = tok.cat;
      if (kind && cat.kind && cat.kind !== kind) { continue; }
      var pos = -1;
      if (ci && tok.lw) { pos = hay.indexOf(tok.lw); }
      if (pos < 0) { pos = s.indexOf(tok.t); }
      if (pos < 0) { continue; }

      if (tok.ascii) {
        var before = pos > 0 ? s.charAt(pos - 1) : '';
        if (isAsciiAlnumCh(before) || isAsciiAlnumCh(s.charAt(pos + tok.t.length))) { continue; }
      }
      if (tok.t.length > bestLen || (tok.t.length === bestLen && best && cat.sort < best.sort)) {
        best = cat;
        bestLen = tok.t.length;
      }
    }
    if (best) { return { ok: true, id: best.id, name: best.name, matched: bestLen }; }
    return { ok: false };
  }

  function resolveAccount(text, cx) {
    var s = String(text || '');
    var best = null;
    var bestLen = 0;
    for (var i = 0; i < cx.liveAccounts.length; i += 1) {
      var acct = cx.liveAccounts[i];
      var name = String(acct.name || '');
      if (!name) { continue; }
      if (s.indexOf(name) < 0) { continue; }
      if (name.length > bestLen) { best = acct; bestLen = name.length; }
    }
    if (best) { return { ok: true, id: best.id, name: best.name }; }
    var typeHints = [
      { re: /微信/, type: 'wechat' },
      { re: /支付宝/, type: 'alipay' },
      { re: /信用卡/, type: 'credit' },
      { re: /现金/, type: 'cash' },
      { re: /银行卡|借记卡/, type: 'debit' },
      { re: /储蓄/, type: 'savings' }
    ];
    for (var h = 0; h < typeHints.length; h += 1) {
      if (typeHints[h].re.test(s)) {
        var hits = cx.liveAccounts.filter(function (a) { return a.type === typeHints[h].type; });
        if (hits.length === 1) { return { ok: true, id: hits[0].id, name: hits[0].name }; }
        if (hits.length > 1) { return { ok: false, code: E.AMBIGUOUS_ACCOUNT, options: hits }; }
      }
    }
    return { ok: false };
  }

  function resolveBook(text, cx) {
    var s = String(text || '');
    var books = Array.isArray(cx.db.books) ? cx.db.books : [];
    for (var i = 0; i < books.length; i += 1) {
      var book = books[i];
      if (book && book.name && s.indexOf(String(book.name)) >= 0) {
        return { ok: true, id: book.id, name: book.name };
      }
    }
    return { ok: false, id: cx.bookId };
  }

  function weekendRange(cx, offset) {
    var wr = weekRange(cx, offset);
    var sat = addDays(wr.from, 5);
    var tag = offset === 0 ? '本' : (offset === -1 ? '上' : '下');
    return { key: offset === 0 ? 'weekend' : (offset === -1 ? 'lweekend' : 'nweekend'), from: sat, to: sat, label: tag + '周末（' + sat.slice(5).replace('-', '月') + '）' };
  }

  function resolveRange(text, cx) {
    var s = String(text || '');
    var today = cx.today;

    if (/今天|今日/.test(s)) { return { key: 'today', from: today, to: today, label: '今天' }; }
    if (/昨天|昨日/.test(s)) { var y = addDays(today, -1); return { key: 'yesterday', from: y, to: y, label: '昨天' }; }
    if (/大前天/.test(s)) { var d3 = addDays(today, -3); return { key: 'd3', from: d3, to: d3, label: '大前天' }; }
    if (/前天/.test(s)) { var q = addDays(today, -2); return { key: 'before', from: q, to: q, label: '前天' }; }

    var nl = nlApi();
    if (nl && typeof nl.resolveDay === 'function') {
      var day = nl.resolveDay(s, { today: today });
      if (day && day.ok) { return { key: 'day', from: day.date, to: day.date, label: day.raw }; }
    }
    if (/上周末/.test(s)) { return weekendRange(cx, -1); }
    if (/下周末/.test(s)) { return weekendRange(cx, 1); }
    if (/本周末|这周末|周末/.test(s)) { return weekendRange(cx, 0); }
    if (/上上周/.test(s)) { return weekRange(cx, -2); }
    if (/本周|这周|这星期/.test(s)) { return weekRange(cx, 0); }
    if (/上周|上个星期|上星期/.test(s)) { return weekRange(cx, -1); }
    if (/下周|下星期|下个星期|下礼拜|下个礼拜/.test(s)) { return weekRange(cx, 1); }
    if (/上上个月|上上月/.test(s)) { return monthRangeOf(cx, -2); }
    if (/上个月|上月/.test(s)) { return monthRangeOf(cx, -1); }
    if (/这个月|本月|这月/.test(s)) { return monthRangeOf(cx, 0); }
    if (/下个月|下月/.test(s)) { return monthRangeOf(cx, 1); }
    if (/今年|本年/.test(s)) {
      var y0 = today.slice(0, 4);
      return { key: 'year', from: y0 + '-01-01', to: today.slice(0, 4) + '-12-31', label: y0 + ' 年' };
    }
    if (/去年/.test(s)) {
      var y1 = String(Number(today.slice(0, 4)) - 1);
      return { key: 'lyear', from: y1 + '-01-01', to: y1 + '-12-31', label: y1 + ' 年' };
    }
    if (/前年/.test(s)) {
      var y2 = String(Number(today.slice(0, 4)) - 2);
      return { key: 'lyear2', from: y2 + '-01-01', to: y2 + '-12-31', label: y2 + ' 年' };
    }
    if (/近\s*7\s*天|最近一周|近一周/.test(s)) { return { key: '7d', from: addDays(today, -6), to: today, label: '近 7 天' }; }
    if (/近\s*30\s*天|最近一个月|近一月/.test(s)) { return { key: '30d', from: addDays(today, -29), to: today, label: '近 30 天' }; }

    var ymd = s.match(/(\d{4})[-年/](\d{1,2})(?:[-月/](\d{1,2})[日号]?)?/);
    if (ymd) {
      var y = Number(ymd[1]);
      var m = Number(ymd[2]);
      if (ymd[3]) {
        var day = Number(ymd[3]);
        var str = y + '-' + pad(m) + '-' + pad(day);
        return { key: 'day', from: str, to: str, label: str.slice(5).replace('-', '月') + '日' };
      }
      return monthBlock(y, m);
    }
    var md = s.match(/(\d{1,2})月(?:份)?(?:\s*(\d{1,2})[日号])?/);
    if (md) {
      var mm = Number(md[1]);
      if (mm >= 1 && mm <= 12) {
        if (md[2]) {
          var dd = Number(md[2]);
          var full = today.slice(0, 4) + '-' + pad(mm) + '-' + pad(dd);
          return { key: 'day', from: full, to: full, label: pad(mm) + '月' + pad(dd) + '日' };
        }
        return monthBlock(Number(today.slice(0, 4)), mm);
      }
    }
    var fb = monthRangeOf(cx, 0);
    fb.fallback = true;
    return fb;
  }

  function monthBlock(year, month) {
    var from = year + '-' + pad(month) + '-01';
    var end = new Date(year, month, 0);
    var to = year + '-' + pad(month) + '-' + pad(end.getDate());
    return { key: 'month', from: from, to: to, label: year + ' 年 ' + month + ' 月', month: year + '-' + pad(month) };
  }

  function monthRangeOf(cx, offset) {
    var base = cx.today.slice(0, 7).split('-');
    var d = new Date(Number(base[0]), Number(base[1]) - 1 + offset, 1);
    var year = d.getFullYear();
    var month = d.getMonth() + 1;
    var block = monthBlock(year, month);
    block.label = (offset === 0 ? '本月' : (offset === 1 ? '下月' : '上月')) + '（' + year + ' 年 ' + month + ' 月）';
    block.key = offset === 0 ? 'thisMonth' : (offset === 1 ? 'nextMonth' : 'lastMonth');
    return block;
  }

  function weekRange(cx, offset) {
    var api = datesApi();
    var start;
    if (api && typeof api.startOfWeek === 'function') {
      start = api.startOfWeek(cx.today);
    } else {
      var parts = cx.today.split('-');
      var d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
      var dow = (d.getDay() + 6) % 7;
      d.setDate(d.getDate() - dow);
      start = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    }
    var from = offset === 0 ? start : addDays(start, 7 * offset);
    var to = addDays(from, 6);
    return { key: offset === 0 ? 'week' : (offset === 1 ? 'nweek' : 'lweek'), from: from, to: to, label: (offset === 0 ? '本周' : (offset === 1 ? '下周' : '上周')) + '（' + from.slice(5) + '–' + to.slice(5) + '）' };
  }

  function fingerprint(text, cx, salt) {
    return 'ap_' + hash32(norm(text) + '|' + cx.today + '|' + cx.bookId + '|' + String(salt || ''));
  }

  function idFor(planId, index) {
    return 'tx_' + hash32(planId + '#' + index) + '_' + index.toString(36);
  }

  function dateLabel(cx, date) {
    if (!date) { return ''; }
    if (date === cx.today) { return '今天'; }
    if (date === addDays(cx.today, -1)) { return '昨天'; }
    if (date === addDays(cx.today, -2)) { return '前天'; }
    var parts = date.split('-');
    var d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    var base = cx.today.split('-');
    var b = new Date(Number(base[0]), Number(base[1]) - 1, Number(base[2]));
    var diff = Math.round((d - b) / 86400000);
    if (diff > 0) { return parts[1] + '月' + parts[2] + '日（' + diff + ' 天后）'; }
    return parts[1] + '月' + parts[2] + '日（周' + WEEK_CN[d.getDay()] + '）';
  }

  function nlContext(cx, type) {
    return {
      today: cx.today,
      nowTime: cx.nowTime,
      accounts: cx.liveAccounts,
      categories: cx.liveCategories,
      activeBookId: cx.bookId,
      defaults: {
        type: type === 'income' ? 'income' : 'expense',
        accountId: defaultAccountId(cx),
        categoryId: cx.settings && type === 'income' ? cx.settings.defaultIncomeCategoryId : cx.settings && cx.settings.defaultExpenseCategoryId
      }
    };
  }

  function buildItem(segText, cx, planId, index) {
    var nl = nlApi();
    var hint = typeFromText(segText);
    var baseType = hint.type || 'expense';
    var item = {
      id: idFor(planId, index),
      index: index,
      raw: segText,
      type: baseType,
      amountCents: 0,
      accountId: '',
      toAccountId: '',
      categoryId: '',
      date: cx.today,
      time: cx.nowTime,
      note: '',
      tags: [],
      source: 'nl',
      defaulted: {},
      issues: [],
      matches: null,
      confidence: 0,

      warnings: [],
      candidates: null
    };

    var parsed = null;
    if (nl && typeof nl.parse === 'function') {
      try {
        parsed = nl.parse(segText, nlContext(cx, baseType));
      } catch (error) {
        parsed = null;
      }
    }

    if (parsed && parsed.ok && parsed.best) {
      var best = parsed.best;
      item.type = best.type || baseType;
      item.amountCents = Number(best.cents) || 0;
      item.date = best.date || cx.today;
      item.time = best.time || cx.nowTime;
      item.note = short(best.note || stripKnown(segText), MAX_NOTE);
      item.tags = Array.isArray(best.tags) ? best.tags.slice() : [];
      item.accountId = best.accountId || '';
      item.categoryId = best.categoryId || '';
      item.toAccountId = best.toAccountId || '';
      item.matches = best.matches || null;
      item.confidence = Number(best.confidence) || 0;
      item.warnings = Array.isArray(parsed.warnings) ? parsed.warnings.slice() : [];
      item.candidates = Array.isArray(parsed.candidates) && parsed.candidates.length > 1 ? parsed.candidates.slice() : null;
    } else {
      var partial = parsed && parsed.partial ? parsed.partial : null;
      if (partial) {
        item.type = partial.type || baseType;
        item.amountCents = Number(partial.cents || partial.amountCents) || 0;
        item.date = partial.date || cx.today;
        item.time = partial.time || cx.nowTime;
        item.note = short(partial.note || stripKnown(segText), MAX_NOTE);
        item.accountId = partial.accountId || '';
        item.categoryId = partial.categoryId || '';
      } else {
        item.amountCents = parseCents(segText) || 0;
        item.note = short(stripKnown(segText), MAX_NOTE);
      }
    }

    if (!item.amountCents) {
      item.issues.push({ field: 'amount', code: E.NO_AMOUNT, message: M.E_AS_NO_AMOUNT });
    }

    if (hint.conflict) {
      item.issues.push({ field: 'type', code: E.UNKNOWN, message: '收支类型有冲突，选一个', options: ['expense', 'income'] });
    }

    if (!item.accountId || !findIn(cx.liveAccounts, item.accountId)) {
      item.accountId = defaultAccountId(cx);
      item.defaulted.account = true;
    }
    if (!findIn(cx.liveAccounts, item.accountId)) {
      item.issues.push({ field: 'accountId', code: E.AMBIGUOUS_ACCOUNT, message: '还没有可用账户，先在小账本里添加一个' });
    }

    if (item.type === 'transfer') {
      item.categoryId = '';
      if (!item.toAccountId && item.accountId) {
        var toGuess = guessToAccount(segText, cx, item.accountId);
        if (toGuess) { item.toAccountId = toGuess; item.defaulted.toAccount = false; }
      }
      if ((!item.toAccountId || item.toAccountId === item.accountId) && item.accountId) {
        var autoTo = defaultToAccountId(cx, item.accountId);
        if (autoTo) { item.toAccountId = autoTo; item.defaulted.toAccount = true; }
      }
      if (!item.toAccountId) {
        item.issues.push({
          field: 'toAccountId',
          code: E.TRANSFER_NEED_TO,
          message: '转账需要两个账户，先在小账本里再添加一个账户'
        });
      }
    }

    if (item.type !== 'transfer') {
      var kind = item.type === 'income' ? 'income' : 'expense';
      var cat = item.categoryId ? categoryById(cx, item.categoryId) : null;
      if (!cat || cat.kind !== kind) {
        var guessed = resolveCategory(segText, kind, cx);
        if (guessed.ok) {
          item.categoryId = guessed.id;
        } else {
          item.categoryId = fallbackCategoryId(cx, item.type);
          item.defaulted.category = true;
        }
      }
    }

    if (!isValidDate(item.date)) {
      item.date = cx.today;
      item.issues.push({ field: 'date', code: E.DATE_INVALID, message: M.E_AS_DATE });
    }
    if (item.date > addDays(cx.today, 366) || item.date < '2000-01-01') {
      item.issues.push({ field: 'date', code: E.DATE_INVALID, message: '日期超出可记账范围' });
    }
    if (item.date > cx.today) {
      item.future = true;
    }

    item.note = short(item.note, MAX_NOTE);
    if (!item.note) { item.note = short(stripKnown(segText), MAX_NOTE); }
    return item;
  }

  function guessToAccount(text, cx, fromId) {
    var m = String(text).match(/(?:到|至|给|进|转入)\s*([\u4e00-\u9fa5A-Za-z0-9]{1,8})$/);
    var tail = m ? m[1] : '';
    if (tail) {
      var hit = null;
      for (var i = 0; i < cx.liveAccounts.length; i += 1) {
        var name = String(cx.liveAccounts[i].name || '');
        if (name && (tail.indexOf(name) >= 0 || name.indexOf(tail) >= 0) && cx.liveAccounts[i].id !== fromId) {
          hit = cx.liveAccounts[i].id;
          break;
        }
      }
      if (hit) { return hit; }
    }
    return '';
  }

  function stripKnown(text) {
    var s = norm(text);
    s = s.replace(/^(请|帮我|帮忙|记一笔|记账|记一下|记录|添加|新增)\s*/g, '');
    s = s.replace(/(花了|花费|消费|付了|买了|收入|收到|支出|转账)/g, '');
    s = s.replace(/[¥￥]\s*\d+(?:\.\d+)?\s*(?:元|块|块钱|毛|角|分)?/g, '');
    s = s.replace(/\d+(?:\.\d+)?\s*(?:元|块钱|块|人民币|rmb)/gi, '');
    s = s.replace(/(从|用|在)\s*[\u4e00-\u9fa5]{2,6}(微信|支付宝|信用卡|现金|银行卡)/g, '');
    s = s.replace(/(今天|昨天|前天|上午|中午|下午|晚上|早上|上周[一二三四五六日天]?|本周[一二三四五六日天]?)/g, '');
    s = s.replace(/[,，。；;、\s]+/g, ' ').trim();
    return s;
  }

  function previewRows(plan, cx) {
    var rows = [];
    var expense = 0;
    var income = 0;
    var transfer = 0;
    var warnings = [];
    var items = plan && plan.items ? plan.items : [];
    for (var i = 0; i < items.length; i += 1) {
      var item = items[i];
      if (!item.issues.length) {
        if (item.type === 'expense') { expense += item.amountCents; }
        if (item.type === 'income') { income += item.amountCents; }
      }
      if (item.type === 'transfer') { transfer += 1; }
      rows.push({
        index: i + 1,
        id: item.id,
        type: item.type,
        typeText: TYPE_TEXT[item.type] || '支出',
        amountCents: item.amountCents,
        amountText: formatCents(item.amountCents),
        categoryId: item.categoryId,
        categoryText: item.type === 'transfer' ? '—' : categoryName(cx, item.categoryId),
        dateText: dateLabel(cx, item.date),
        time: item.time,
        note: item.note,
        defaulted: item.defaulted,
        future: !!item.future,
        issues: item.issues.slice(),
        dup: !!item.dupOf,
        warnings: (item.warnings || []).slice()
      });
      var j;
      for (j = 0; j < item.issues.length; j += 1) { warnings.push('第 ' + (i + 1) + ' 笔：' + item.issues[j].message); }

      var iw = item.warnings || [];
      for (j = 0; j < iw.length; j += 1) { warnings.push('第 ' + (i + 1) + ' 笔：' + iw[j]); }
      if (item.candidates && item.candidates.length > 1) { warnings.push('第 ' + (i + 1) + ' 笔可能有多种理解，已按最可能的一种记账，请核对'); }
      if (item.confidence > 0 && item.confidence < 0.45) { warnings.push('第 ' + (i + 1) + ' 笔识别把握较低，请核对金额与分类'); }
      if (item.dupOf) { warnings.push('第 ' + (i + 1) + ' 笔和已有账目很像，确认后再保存'); }
      if (item.future) { warnings.push('第 ' + (i + 1) + ' 笔是未来日期，请确认'); }
    }
    return {
      rows: rows,
      totals: {
        count: items.length,
        expenseCents: expense,
        incomeCents: income,
        netCents: income - expense,
        transferCount: transfer
      },
      warnings: dedupe(warnings),
      blocked: items.some(function (it) { return it.issues.length > 0; })
    };
  }

  function dedupe(list) {
    var out = [];
    for (var i = 0; i < list.length; i += 1) {
      if (list[i] && out.indexOf(list[i]) < 0) { out.push(list[i]); }
    }
    return out;
  }

  var submitSeq = 0;

  function submitNonce() {
    submitSeq += 1;
    return 's' + submitSeq + 't' + Date.now();
  }

  function parseCreate(text, cx) {
    var segments = splitSegments(text, cx);
    if (!segments.length) {
      return { ok: false, code: E.UNKNOWN, message: M.E_AS_UNKNOWN };
    }
    if (segments.length > MAX_BATCH) {
      return { ok: false, code: E.BATCH_TOO_LARGE, message: M.E_AS_BATCH_TOO_LARGE };
    }
    var planId = fingerprint(text, cx, submitNonce());
    var plan = {
      id: planId,
      kind: 'create',
      bookId: cx.bookId,
      raw: norm(text),
      createdAt: nowIso(),
      forced: false,
      items: []
    };
    for (var i = 0; i < segments.length; i += 1) {
      plan.items.push(buildItem(segments[i], cx, planId, i));
    }
    markDuplicates(plan, cx);
    return { ok: true, plan: plan, segments: segments };
  }

  function noteSimilar(a, b) {
    var x = String(a || '').replace(/[\s，。；;、,.!！?？]+/g, '');
    var y = String(b || '').replace(/[\s，。；;、,.!！?？]+/g, '');
    if (x.length < 2 || y.length < 2) { return false; }
    return x === y || x.indexOf(y) >= 0 || y.indexOf(x) >= 0;
  }

  function markDuplicates(plan, cx) {
    var list = (cx.db.transactions || []).filter(function (tx) { return tx && tx.deleted !== true; });
    for (var i = 0; i < plan.items.length; i += 1) {
      var item = plan.items[i];
      if (item.issues.length || !item.amountCents) { continue; }
      for (var j = 0; j < list.length; j += 1) {
        var tx = list[j];
        if (tx.bookId !== plan.bookId) { continue; }
        if (tx.type !== item.type) { continue; }
        if (tx.date !== item.date) { continue; }
        if (Number(tx.amountCents) !== item.amountCents) { continue; }
        if ((tx.categoryId || '') !== (item.categoryId || '')) { continue; }
        if (OTHER_CATEGORY_IDS[item.categoryId || ''] && !noteSimilar(item.note, tx.note)) { continue; }
        item.dupOf = tx.id;
        break;
      }
    }
  }

  function findTargets(text, cx, state) {
    var s = norm(text);
    var recent = state && Array.isArray(state.recentIds) ? state.recentIds.slice() : [];
    var list = [];
    var i;
    var ids = [];

    var explicit = s.match(/tx_[a-z0-9_]+/i);
    if (explicit) {
      var one = findIn(cx.db.transactions || [], explicit[0]);
      if (one) { return { ok: true, matches: [one], exact: true }; }
    }

    for (i = 0; i < recent.length; i += 1) {
      var hitRecent = findIn(cx.db.transactions || [], recent[i]);
      if (hitRecent && hitRecent.deleted !== true) { ids.push(hitRecent); }
    }

    var directive = String(s).replace(/(改成|改为|调成|换成|更正为|变成)\s*[^，,；;、\s]*$/, '');
    var basis = directive === s ? s : directive;
    var cents = parseCents(basis);
    var kind = typeFromText(s).type;

    var rr = resolveRange(basis, cx);
    var range = rr.fallback ? null : rr;
    var cat = resolveCategory(s, kind || null, cx);
    var pool = (cx.db.transactions || []).filter(function (tx) {
      if (!tx || tx.deleted === true) { return false; }
      if (tx.bookId !== cx.bookId) { return false; }
      if (cents && Number(tx.amountCents) !== cents) { return false; }
      if (kind && tx.type !== kind) { return false; }
      if (range && (tx.date < range.from || tx.date > range.to)) { return false; }
      if (cat.ok && (tx.categoryId || '') !== cat.id) { return false; }
      return true;
    });

    if (!cents && !kind && !range && !cat.ok && ids.length) {
      return { ok: true, matches: ids.slice(0, MAX_TARGETS), exact: ids.length === 1 };
    }
    if (!cents && !kind && !range && !cat.ok) {

      var todayList = (cx.db.transactions || []).filter(function (tx) {
        return tx && tx.deleted !== true && tx.bookId === cx.bookId && tx.date === cx.today;
      }).sort(function (a, b) { return String(b.createdAt || '').localeCompare(String(a.createdAt || '')); });
      if (todayList.length) { return { ok: true, matches: [todayList[0]], exact: true }; }
      return { ok: false, code: E.TARGET_MISSING, message: M.E_AS_TARGET_MISSING };
    }
    pool.sort(function (a, b) {
      var da = String(a.date) + ' ' + String(a.time || '');
      var db2 = String(b.date) + ' ' + String(b.time || '');
      return db2.localeCompare(da);
    });
    if (!pool.length) { return { ok: false, code: E.TARGET_MISSING, message: M.E_AS_TARGET_MISSING }; }
    return { ok: true, matches: pool.slice(0, MAX_TARGETS), exact: pool.length === 1, more: pool.length > MAX_TARGETS };
  }

  function buildUpdatePlan(text, target, cx) {
    var s = norm(text);
    var planId = fingerprint('upd|' + target.id + '|' + s, cx, target.updatedAt || '');
    var replaceText = (String(s).match(/(?:改成|改为|调成|换成|更正为|变成)\s*([^，,；;、\s]+)/) || [])[1] || '';
    var cents = parseCents(replaceText) || parseCents(s);
    var cat = resolveCategory(s, target.type, cx);
    var acct = resolveAccount(s, cx);

    var rre = replaceText ? resolveRange(replaceText, cx) : null;
    var rr = (rre && !rre.fallback) ? rre : resolveRange(s, cx);
    var range = rr.fallback ? null : rr;
    var dateish = replaceText && /(\d+\s*[日号]|[明今昨前大后]天|周[一二三四五六日天末]|星期[一二三四五六日天])/.test(replaceText);
    var newType = typeFromText(s).type;
    var patch = {};
    var issues = [];

    if (dateish && !(rre && !rre.fallback)) {
      issues.push({ field: 'date', code: E.DATE_INVALID, message: M.E_AS_DATE });
    }
    if (cents && cents !== Number(target.amountCents)) { patch.amountCents = cents; }
    if (cat.ok && cat.id !== target.categoryId) { patch.categoryId = cat.id; }
    if (acct.ok && acct.id !== target.accountId) { patch.accountId = acct.id; }
    if (range && range.from === range.to && range.from !== target.date) { patch.date = range.from; }
    if (!patch.amountCents && !patch.categoryId && !patch.accountId && !patch.date) {

      if (newType && newType !== target.type && !issues.length) {
        return {
          ok: true,
          plan: {
            id: planId,
            kind: 'update',
            bookId: target.bookId,
            raw: s,
            createdAt: nowIso(),
            forced: false,
            items: [],
            edit: { ids: [target.id], patch: {}, replaceType: newType, base: snapshotOf(target) }
          }
        };
      }
      if (!issues.length) { issues.push({ field: 'patch', code: E.UNKNOWN, message: '没听出要改哪个字段（金额/分类/账户/日期）' }); }
    }
    var values = Object.assign({}, target, patch, { updatedAt: nowIso() });
    if (issues.length) {
      return { ok: false, code: issues[0].code || E.UNKNOWN, message: issues[0].message, target: target };
    }
    return {
      ok: true,
      plan: {
        id: planId,
        kind: 'update',
        bookId: target.bookId,
        raw: s,
        createdAt: nowIso(),
        forced: false,
        items: [],
        edit: {
          ids: [target.id],
          patch: patch,
          base: snapshotOf(target),
          values: values,
          replaceType: (newType && newType !== target.type) ? newType : null
        }
      }
    };
  }

  function snapshotOf(tx) {
    return {
      id: tx.id, updatedAt: tx.updatedAt || '', amountCents: tx.amountCents,
      type: tx.type, categoryId: tx.categoryId, accountId: tx.accountId,
      toAccountId: tx.toAccountId, date: tx.date, time: tx.time, note: tx.note
    };
  }

  function buildDeletePlan(target, cx) {
    return {
      id: fingerprint('del|' + target.id, cx, target.updatedAt || ''),
      kind: 'delete',
      bookId: target.bookId,
      raw: target.id,
      createdAt: nowIso(),
      forced: false,
      items: [],
      edit: { ids: [target.id], base: snapshotOf(target) }
    };
  }

  function txOfItem(item, plan, cx) {
    var schema = schemaApi();
    var input = {
      id: item.id,
      bookId: plan.bookId,
      type: item.type,
      amountCents: item.amountCents,
      accountId: item.accountId,
      toAccountId: item.type === 'transfer' ? item.toAccountId : null,
      categoryId: item.type === 'transfer' ? null : item.categoryId,
      date: item.date,
      time: item.time,
      note: short(item.note, MAX_NOTE),
      tags: item.tags || [],
      photoIds: [],

      source: item.source === 'remote' ? 'remote' : 'nl',
      reimburse: 'none'
    };
    if (schema && typeof schema.createTransaction === 'function') {
      return schema.createTransaction(input, nowIso());
    }
    return input;
  }

  function preflight(plan, cx) {
    var schema = schemaApi();
    var errors = [];
    var warnings = [];
    var items = plan && plan.items ? plan.items : [];
    var existing = [];
    var i;

    for (i = 0; i < items.length; i += 1) {
      var item = items[i];
      if (item.issues.length) {
        errors.push({ index: i, field: item.issues[0].field, code: item.issues[0].code, message: item.issues[0].message });
      }
    }
    if (plan.kind === 'update') {
      var target = findIn(cx.db.transactions || [], plan.edit.ids[0]);
      if (!target) { errors.push({ index: 0, field: 'id', code: E.STALE, message: M.E_AS_STALE }); }
      else if (plan.edit.base && plan.edit.base.updatedAt && target.updatedAt !== plan.edit.base.updatedAt) {
        errors.push({ index: 0, field: 'updatedAt', code: E.STALE, message: M.E_AS_STALE });
      }
    }
    if (plan.kind === 'update' && plan.edit && !errors.length) {
      var nextBase = findIn(cx.db.transactions || [], plan.edit.ids[0]);
      if (nextBase) {
        var next = Object.assign({}, nextBase, plan.edit.patch || {});
        var rt = plan.edit.replaceType;
        if (rt && rt !== nextBase.type) {
          next.type = rt;
          next.id = idFor(plan.id, 0);
          next.deleted = false;
          next.deletedAt = null;
          if (rt === 'transfer') { next.categoryId = null; }
          else {
            next.toAccountId = null;
            if (!next.categoryId) { next.categoryId = fallbackCategoryId(cx, rt); }
          }
        }
        if (schema && typeof schema.validateTransaction === 'function') {
          var vres = schema.validateTransaction(next, { today: cx.today });
          if (!vres.ok) {
            var vfirst = vres.errors && vres.errors[0];
            errors.push({
              index: 0,
              field: vfirst ? vfirst.field : 'id',
              code: (vfirst && vfirst.code) || E.INVALID,
              message: '修改后不合法：' + fieldText(vfirst && vfirst.field)
            });
          }
        }
      }
    }
    if (plan.kind === 'delete') {
      var del = findIn(cx.db.transactions || [], plan.edit.ids[0]);
      if (!del || del.deleted === true) { errors.push({ index: 0, field: 'id', code: E.TARGET_MISSING, message: M.E_AS_TARGET_MISSING }); }
      else if (plan.edit.base && plan.edit.base.updatedAt && del.updatedAt !== plan.edit.base.updatedAt) {
        errors.push({ index: 0, field: 'updatedAt', code: E.STALE, message: M.E_AS_STALE });
      }
    }

    if (plan.kind === 'create') {
      for (i = 0; i < items.length; i += 1) {
        if (items[i].issues.length) { continue; }
        var tx = txOfItem(items[i], plan, cx);
        if (schema && typeof schema.validateTransaction === 'function') {
          var check = schema.validateTransaction(tx, { today: cx.today });
          if (!check.ok) {
            var first = check.errors && check.errors[0];
            errors.push({
              index: i,
              field: first ? first.field : 'id',
              code: (first && first.code) || E.INVALID,
              message: '第 ' + (i + 1) + ' 笔：' + fieldText(first && first.field) + '不合法'
            });
            continue;
          }
        }
        var exist = findIn(cx.db.transactions || [], tx.id);
        if (exist) {
          if (exist.deleted === true) {

          } else if (sameTx(exist, tx)) { existing.push({ index: i, id: tx.id, same: true }); }
          else { errors.push({ index: i, field: 'id', code: E.CONFLICT_ID, message: M.E_AS_CONFLICT_ID }); }
        }
      }
    }
    return { ok: errors.length === 0, errors: errors, warnings: warnings, existing: existing };
  }

  function fieldText(field) {
    var map = {
      id: '编号', bookId: '账本', type: '类型', amountCents: '金额', accountId: '账户',
      toAccountId: '转入账户', categoryId: '分类', date: '日期', time: '时间', note: '备注'
    };
    return map[field] || String(field || '字段');
  }

  function sameTx(a, b) {
    var keys = ['bookId', 'type', 'amountCents', 'accountId', 'toAccountId', 'categoryId', 'date', 'time', 'note'];
    for (var i = 0; i < keys.length; i += 1) {
      if (String(a[keys[i]] === null || a[keys[i]] === undefined ? '' : a[keys[i]]) !==
          String(b[keys[i]] === null || b[keys[i]] === undefined ? '' : b[keys[i]])) { return false; }
    }
    return a.deleted !== true;
  }

  function applyPlan(plan, working, cx) {
    var result = { ok: true, created: [], updated: [], deleted: [], skipped: [] };
    if (!working || !Array.isArray(working.transactions)) {
      return { ok: false, code: E.UNKNOWN, message: '数据结构不完整' };
    }
    if (plan.kind === 'create') {
      for (var i = 0; i < plan.items.length; i += 1) {
        var item = plan.items[i];
        if (item.issues.length) { continue; }
        var tx = txOfItem(item, plan, cx);
        var exist = findIn(working.transactions, tx.id);
        if (exist && exist.deleted === true) {

          working.transactions[working.transactions.indexOf(exist)] = tx;
          result.created.push(tx.id);
          continue;
        }
        if (exist && sameTx(exist, tx)) { result.skipped.push(tx.id); continue; }
        working.transactions.push(tx);
        result.created.push(tx.id);
      }
      return result;
    }
    if (plan.kind === 'update') {
      var target = findIn(working.transactions, plan.edit.ids[0]);
      if (!target) { return { ok: false, code: E.STALE, message: M.E_AS_STALE }; }

      if (target.deleted === true) { return { ok: false, code: E.TARGET_MISSING, message: M.E_AS_TARGET_MISSING }; }
      if (plan.edit.base && plan.edit.base.updatedAt && target.updatedAt !== plan.edit.base.updatedAt) {
        return { ok: false, code: E.STALE, message: M.E_AS_STALE };
      }
      if (plan.edit.replaceType && plan.edit.replaceType !== target.type) {

        var stamp = nowIso();
        target.deleted = true;
        target.deletedAt = stamp;
        target.updatedAt = stamp;
        result.deleted.push(target.id);
        var replaced = Object.assign({}, target, plan.edit.patch || {}, {
          id: idFor(plan.id, 0),
          type: plan.edit.replaceType,
          deleted: false,
          deletedAt: null,
          createdAt: stamp,
          updatedAt: stamp
        });
        if (replaced.type === 'transfer') {
          replaced.categoryId = null;
        } else {
          replaced.toAccountId = null;
          if (!replaced.categoryId) { replaced.categoryId = fallbackCategoryId(cx, replaced.type); }
        }
        working.transactions.push(replaced);
        result.created.push(replaced.id);
        return result;
      }
      var patch = plan.edit.patch || {};
      for (var key in patch) {
        if (Object.prototype.hasOwnProperty.call(patch, key)) { target[key] = patch[key]; }
      }
      target.updatedAt = nowIso();
      result.updated.push(target.id);
      return result;
    }
    if (plan.kind === 'delete') {
      var victim = findIn(working.transactions, plan.edit.ids[0]);
      if (!victim) { return { ok: false, code: E.STALE, message: M.E_AS_STALE }; }

      if (victim.deleted === true) { return { ok: false, code: E.TARGET_MISSING, message: M.E_AS_TARGET_MISSING }; }
      if (plan.edit.base && plan.edit.base.updatedAt && victim.updatedAt !== plan.edit.base.updatedAt) {
        return { ok: false, code: E.STALE, message: M.E_AS_STALE };
      }
      var at = nowIso();
      victim.deleted = true;
      victim.deletedAt = at;
      victim.updatedAt = at;
      result.deleted.push(victim.id);
      return result;
    }
    return { ok: false, code: E.UNKNOWN, message: '未知操作' };
  }

  function parseQuery(text, cx, prev) {
    var s = norm(text);
    var filter = {
      bookId: cx.bookId,
      from: '',
      to: '',
      label: '',
      type: null,
      categoryId: '',
      accountId: '',
      keyword: '',
      minCents: 0,
      maxCents: 0
    };
    var range = resolveRange(s, cx);
    filter.from = range.from;
    filter.to = range.to;
    filter.label = range.label;
    filter.month = range.month || '';

    var kind = typeFromText(s).type;
    if (kind) { filter.type = kind; }

    var cat = resolveCategory(s, null, cx);
    if (cat.ok) { filter.categoryId = cat.id; }
    var acct = resolveAccount(s, cx);
    if (acct.ok) { filter.accountId = acct.id; }

    var quoted = s.match(/[「“"『]([^」”"』]{1,20})[」”"』]/);
    if (quoted) { filter.keyword = quoted[1]; }

    var ge = s.replace(/不超过|不多于|不大于|不高于/g, ' ').match(/(?:超过|大于|高于|至少|不少于|>=?)\s*(\d+(?:\.\d+)?)\s*(?:元|块)?/);
    if (ge) { filter.minCents = Math.round(Number(ge[1]) * 100); }
    var le = s.replace(/不少于|不低于/g, ' ').match(/(?:不到|低于|少于|不超过|至多|<=?)\s*(\d+(?:\.\d+)?)\s*(?:元|块)?/);
    if (le) { filter.maxCents = Math.round(Number(le[1]) * 100); }
    var between = s.match(/(\d+(?:\.\d+)?)\s*(?:元|块)?\s*(?:到|至)\s*(\d+(?:\.\d+)?)\s*(?:元|块)?(?![日号月\d])/) ||
      s.match(/(\d+(?:\.\d+)?)\s*(?:元|块)?\s*[-~]\s*(\d+(?:\.\d+)?)\s*(?:元|块)/);
    if (between) {
      filter.minCents = Math.round(Number(between[1]) * 100);
      filter.maxCents = Math.round(Number(between[2]) * 100);
    }
    filter.rangeFallback = !!range.fallback;

    if (prev && prev.filter) {
      var prevFilter = prev.filter;
      if (!kind && !/(支出|收入|转账)/.test(s)) { filter.type = prevFilter.type || null; }
      if (!cat.ok) { filter.categoryId = prevFilter.categoryId || ''; }
      if (!acct.ok) { filter.accountId = prevFilter.accountId || ''; }
      if (!quoted) { filter.keyword = prevFilter.keyword || ''; }
      if (!ge && !le && !between) {
        filter.minCents = prevFilter.minCents || 0;
        filter.maxCents = prevFilter.maxCents || 0;
      }
      if (!/(今天|昨天|前天|大前天|明天|明日|后天|大后天|本周|上周|下周|周末|本月|上个月|上月|下个月|下月|今年|去年|明年|近|月|年|日|号|周|星期|礼拜)/.test(s)) {
        filter.from = prevFilter.from;
        filter.to = prevFilter.to;
        filter.label = prevFilter.label;
        filter.month = prevFilter.month || '';
        filter.inheritedRange = true;
        filter.rangeFallback = false;
      }
    }

    return { ok: true, filter: filter };
  }

  function queryTotals(cx, filter) {
    var list = cx.db.transactions || [];
    var matched = [];
    var income = 0;
    var expense = 0;
    var transferCents = 0;
    var transferCount = 0;
    var i;
    for (i = 0; i < list.length; i += 1) {
      var tx = list[i];
      if (!tx || tx.deleted === true) { continue; }

      if (tx.excludeStats === true) { continue; }
      if (filter.bookId && tx.bookId !== filter.bookId) { continue; }
      if (tx.date < filter.from || tx.date > filter.to) { continue; }
      if (filter.type && tx.type !== filter.type) { continue; }
      if (filter.categoryId && (tx.categoryId || '') !== filter.categoryId) { continue; }

      if (filter.accountId) {
        if (tx.type === 'transfer') {
          if (tx.accountId !== filter.accountId && tx.toAccountId !== filter.accountId) { continue; }
        } else if (tx.accountId !== filter.accountId) { continue; }
      }
      if (filter.minCents && Number(tx.amountCents) < filter.minCents) { continue; }
      if (filter.maxCents && Number(tx.amountCents) > filter.maxCents) { continue; }
      if (filter.keyword) {
        var hay = String(tx.note || '');
        if (hay.indexOf(filter.keyword) < 0) { continue; }
      }
      if (tx.type === 'transfer') {
        transferCount += 1;
        transferCents += Number(tx.amountCents) || 0;
        if (filter.type !== 'transfer') { continue; }
      }
      if (tx.type === 'income') { income += Number(tx.amountCents) || 0; }
      if (tx.type === 'expense') { expense += Number(tx.amountCents) || 0; }
      matched.push(tx);
    }
    matched.sort(function (a, b) {
      var da = String(a.date) + ' ' + String(a.time || '');
      var db2 = String(b.date) + ' ' + String(b.time || '');
      return db2.localeCompare(da);
    });
    var rows = matched.slice(0, MAX_ROWS).map(function (tx) {
      return {
        id: tx.id,
        date: tx.date,
        dateText: dateLabel(cx, tx.date),
        type: tx.type,
        typeText: TYPE_TEXT[tx.type] || '支出',
        amountCents: tx.amountCents,
        amountText: formatCents(tx.amountCents),
        categoryText: tx.type === 'transfer' ? '转账' : categoryName(cx, tx.categoryId),
        note: tx.note || ''
      };
    });
    return {
      filter: filter,
      incomeCents: income,
      expenseCents: expense,
      netCents: income - expense,
      transferCents: transferCents,
      transferCount: transferCount,
      count: matched.length,
      rows: rows,
      truncated: matched.length > rows.length
    };
  }

  function describeFilter(filter) {
    var parts = [filter.label || '本月'];
    if (filter.categoryId) { parts.push('分类 ' + filter.categoryId); }
    if (filter.type === 'transfer') { parts.push(TYPE_TEXT[filter.type]); }
    if (filter.accountId) { parts.push('账户 ' + filter.accountId); }
    if (filter.keyword) { parts.push('备注含「' + filter.keyword + '」'); }
    if (filter.minCents || filter.maxCents) {
      parts.push('金额 ' + (filter.minCents ? '≥' + formatCents(filter.minCents) : '') +
        (filter.maxCents ? (filter.minCents ? ' 且 ' : '') + '≤' + formatCents(filter.maxCents) : ''));
    }
    return parts.join(' · ');
  }

  function deepLink(filter) {
    if (!filter || !filter.from || !filter.to) { return null; }
    if (filter.accountId || filter.keyword || filter.minCents || filter.maxCents) { return null; }
    if (filter.type && filter.type !== 'expense') { return null; }
    if (filter.from.slice(0, 7) !== filter.to.slice(0, 7)) { return null; }
    var month = filter.from.slice(0, 7);
    var hash = '#/home?month=' + month;
    if (filter.from === filter.to) { hash += '&date=' + filter.from; }
    if (filter.categoryId) { hash += '&ca=' + encodeURIComponent(filter.categoryId); }
    return hash;
  }

  function prefsOf() {
    var app = XZB.app;
    return app && app.prefs ? app.prefs : null;
  }

  function draftLoad() {
    var prefs = prefsOf();
    if (!prefs || typeof prefs.get !== 'function') { return null; }
    var raw;
    try { raw = prefs.get(DRAFT_KEY, null); } catch (error) { return null; }
    if (!raw || typeof raw !== 'object' || !raw.plan) { return null; }
    if (Number(raw.at) && Date.now() - Number(raw.at) > DRAFT_TTL_MS) {
      draftClear();
      return null;
    }
    return raw;
  }

  function draftSave(plan, extra) {
    var prefs = prefsOf();
    if (!prefs || typeof prefs.set !== 'function' || !plan) { return { ok: false }; }
    try {
      prefs.set(DRAFT_KEY, {
        version: 1,
        at: Date.now(),
        raw: plan.raw,
        plan: plan,
        note: (extra && extra.note) || ''
      });
      return { ok: true };
    } catch (error) {
      return { ok: false };
    }
  }

  function draftClear() {
    var prefs = prefsOf();
    if (!prefs || typeof prefs.set !== 'function') { return { ok: false }; }
    try {
      prefs.set(DRAFT_KEY, null);
      return { ok: true };
    } catch (error) {
      return { ok: false };
    }
  }

  function initialPlanState() {
    return {
      draft: null,
      pending: null,
      lastQuery: null,
      recentIds: [],
      lastBoard: null,

      lastInsight: null,
      contextChip: null,

      conflictText: ''
    };
  }

  function cloneState(state) {
    return Object.assign(initialPlanState(), state || {});
  }

  function isCancelText(input) {
    return /^(取消|算了|不用了|不了|不要了|不记了|先不|重来|清空)(吧|了|啦)?$/.test(input);
  }

  function isResumeControl(input) {
    return /^(继续|接着|再改|保留|不放弃|keep|放弃|丢掉|取消|重新|重来|清空|drop)(编辑上一批|并重新解析|上一批|这次)?$/.test(input);
  }

  function conflictReply(state) {
    var raw = state && state.draft && state.draft.raw ? String(state.draft.raw) : '';
    return {
      kind: 'conflict',
      text: raw
        ? '上一批「' + short(raw, 24) + '」还没确认，要接着改，还是丢掉、按新的一句重新解析？'
        : '上一批还没确认，要接着改，还是丢掉重新来？',
      options: [
        { label: '继续编辑上一批', value: 'keep' },
        { label: '放弃并重新解析', value: 'drop' }
      ]
    };
  }

  function looksLikeNewEntry(input, pending, cx) {
    var s = norm(input);
    if (!s || !pending) { return false; }
    var parsed = null;
    try { parsed = parseCreate(s, cx); } catch (error) { return false; }
    if (!parsed || parsed.ok !== true || !parsed.plan || !parsed.plan.items.length) { return false; }
    var item = parsed.plan.items[0];
    if (!item || !item.amountCents) { return false; }
    if (pending.field === 'amount') {
      return !/^[¥￥]?[0-9]+(?:\.[0-9]+)?(?:元|块|块钱)?$/.test(s);
    }
    if (pending.field === 'toAccountId' || pending.field === 'accountId') {
      if (!/[0-9]/.test(s) && resolveAccount(s, cx).ok) { return false; }
    }
    if (pending.field === 'categoryId') {
      if (!/[0-9]/.test(s) && resolveCategory(s, item.type === 'income' ? 'income' : 'expense', cx).ok) { return false; }
    }
    return true;
  }

  function switchToNewEntry(input, state, cx) {
    var oldRaw = state && state.draft && state.draft.raw ? String(state.draft.raw) : '';
    state.pending = null;
    state.draft = null;
    state.conflictText = '';
    draftClear();
    var out = handleCreate(input, state, cx);
    if (out && out.reply) {
      var note = oldRaw ? '「' + short(oldRaw, 24) + '」还没补完，先不记了。' : '';
      out.reply.text = note + (out.reply.text || '');
    }
    return out;
  }

  function resumeRemoteClarify(input, state, cx) {
    var p = state.pending;
    var s = norm(input);
    if (!s || !p) { return null; }
    if (isCancelText(s)) {
      state.pending = null;
      state.conflictText = '';
      return { state: state, reply: { kind: 'hint', text: '好，这批不记了。想记账直接说一句就行。', options: [] } };
    }
    var answer = s;
    var chosen = null;
    for (var i = 0; i < (p.options || []).length; i += 1) {
      var opt = p.options[i];
      if (opt && (s === String(opt.value) || s === String(opt.label))) { chosen = opt; break; }
    }
    if (chosen && /^tx_/i.test(String(chosen.value))) {
      state.pending = {
        field: 'target', code: E.TARGET_MULTI,
        intent: p.intent === 'delete' ? 'delete' : 'update',
        raw: p.raw, question: '要改哪一笔？', options: p.options
      };
      var picked = answerTarget(String(chosen.value), state, cx);
      if (picked) { return picked; }
      state.pending = null;
      return null;
    }
    if (chosen) { answer = String(chosen.label || chosen.value); }
    var merged = norm(String(p.raw || '') + ' ' + answer);
    state.pending = null;
    state.conflictText = '';
    return respond(merged, state, cx);
  }

  function respond(text, state, cx) {
    var next = cloneState(state);
    var input = norm(text);
    if (!input) {
      return { state: next, reply: { kind: 'hint', text: '说说这笔账，比如「午饭 35」或「这个月餐饮花了多少」' } };
    }

    if ((next.pending || next.draft) && isCancelText(input)) {
      next.pending = null;
      next.draft = null;
      next.conflictText = '';
      draftClear();
      return {
        state: next,
        reply: { kind: 'hint', text: '好，这批不记了。想记账直接说一句就行。', options: [] }
      };
    }

    if (next.pending && next.pending.field === 'remote-clarify') {
      var remoteResume = resumeRemoteClarify(input, next, cx);
      if (remoteResume) { return remoteResume; }
    }

    if (next.draft && isResumeControl(input)) {
      var resumeCtrl = tryResume(input, next, cx);
      if (resumeCtrl) { return resumeCtrl; }
    }

    if (next.pending && next.pending.field === 'target') {
      var pickedTarget = answerTarget(input, next, cx);
      if (pickedTarget) { return pickedTarget; }
    }

    if (next.pending) {
      var answered = answerClarify(input, next, cx);
      if (answered) {

        if (answered.reply && answered.reply.kind === 'clarify' && looksLikeNewEntry(input, next.pending, cx)) {
          return switchToNewEntry(input, next, cx);
        }
        return answered;
      }
    }

    var intent = detectIntent(input);

    if (next.draft && intent !== 'undo') {

      var compound = input.match(/^(算了|不用了|不记了|不要了|放弃|丢掉|重来|取消|继续|接着|保留)[，,、\s]*(.*)$/);
      if (compound && compound[2]) {
        var tail = compound[2].replace(/^(记一笔|再记(?:一笔)?|记|再记)\s*/, '');
        if (tail && detectIntent(tail) === 'create') {
          return switchToNewEntry(tail, next, cx);
        }
      }
      var resumed = tryResume(input, next, cx);
      if (resumed) { return resumed; }
      next.conflictText = input;
      return { state: next, reply: conflictReply(next) };
    }

    if (intent === 'undo') { return handleUndo(input, next, cx); }
    if (intent === 'insight') { return handleInsight(input, next, cx); }
    if (intent === 'query') { return handleQuery(input, next, cx); }
    if (intent === 'update') { return handleUpdate(input, next, cx); }
    if (intent === 'delete') { return handleDelete(input, next, cx); }
    if (intent === 'create') { return handleCreate(input, next, cx); }

    if (/^(算了|不用了|不了|不要了|不记了|先不)/.test(input)) {
      next.draft = null;
      next.pending = null;
      draftClear();
      return {
        state: next,
        reply: { kind: 'hint', text: '好，这次先不记。想记账直接说「午饭 28」就行。', options: [] }
      };
    }

    return {
      state: next,
      reply: {
        kind: 'hint',
        text: M.E_AS_UNKNOWN,
        options: [
          { label: '记一笔：午饭 35', value: 'create 午饭 35' },
          { label: '查一查：这个月餐饮花了多少', value: 'query 这个月餐饮花了多少' }
        ]
      }
    };
  }

  function tryResume(input, state, cx) {

    if (/^(继续|接着|再改|保留|不放弃|keep)(编辑上一批|上一批|这次)?$/.test(input)) {
      state.conflictText = '';

      if (state.pending && state.draft) {
        return {
          state: state,
          reply: {
            kind: 'clarify',
            text: state.pending.question,
            code: state.pending.code,
            options: state.pending.options,
            preview: previewRows(state.draft, cx),
            planId: state.draft.id
          }
        };
      }
      return {
        state: state,
        reply: previewReply(state.draft, cx, '接着改这一批')
      };
    }
    if (/^(放弃|丢掉|取消|重新|算了|不用了|不了|不要了|不记了|先不|重来|清空|drop)(并重新解析|编辑上一批|上一批|这次|吧|了|啦)?$/.test(input)) {
      var retryRaw = state.conflictText || '';
      state.draft = null;
      state.pending = null;
      state.conflictText = '';
      draftClear();
      if (retryRaw) {

        var retry = respond(retryRaw, state, cx);
        if (retry && retry.reply) {
          if (retry.reply.kind === 'preview') {
            retry.reply.text = '已放弃上一批，按「' + short(retryRaw, 20) + '」重新解析。';
          } else {
            retry.reply.text = '已放弃上一批。' + (retry.reply.text || '');
          }
        }
        return retry;
      }
      return {
        state: state,
        reply: { kind: 'hint', text: '好，这批不记了。要记直接说一句就行。', options: [] }
      };
    }
    return null;
  }

  function handleCreate(input, state, cx) {
    var res = parseCreate(input, cx);
    if (!res.ok) {
      return {
        state: state,
        reply: { kind: 'clarify', text: res.message, code: res.code, options: [] }
      };
    }
    var plan = res.plan;
    var blocked = plan.items.filter(function (it) { return it.issues.length > 0; });
    if (blocked.length) {
      var pending = buildPending(plan, blocked[0], cx);
      state.draft = plan;
      state.pending = pending;
      draftSave(plan, { note: 'waiting-clarify' });
      return {
        state: state,
        reply: {
          kind: 'clarify',
          text: pending.question,
          code: pending.code,
          options: pending.options,
          preview: previewRows(plan, cx),
          planId: plan.id
        }
      };
    }
    state.draft = plan;
    state.pending = null;
    draftSave(plan, { note: 'waiting-confirm' });
    return { state: state, reply: previewReply(plan, cx, '') };
  }

  function previewReply(plan, cx, headline) {
    var view = previewRows(plan, cx);
    var dup = view.rows.some(function (row) { return row.dup; });
    var text = headline || (view.rows.length > 1 ? '我理解成 ' + view.rows.length + ' 笔，确认后一起写入' : '确认这笔就写入');
    if (view.blocked) { text = '还有信息没补齐，先看下面的提示'; }
    return {
      kind: 'preview',
      text: text,
      planId: plan.id,
      plan: plan,
      rows: view.rows,
      totals: view.totals,
      warnings: view.warnings,
      needDupConfirm: dup && !plan.forced,
      canConfirm: !view.blocked
    };
  }

  function buildPending(plan, item, cx) {
    var issue = item.issues[0];
    var options = issue.options || [];
    if (!options.length && issue.field === 'categoryId') {
      var kind = item.type === 'income' ? 'income' : 'expense';
      options = cx.liveCategories.filter(function (c) { return c.kind === kind; })
        .slice(0, 5).map(function (c) { return { label: c.name, value: c.id }; });
    }
    return {
      code: issue.code,
      field: issue.field,
      itemIndex: item.index,
      planId: plan.id,
      question: issue.message,
      options: options
    };
  }

  function withTargetPending(state, matches, raw, intent) {
    state.pending = {
      code: E.TARGET_MULTI,
      field: 'target',
      intent: intent,
      raw: raw,
      question: intent === 'delete' ? '要删哪一笔？' : '要改哪一笔？',
      options: matches.map(function (tx) { return { label: briefTx(tx).label || tx.id, value: tx.id }; })
    };
    return state;
  }

  function answerTarget(input, state, cx) {
    var pending = state.pending;
    var chosen = null;
    var i;
    for (i = 0; i < (pending.options || []).length; i += 1) {
      var opt = pending.options[i];
      if (opt && (input === String(opt.value) || input === String(opt.label))) { chosen = opt; break; }
    }
    var id = chosen ? chosen.value : ((String(input).match(/tx_[a-z0-9_]+/i) || [])[0] || '');
    if (!id && /^[1-9]$/.test(input)) {
      var nth = (pending.options || [])[Number(input) - 1];
      if (nth) { id = nth.value; }
    }
    if (!id) {

      state.pending = null;
      return null;
    }
    var target = findIn(cx.db.transactions || [], id);
    if (!target || target.deleted === true) {
      state.pending = null;
      return null;
    }
    state.pending = null;
    if (pending.intent === 'delete') {
      var delPlan = buildDeletePlan(target, cx);
      state.draft = delPlan;
      draftSave(delPlan, { note: 'waiting-confirm' });
      return { state: state, reply: previewEdit(delPlan, target, cx) };
    }
    var res = buildUpdatePlan(pending.raw || input, target, cx);
    if (!res.ok) {
      return { state: state, reply: { kind: 'clarify', text: res.message, code: res.code } };
    }
    state.draft = res.plan;
    draftSave(res.plan, { note: 'waiting-confirm' });
    return { state: state, reply: previewEdit(res.plan, target, cx) };
  }

  function answerClarify(input, state, cx) {
    var pending = state.pending;
    var plan = state.draft;
    if (!pending || !plan) { state.pending = null; return null; }
    var item = plan.items[pending.itemIndex];
    if (!item) { state.pending = null; return null; }

    var chosen = null;
    for (var o = 0; o < pending.options.length; o += 1) {
      var opt = pending.options[o];
      if (opt && (input === String(opt.label) || input === String(opt.value))) { chosen = opt; break; }
    }

    if (pending.field === 'amount') {

      var probeCents = parseCents(input);
      var probeCat = resolveCategory(input, item.type === 'income' ? 'income' : 'expense', cx);
      if (probeCents && probeCat.ok && item.categoryId && probeCat.id !== item.categoryId) {
        return switchToNewEntry(input, state, cx);
      }
      var cents = probeCents;
      if (!cents) {
        return { state: state, reply: { kind: 'clarify', text: M.E_AS_NO_AMOUNT, code: E.NO_AMOUNT } };
      }
      item.amountCents = cents;
      item.issues = item.issues.filter(function (x) { return x.field !== 'amount'; });

      var withCat = resolveCategory(input, item.type === 'income' ? 'income' : 'expense', cx);
      if (withCat.ok && !item.categoryId) { item.categoryId = withCat.id; item.defaulted.category = false; }
      if (!item.note) { item.note = short(stripKnown(input), MAX_NOTE); }
    } else if (pending.field === 'toAccountId') {
      var toId = chosen ? chosen.value : '';
      if (!toId) {
        var guessed = resolveAccount(input, cx);
        if (guessed.ok) { toId = guessed.id; }
      }
      if (!toId || toId === item.accountId) {
        toId = defaultToAccountId(cx, item.accountId);
      }
      if (!toId) {
        return { state: state, reply: { kind: 'clarify', text: '转账需要两个账户，先在小账本里再添加一个账户', code: E.TRANSFER_NEED_TO } };
      }
      item.toAccountId = toId;
      item.defaulted.toAccount = true;
      item.issues = item.issues.filter(function (x) { return x.field !== 'toAccountId'; });
    } else if (pending.field === 'accountId' || pending.field === 'account') {
      var acct = chosen ? { ok: true, id: chosen.value } : resolveAccount(input, cx);
      item.accountId = acct.ok ? acct.id : defaultAccountId(cx);
      item.defaulted.account = true;
      item.issues = item.issues.filter(function (x) { return x.field !== 'accountId'; });
    } else if (pending.field === 'categoryId' || pending.field === 'category') {
      var cat = chosen ? { ok: true, id: chosen.value } : resolveCategory(input, item.type === 'income' ? 'income' : 'expense', cx);
      if (!cat.ok) {
        return { state: state, reply: { kind: 'clarify', text: '没找到这个分类，选一个', code: E.AMBIGUOUS_CATEGORY, options: pending.options } };
      }
      item.categoryId = cat.id;
      item.defaulted.category = false;
      item.issues = item.issues.filter(function (x) { return x.field !== 'categoryId'; });
    } else if (pending.field === 'date') {
      var range = resolveRange(input, cx);
      if (range.from !== range.to) {
        return { state: state, reply: { kind: 'clarify', text: '说具体是哪天（例如「前天」）', code: E.DATE_INVALID } };
      }
      item.date = range.from;
      item.issues = item.issues.filter(function (x) { return x.field !== 'date'; });
    } else if (pending.field === 'type') {
      var type = /收入/.test(input) ? 'income' : (/转账/.test(input) ? 'transfer' : 'expense');
      item.type = type;
      item.issues = item.issues.filter(function (x) { return x.field !== 'type'; });
      item.categoryId = type === 'transfer' ? '' : fallbackCategoryId(cx, type);
    } else {

      state.pending = null;
      return handleCreate(plan.raw + '，' + input, state, cx);
    }

    var still = plan.items.filter(function (it) { return it.issues.length > 0; });
    if (still.length) {
      state.pending = buildPending(plan, still[0], cx);
      draftSave(plan, { note: 'waiting-clarify' });
      return {
        state: state,
        reply: { kind: 'clarify', text: state.pending.question, code: state.pending.code, options: state.pending.options, preview: previewRows(plan, cx) }
      };
    }
    markDuplicates(plan, cx);
    state.pending = null;
    draftSave(plan, { note: 'waiting-confirm' });
    return { state: state, reply: previewReply(plan, cx, '') };
  }

  function handleInsight(input, state, cx) {
    var qa = (typeof XZB !== 'undefined' && XZB.core && XZB.core.insightqa) || null;
    if (!qa || typeof qa.fromQuestion !== 'function' || typeof qa.build !== 'function') {
      return handleQuery(input, state, cx);
    }
    if (cx && cx.insightsEnabled === false) {
      return handleQuery(input, state, cx);
    }
    var parsed = qa.fromQuestion(input, cx, {
      last: state.lastInsight || null,
      chip: state.contextChip || null
    });
    if (!parsed) { return handleQuery(input, state, cx); }

    if (parsed.type === 'clarify-save') {
      return {
        state: state,
        reply: {
          kind: 'clarify',
          text: '每天少花多少来算？',
          options: [
            { label: '每天少花 10 元', value: '每天少花10元会怎样' },
            { label: '每天少花 20 元', value: '每天少花20元会怎样' },
            { label: '每天少花 50 元', value: '每天少花50元会怎样' }
          ]
        }
      };
    }

    var answer = qa.build(parsed, cx);
    state.lastInsight = {
      type: parsed.type,
      month: parsed.month || '',
      months: parsed.months || 1,
      categoryId: parsed.categoryId || '',
      categoryName: parsed.categoryName || ''
    };
    if (!answer || !answer.ok) {
      return {
        state: state,
        reply: {
          kind: 'insight',
          empty: true,
          text: (answer && answer.message) || '这个范围没有足够的数据。',
          scope: (answer && answer.scope) || ''
        }
      };
    }
    return { state: state, reply: answer.reply };
  }

  function handleQuery(input, state, cx) {
    var res = parseQuery(input, cx, state.lastQuery);
    var totals = queryTotals(cx, res.filter);
    state.lastQuery = { filter: res.filter, text: input };
    state.recentIds = totals.rows.slice(0, 5).map(function (row) { return row.id; });
    var answer = buildQueryAnswer(totals, cx);
    return {
      state: state,
      reply: {
        kind: 'query',
        text: answer.text,
        filter: res.filter,
        filterText: analyzeFilterText(res.filter, cx),
        totals: totals,
        rows: totals.rows,
        link: deepLink(res.filter)
      }
    };
  }

  function analyzeFilterText(filter, cx) {
    var parts = [filter.label || '本月'];
    if (filter.categoryId) { parts.push(categoryName(cx, filter.categoryId)); }
    if (filter.type === 'transfer') { parts.push(TYPE_TEXT[filter.type]); }
    if (filter.accountId) { parts.push(accountName(cx, filter.accountId)); }
    if (filter.keyword) { parts.push('备注含「' + filter.keyword + '」'); }
    return parts.join(' · ');
  }

  function buildQueryAnswer(totals, cx) {
    var head = analyzeFilterText(totals.filter, cx);

    if (totals.filter.rangeFallback) { head += '（没说时间，按本月统计）'; }
    if (!totals.count) {
      return { text: head + '：没有匹配的账目。' };
    }
    var lines = [];
    if (totals.filter.type === 'transfer') {
      lines.push('转账 ' + totals.transferCount + ' 笔，共 ' + formatCents(totals.transferCents) + '（不计收支）');
    } else {
      if (totals.incomeCents) { lines.push('收入 ' + formatCents(totals.incomeCents)); }
      if (totals.expenseCents) { lines.push('支出 ' + formatCents(totals.expenseCents)); }
      if (!totals.filter.type && (totals.incomeCents || totals.expenseCents)) {
        lines.push('结余 ' + formatCents(Math.abs(totals.netCents)) + (totals.netCents < 0 ? '（超支）' : ''));
      }
      lines.push('共 ' + totals.count + ' 笔');
      if (totals.transferCount) { lines.push('另有转账 ' + totals.transferCount + ' 笔 ' + formatCents(totals.transferCents) + '，未计入收支'); }
    }
    return { text: head + '：' + lines.join('，') + '。' };
  }

  function handleUpdate(input, state, cx) {
    var found = findTargets(input, cx, state);
    if (!found.ok) {
      return { state: state, reply: { kind: 'clarify', text: found.message, code: found.code } };
    }
    if (!found.exact) {
      return {
        state: withTargetPending(state, found.matches, input, 'update'),
        reply: { kind: 'targets', text: '有多笔都对得上，选一笔再改', matches: found.matches.map(briefTx), intent: 'update', raw: input }
      };
    }
    var res = buildUpdatePlan(input, found.matches[0], cx);
    if (!res.ok) { return { state: state, reply: { kind: 'clarify', text: res.message, code: res.code } }; }
    state.draft = res.plan;
    draftSave(res.plan, { note: 'waiting-confirm' });
    return { state: state, reply: previewEdit(res.plan, found.matches[0], cx) };
  }

  function handleDelete(input, state, cx) {
    var found = findTargets(input, cx, state);
    if (!found.ok) { return { state: state, reply: { kind: 'clarify', text: found.message, code: found.code } }; }
    if (!found.exact) {
      return {
        state: withTargetPending(state, found.matches, input, 'delete'),
        reply: { kind: 'targets', text: '有多笔都对得上，选一笔再删', matches: found.matches.map(briefTx), intent: 'delete', raw: input }
      };
    }
    var plan = buildDeletePlan(found.matches[0], cx);
    state.draft = plan;
    draftSave(plan, { note: 'waiting-confirm' });
    return { state: state, reply: previewEdit(plan, found.matches[0], cx) };
  }

  function briefTx(tx) {
    return {
      id: tx.id,
      typeText: TYPE_TEXT[tx.type] || '支出',
      amountText: formatCents(tx.amountCents),
      date: tx.date,
      note: tx.note || '',
      type: tx.type,
      amountCents: tx.amountCents,
      categoryId: tx.categoryId,
      accountId: tx.accountId
    };
  }

  function previewEdit(plan, target, cx) {
    var row = briefTx(target);
    var rows = [{
      index: 1,
      id: target.id,
      type: target.type,
      typeText: row.typeText,
      amountCents: target.amountCents,
      amountText: row.amountText,
      categoryText: target.type === 'transfer' ? '转账' : categoryName(cx, target.categoryId),
      dateText: dateLabel(cx, target.date),
      time: target.time,
      note: target.note || '',
      issues: [],
      dup: false
    }];
    var text;
    if (plan.kind === 'delete') {
      text = '确认删除这笔？';
    } else if (plan.edit.replaceType) {
      text = '这笔要改成「' + TYPE_TEXT[plan.edit.replaceType] + '」：会软删旧账并新建一笔，确认后一起写入';
    } else {
      var bits = [];
      var patch = plan.edit.patch || {};
      if (patch.amountCents) { bits.push('金额改 ' + formatCents(patch.amountCents)); }
      if (patch.categoryId) { bits.push('分类改 ' + categoryName(cx, patch.categoryId)); }
      if (patch.accountId) { bits.push('账户改 ' + accountName(cx, patch.accountId)); }
      if (patch.date) { bits.push('日期改 ' + dateLabel(cx, patch.date)); }
      text = '确认修改：' + (bits.join('，') || '不改字段') + '？';
    }
    return {
      kind: 'preview',
      text: text,
      planId: plan.id,
      plan: plan,
      rows: rows,
      totals: { count: 1, expenseCents: 0, incomeCents: 0, netCents: 0, transferCount: 0 },
      warnings: [],
      needDupConfirm: false,
      canConfirm: true,
      editText: plan.kind === 'delete' ? '删除' : '修改'
    };
  }

  function handleUndo(input, state, cx) {
    return {
      state: state,
      reply: {
        kind: 'hint',
        text: '撤销功能已经下线：保存好的账不会再被翻旧账撤回。记错了那笔，直接在流水里改或删就行。',
        options: []
      }
    };
  }

  function commitApi() {
    var app = XZB.app;
    return app && typeof app.commit === 'function' ? app.commit : null;
  }

  function planLabel(plan) {
    if (!plan) { return '助手'; }
    if (plan.kind === 'delete') { return '助手删除'; }
    if (plan.kind === 'update') { return plan.edit && plan.edit.replaceType ? '助手改类型' : '助手修改'; }
    return '助手记账';
  }

  function execute(plan, cx, options) {
    var opts = options || {};
    var commit = opts.commit || commitApi();
    if (!commit) {
      return Promise.resolve({ ok: false, code: E.UNKNOWN, message: '写入通道不可用' });
    }
    if (!plan) {
      return Promise.resolve({ ok: false, code: E.UNKNOWN, message: M.E_AS_UNKNOWN });
    }
    if (cx && cx.readonly) {
      return Promise.resolve({ ok: false, code: E.READONLY_STORAGE, message: M.E_AS_READONLY_STORAGE });
    }
    var check = preflight(plan, cx);
    if (!check.ok) {
      var first = check.errors[0] || {};
      return Promise.resolve({ ok: false, code: first.code || E.INVALID, message: first.message || M.E_AS_INVALID, errors: check.errors });
    }
    var allExist = plan.kind === 'create' && check.existing.length > 0 && check.existing.length === plan.items.length;
    if (allExist) {

      return Promise.resolve({
        ok: true,
        already: true,
        result: { created: [], updated: [], deleted: [], skipped: check.existing.map(function (x) { return x.id; }) }
      });
    }
    return Promise.resolve(commit(function (working) {
      var applied = applyPlan(plan, working, cx);
      if (!applied.ok) {
        return { abort: true, code: applied.code, message: applied.message };
      }
      return { value: applied };
    }, { label: planLabel(plan), source: 'assistant' })).then(function (res) {
      if (!res || !res.ok) {
        return { ok: false, code: (res && res.code) || E.INVALID, message: (res && res.message) || M.E_AS_INVALID };
      }
      var value = res.value || { created: [], updated: [], deleted: [], skipped: [] };
      return { ok: true, result: value };
    }, function (error) {
      return { ok: false, code: E.INVALID, message: (error && error.message) || M.E_AS_INVALID };
    });
  }

  function hasOwn(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
  }

  function byteLen(text) {
    var s = String(text || '');
    var n = 0;
    var i;
    var c;
    for (i = 0; i < s.length; i += 1) {
      c = s.charCodeAt(i);
      if (c < 128) {
        n += 1;
      } else if (c < 2048) {
        n += 2;
      } else if (c >= 55296 && c <= 56319) {
        n += 4;
        i += 1;
      } else {
        n += 3;
      }
    }
    return n;
  }

  function delayMs(ms) {
    return new Promise(function (resolve) {
      setTimeout(resolve, Math.max(0, Number(ms) || 0));
    });
  }

  function lsApi() {
    try {
      var ls = global.localStorage;
      if (ls && typeof ls.getItem === 'function' && typeof ls.setItem === 'function') {
        return ls;
      }
    } catch (error) {
      return null;
    }
    return null;
  }

  function aiDefault() {
    return {
      v: AI_VERSION,
      enabled: false,
      baseURL: '',
      model: '',
      key: '',
      redact: 'names',
      noticeAt: 0
    };
  }

  function aiTrim(value, max) {
    if (typeof value !== 'string') { return ''; }
    var s = value.replace(/[\r\n\t]+/g, ' ').trim();
    if (max && s.length > max) { s = s.slice(0, max); }
    return s;
  }

  function aiSchemeOK(url) {
    var s = String(url || '').toLowerCase();
    if (s.indexOf('http') !== 0) { return false; }
    if (s.charAt(4) === 's') { return s.slice(5, 8) === '://'; }
    return s.slice(4, 7) === '://';
  }

  function aiNormalizeURL(value) {
    var s = aiTrim(value, AI_MAX_URL);
    if (!s) { return ''; }
    if (s.indexOf(' ') >= 0) { return ''; }
    if (!aiSchemeOK(s)) { return ''; }
    var cut = s.indexOf('://');
    if (cut < 4) { return ''; }
    var rest = s.slice(cut + 3);
    if (!rest || rest.charAt(0) === '/') { return ''; }
    while (s.length && s.charAt(s.length - 1) === '/') { s = s.slice(0, -1); }

    if (s.length < 11) { return ''; }
    return s;
  }

  function aiHostOf(url) {
    var s = String(url || '');
    var cut = s.indexOf('://');
    if (cut < 0) { return ''; }
    var rest = s.slice(cut + 3);
    var stop = rest.search(/[\/?#]/);
    if (stop >= 0) { rest = rest.slice(0, stop); }
    var at = rest.lastIndexOf('@');
    if (at >= 0) { rest = rest.slice(at + 1); }
    if (rest.charAt(0) === '[') {
      var close = rest.indexOf(']');
      return close > 0 ? rest.slice(0, close + 1) : rest;
    }
    var colon = rest.indexOf(':');
    return colon >= 0 ? rest.slice(0, colon) : rest;
  }

  function aiLoopbackHost(host) {
    var h = String(host || '').toLowerCase();

    if (h === 'localhost' || h === 'localhost.' || h === '::1' || h === '[::1]') { return true; }
    if (h.indexOf('[::ffff:127.') === 0 || h.indexOf('::ffff:127.') === 0) { return true; }
    return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h);
  }

  function aiMixedBlock(url) {
    var s = String(url || '').toLowerCase();
    var cut = s.indexOf('://');
    if (cut < 0 || s.slice(0, cut) !== 'http') { return ''; }
    var page = '';
    try {
      page = String((global.location && global.location.protocol) || '').toLowerCase();
    } catch (error) {
      page = '';
    }
    if (page !== 'https:') { return ''; }
    if (aiLoopbackHost(aiHostOf(s))) { return ''; }
    return E.MIXED;
  }

  function aiRead() {
    var cfg = aiDefault();
    var ls = lsApi();
    if (!ls) { return cfg; }
    var text;
    try {
      text = ls.getItem(AI_KEY);
    } catch (error) {
      return cfg;
    }
    if (typeof text !== 'string' || !text) { return cfg; }
    if (text.length > AI_MAX_BYTES) { return cfg; }
    var raw;
    try {
      raw = JSON.parse(text);
    } catch (error2) {
      return cfg;
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) { return cfg; }
    if (Number(raw.v) !== AI_VERSION) { return cfg; }
    if (raw.enabled === true) { cfg.enabled = true; }
    cfg.baseURL = aiNormalizeURL(raw.baseURL);
    cfg.model = aiTrim(raw.model, AI_MAX_MODEL);
    cfg.key = aiTrim(raw.key, AI_MAX_KEY);

    if (!cfg.key && cfg.baseURL === LEGACY_PRESET.baseURL && cfg.model === LEGACY_PRESET.model) {
      cfg.baseURL = AI_PRESET.baseURL;
      cfg.model = AI_PRESET.model;
    }
    if (raw.redact === 'none' || raw.redact === 'names') { cfg.redact = raw.redact; }
    var at = Number(raw.noticeAt);
    if (isFinite(at) && at > 0) { cfg.noticeAt = at; }
    return cfg;
  }

  function aiWrite(cfg) {
    var ls = lsApi();
    if (!ls) { return false; }
    var text;
    try {
      text = JSON.stringify({
        v: AI_VERSION,
        enabled: cfg.enabled === true,
        baseURL: cfg.baseURL || '',
        model: cfg.model || '',
        key: cfg.key || '',
        redact: cfg.redact === 'none' ? 'none' : 'names',
        noticeAt: Number(cfg.noticeAt) || 0
      });
    } catch (error) {
      return false;
    }
    if (byteLen(text) > AI_MAX_BYTES) { return false; }
    try {
      ls.setItem(AI_KEY, text);
      return true;
    } catch (error2) {
      return false;
    }
  }

  function aiMask(key) {
    if (!key) { return ''; }
    if (key.length < 8) { return '••••'; }
    return '••••' + key.slice(-4);
  }

  function aiIsPreset(cfg) {
    return !!cfg && cfg.baseURL === AI_PRESET.baseURL && cfg.model === AI_PRESET.model && !cfg.key;
  }

  function aiConfigured(cfg) {
    return !!(cfg.baseURL && cfg.model && (cfg.key || aiIsPreset(cfg)));
  }

  function llmReady() {
    var cfg = aiRead();
    return cfg.enabled === true && aiConfigured(cfg) && Number(cfg.noticeAt) > 0;
  }

  function llmConfigView() {
    var cfg = aiRead();
    return {
      enabled: cfg.enabled,
      baseURL: cfg.baseURL,
      model: cfg.model,
      keyMasked: aiMask(cfg.key),
      hasKey: !!cfg.key,
      redact: cfg.redact,
      noticeAt: cfg.noticeAt,
      ready: llmReady()
    };
  }

  function llmGetConfig() {
    return { ok: true, cfg: llmConfigView() };
  }

  function llmSetConfig(patch) {
    var p = patch && typeof patch === 'object' ? patch : {};
    var cfg = aiRead();
    if (hasOwn(p, 'baseURL')) {
      var wantURL = aiTrim(p.baseURL, AI_MAX_URL);
      if (wantURL) {
        var normalized = aiNormalizeURL(wantURL);
        if (!normalized) { return { ok: false, code: E.NET_CONFIG, field: 'baseURL' }; }

        if (aiMixedBlock(normalized)) { return { ok: false, code: E.MIXED, field: 'baseURL' }; }
        cfg.baseURL = normalized;
      } else {
        cfg.baseURL = '';
      }
    }
    if (hasOwn(p, 'model')) {
      if (typeof p.model !== 'string' && p.model !== null) {
        return { ok: false, code: E.NET_CONFIG, field: 'model' };
      }
      cfg.model = aiTrim(p.model, AI_MAX_MODEL);
    }
    if (hasOwn(p, 'key')) {

      if (typeof p.key !== 'string' && p.key !== null) {
        return { ok: false, code: E.NET_CONFIG, field: 'key' };
      }
      var wantKey = aiTrim(p.key, AI_MAX_KEY + 1);
      if (wantKey.length > AI_MAX_KEY) { return { ok: false, code: E.NET_CONFIG, field: 'key' }; }

      if (wantKey.indexOf('••••') === 0) { wantKey = cfg.key; }
      cfg.key = wantKey;
    }
    if (hasOwn(p, 'enabled')) {
      cfg.enabled = (p.enabled === true || p.enabled === 1);
    }
    if (hasOwn(p, 'noticeAt')) {
      var at = Number(p.noticeAt);
      cfg.noticeAt = (isFinite(at) && at > 0) ? at : 0;
    }

    if (!aiWrite(cfg)) { return { ok: false, code: E.NET_CONFIG }; }
    return { ok: true, cfg: llmConfigView() };
  }

  function llmClearKey() {
    var ls = lsApi();
    if (ls) {
      try {
        ls.removeItem(AI_KEY);
      } catch (error) {
        return { ok: false };
      }
    }
    return { ok: true };
  }

  function endpointOf(base) {
    var s = String(base || '');
    while (s.length && s.charAt(s.length - 1) === '/') { s = s.slice(0, -1); }

    if (/\/chat\/completions$/i.test(s)) { return s; }
    return s + '/chat/completions';
  }

  function retryAfterMs(res) {
    try {
      if (res && res.headers && typeof res.headers.get === 'function') {
        var sec = Number(res.headers.get('Retry-After'));
        if (isFinite(sec) && sec > 0) { return Math.round(sec * 1000); }
      }
    } catch (error) {
      return 0;
    }
    return 0;
  }

  function errDetailOf(bodyText, key) {
    var s = String(bodyText || '').trim();
    if (!s) { return ''; }
    var msg = '';
    try {
      var j = JSON.parse(s);
      if (j && typeof j === 'object') {
        var e = j.error;
        if (e && typeof e === 'object' && typeof e.message === 'string') { msg = e.message; }
        else if (typeof e === 'string') { msg = e; }
        else if (typeof j.message === 'string') { msg = j.message; }
      }
    } catch (err) {  }
    if (!msg) { msg = s; }
    msg = msg.replace(/\s+/g, ' ').trim();
    if (key) {
      while (msg.indexOf(key) >= 0) { msg = msg.replace(key, '••••'); }
    }
    return msg.length > 120 ? msg.slice(0, 120) + '…' : msg;
  }

  function mapStatus(status, res, bodyText, key) {
    var detail = errDetailOf(bodyText, key);
    function withDetail(o) { if (detail) { o.detail = detail; } return o; }
    if (status === 429 || status === 402) {

      return withDetail({ ok: false, code: E.NET_RATE, retryable: true, status: status, retryAfterMs: retryAfterMs(res), reason: 'rate' });
    }
    if (status >= 500) {

      return withDetail({ ok: false, code: E.NET_RATE, retryable: true, status: status, retryAfterMs: retryAfterMs(res), reason: 'server' });
    }

    if (status === 401 || status === 403) {
      return withDetail({ ok: false, code: E.NET_CONFIG, retryable: false, status: status, reason: 'auth' });
    }

    if (status === 404 || status === 405) {
      return withDetail({ ok: false, code: E.NET_CONFIG, retryable: false, status: status, reason: 'endpoint' });
    }

    if (status === 400 && /model/i.test(detail) &&
        /(not found|does not exist|unknown|invalid|no such|not exist|不支持|不存在|无效)/i.test(detail)) {
      return withDetail({ ok: false, code: E.NET_CONFIG, retryable: false, status: status, reason: 'model' });
    }

    return withDetail({ ok: false, code: E.NET_CONFIG, retryable: false, status: status });
  }

  function mapNetError(error) {
    if (error && String(error.name || '') === 'AbortError') {
      return { ok: false, code: E.NET_TIMEOUT, retryable: false, status: 0, reason: 'timeout' };
    }
    try {
      if (global.navigator && global.navigator.onLine === false) {
        return { ok: false, code: E.NET_OFFLINE, retryable: false, status: 0, reason: 'offline' };
      }
    } catch (error2) {

    }

    return { ok: false, code: E.NET_CONFIG, retryable: false, status: 0, reason: 'net' };
  }

  function stripOptionalBody(bodyStr) {
    try {
      var b = JSON.parse(bodyStr);
      if (!b || typeof b !== 'object' || Array.isArray(b)) { return ''; }
      var touched = false;
      if ('response_format' in b) { delete b.response_format; touched = true; }
      if ('enable_thinking' in b) { delete b.enable_thinking; touched = true; }
      return touched ? JSON.stringify(b) : '';
    } catch (error) {
      return '';
    }
  }

  function httpOnce(cfg, bodyStr, timeoutMs) {
    return new Promise(function (resolve) {

      if (aiMixedBlock(cfg && cfg.baseURL)) {
        resolve({ ok: false, code: E.MIXED, retryable: false, status: 0, reason: 'mixed' });
        return;
      }
      if (typeof fetch !== 'function') {
        resolve({ ok: false, code: E.NET_CONFIG, retryable: false, status: 0 });
        return;
      }
      var done = false;
      var timer = null;
      var ctrl = null;
      var compatTried = false;
      function end(res) {
        if (done) { return; }
        done = true;
        if (timer) {
          try { clearTimeout(timer); } catch (error) {  }
          timer = null;
        }
        resolve(res);
      }
      timer = setTimeout(function () {
        if (ctrl && typeof ctrl.abort === 'function') {
          try { ctrl.abort(); } catch (error) {  }
        }
        end({ ok: false, code: E.NET_TIMEOUT, retryable: false, status: 0, reason: 'timeout' });
      }, Number(timeoutMs) > 0 ? Number(timeoutMs) : LLM_TIMEOUT_MS);

      function send(currentBody) {

        var headers = { 'Content-Type': 'application/json' };
        if (cfg.key) { headers.Authorization = 'Bearer ' + cfg.key; }
        var options = {
          method: 'POST',
          headers: headers,
          body: currentBody,
          credentials: 'omit',
          cache: 'no-store',
          mode: 'cors'
        };
        if (typeof AbortController === 'function') {
          try {
            ctrl = new AbortController();
            options.signal = ctrl.signal;
          } catch (error) {
            ctrl = null;
          }
        }
        var request;
        try {
          request = fetch(endpointOf(cfg.baseURL), options);
        } catch (error2) {
          end(mapNetError(error2));
          return;
        }
        if (!request || typeof request.then !== 'function') {
          end({ ok: false, code: E.NET_CONFIG, retryable: false, status: 0 });
          return;
        }
        request.then(function (res) {
          var status = Number(res && res.status) || 0;
          if (status < 200 || status >= 300) {
            if (status === 400 && !compatTried) {
              var stripped = stripOptionalBody(currentBody);
              if (stripped) {
                compatTried = true;
                send(stripped);
                return;
              }
            }

            var errBody = '';
            try {
              errBody = (res && typeof res.text === 'function') ? res.text() : '';
            } catch (errorE) { errBody = ''; }
            Promise.resolve(errBody).then(function (text) {
              end(mapStatus(status, res, typeof text === 'string' ? text.slice(0, 2048) : '', cfg.key));
            }, function () {
              end(mapStatus(status, res, '', cfg.key));
            });
            return;
          }
          var bodyPromise;
          try {
            bodyPromise = (res && typeof res.text === 'function') ? res.text() : Promise.resolve('');
          } catch (error3) {
            end({ ok: false, code: E.NET_BAD, retryable: false, status: status });
            return;
          }
          bodyPromise.then(function (text) {
            var json = null;
            if (typeof text === 'string' && text) {
              try { json = JSON.parse(text); } catch (error4) { json = null; }
            }
            if (!json || typeof json !== 'object') {
              end({ ok: false, code: E.NET_BAD, retryable: false, status: status });
              return;
            }
            end({ ok: true, status: status, json: json });
          }, function () {
            end({ ok: false, code: E.NET_BAD, retryable: false, status: status });
          });
        }, function (error5) {
          end(mapNetError(error5));
        });
      }
      send(bodyStr);
    });
  }

  function parseJsonLoose(text) {
    var s = String(text || '');
    var fence = s.match(/```(?:json)?\s*\n?([\s\S]*?)\n?```/);
    if (fence && fence[1]) { s = fence[1]; }
    s = s.trim();
    var first = s.indexOf('{');
    var last = s.lastIndexOf('}');
    if (first >= 0 && last > first) { s = s.slice(first, last + 1); }
    try {
      return { ok: true, value: JSON.parse(s) };
    } catch (error) {
      return { ok: false };
    }
  }

  function contentOf(choice) {
    var msg = choice && choice.message ? choice.message : null;
    if (msg && typeof msg.content === 'string') { return msg.content; }
    if (msg && msg.content && typeof msg.content.length === 'number') {
      var parts = [];
      var i;
      for (i = 0; i < msg.content.length; i += 1) {
        var piece = msg.content[i];
        if (piece && typeof piece.text === 'string') { parts.push(piece.text); }
      }
      return parts.join('');
    }
    if (choice && typeof choice.text === 'string') { return choice.text; }
    return '';
  }

  function readEnvelope(json) {
    var choices = json && json.choices;
    if (!choices || !choices.length) { return { ok: false, code: E.NET_BAD }; }
    var first = choices[0] || {};
    if (first.finish_reason === 'length') { return { ok: false, code: E.NET_BAD }; }
    var text = String(contentOf(first) || '').trim();
    if (!text) { return { ok: false, code: E.NET_BAD }; }
    var parsed = parseJsonLoose(text);
    if (!parsed.ok) { return { ok: false, code: E.NET_BAD }; }
    if (!parsed.value || typeof parsed.value !== 'object' || Array.isArray(parsed.value)) {
      return { ok: false, code: E.NET_BAD };
    }
    return { ok: true, proposal: parsed.value };
  }

  function sysPromptLines() {
    return [
      '你是「小账本」记账解析器。用户只发中文自然语言账目，不闲聊。',
      '',
      '只输出一个 JSON 对象，首字符是 {，禁止围栏与说明文字。',
      '',
      '字段：',
      'intent：create|update|delete|query|need_clarify',
      'items：仅 create，≤20 条 {type,amountCents,accountId,toAccountId,categoryId,date,time,note}',
      'edit：仅 update/delete，{targetHint,patch:{amountCents,accountId,categoryId,date}}',
      'filter：仅 query，{from,to,type,categoryId,accountId,keyword,minCents,maxCents}',
      'clarify：{question,options:[{label,value}]}',
      '',
      '规则：',
      '1 金额单位是分，正整数：35 元写 3500。禁小数负数单位字。',
      '2 accountId、categoryId 只能从下方清单原样复制，严禁编造或改名；清单没有留 ""。',
      '3 转账：type=transfer，categoryId 留 ""；账户不重要，accountId/toAccountId 可留 ""，系统会自动补默认账户，禁止追问账户或让用户选账户。',
      '4 支出、收入：toAccountId 留 ""。',
      '5 date/time 只在用户明说时填，否则留 ""，禁猜「今天」。',
      '6 note 取原话短语，不写「支出/记账/收入」，不写金额。',
      '7 超过 20 笔输出 need_clarify，请用户分批。',
      '8 update、delete 绝不输出交易 id，只给 targetHint 与 patch。',
      '9 金额无法确定（整句没有任何数字）才 need_clarify；句子里有数字就按金额处理，禁止追问「这个数字是什么意思/是多少钱/请确认金额」。',
      '9.1 「物品名+数字」就是金额，数字可带小数点、可省略「元/块」：如「烟14.09」= 1409 分，直接 create。',
      '9.2 不要因为「没有货币单位」而追问金额；「午饭35」「水果30」「打车23」都是确定金额。',
      '10 分类拿不准留 ""，不要塞「其他」。',
      '11 听不懂或非记账请求输出 need_clarify。',
      '12 用户没提账户时 accountId 留 ""，禁止追问「用哪个账户」（系统会自动用默认账户）；只有金额无法确定或一次超过 20 笔时才 need_clarify。',
      '',
      '今天：<TODAY>',
      '账本：<BOOK>',
      '账户清单（id 名称）：<ACCOUNTS>',
      '分类清单（id 名称 [收入|支出]）：<CATEGORIES>'
    ];
  }

  function pairText(list, withKind) {
    var out = [];
    var i;
    for (i = 0; i < list.length; i += 1) {
      var one = list[i];
      if (!one || !one.id) { continue; }
      if (withKind) {
        out.push(String(one.id) + ' ' + String(one.name || '') + (one.kind === 'income' ? ' [收入]' : ' [支出]'));
      } else {
        out.push(String(one.id) + ' ' + String(one.name || ''));
      }
    }
    return out.join('\n');
  }

  function accountPairs(list) {
    var out = [];
    var i;
    var src = Array.isArray(list) ? list : [];
    for (i = 0; i < src.length && out.length < LLM_MAX_ACCOUNTS; i += 1) {
      var one = src[i];
      if (!one || typeof one !== 'object') { continue; }
      var id = short(String(one.id || ''), 40);
      var name = short(String(one.name || ''), LLM_NAME_MAX);
      if (!id) { continue; }
      out.push({ id: id, name: name });
    }
    return out;
  }

  function categoryUsage(cx) {
    var use = Object.create(null);
    var list = (cx && cx.db && cx.db.transactions) || [];
    var bookId = cx && cx.bookId;
    for (var i = 0; i < list.length; i += 1) {
      var tx = list[i];
      if (!tx || tx.deleted === true || !tx.categoryId) { continue; }
      if (bookId && tx.bookId && tx.bookId !== bookId) { continue; }
      use[tx.categoryId] = (use[tx.categoryId] || 0) + 1;
    }
    return use;
  }

  function categoryPairs(list, usage) {
    var out = [];
    var i;
    var src = Array.isArray(list) ? list : [];
    var use = usage && typeof usage === 'object' ? usage : null;

    var order = [];
    for (i = 0; i < src.length; i += 1) { order.push({ one: src[i], idx: i }); }
    order.sort(function (a, b) {
      var sa = a.one && a.one.system === true ? 0 : 1;
      var sb = b.one && b.one.system === true ? 0 : 1;
      if (sa !== sb) { return sa - sb; }
      if (sa === 1 && use) {
        var ua = Number(use[a.one && a.one.id]) || 0;
        var ub = Number(use[b.one && b.one.id]) || 0;
        if (ua !== ub) { return ub - ua; }
      }
      var ta = a.one && typeof a.one.sort === 'number' ? a.one.sort : null;
      var tb = b.one && typeof b.one.sort === 'number' ? b.one.sort : null;
      if (ta !== null && tb !== null && ta !== tb) { return ta - tb; }
      return a.idx - b.idx;
    });
    for (i = 0; i < order.length && out.length < LLM_MAX_CATEGORIES; i += 1) {
      var one = order[i].one;
      if (!one || typeof one !== 'object') { continue; }
      var id = short(String(one.id || ''), 40);
      var name = short(String(one.name || ''), LLM_NAME_MAX);
      if (!id) { continue; }
      out.push({ id: id, name: name, kind: one.kind === 'income' ? 'income' : 'expense' });
    }
    return out;
  }

  function systemText(accts, cats, today, bookId) {
    return sysPromptLines().join('\n')
      .replace('<TODAY>', today)
      .replace('<BOOK>', bookId)
      .replace('<ACCOUNTS>', pairText(accts))
      .replace('<CATEGORIES>', pairText(cats, true));
  }

  function buildBody(cfg, model, raw, accts, cats, today, bookId) {
    return JSON.stringify({
      model: model || cfg.model,
      temperature: 0,
      max_tokens: LLM_MAX_TOKENS,
      response_format: { type: 'json_object' },
      enable_thinking: false,
      messages: [
        { role: 'system', content: systemText(accts, cats, today, bookId) },
        { role: 'user', content: raw }
      ]
    });
  }

  function fitBody(cfg, payload, modelOverride) {
    var p = payload && typeof payload === 'object' ? payload : {};
    var raw = short(norm(p.raw || ''), LLM_MAX_RAW);
    var accts = accountPairs(p.accounts);
    var cats = categoryPairs(p.categories);
    var today = short(String(p.today || todayStr()), 10);
    var bookId = short(String(p.bookId || ''), 40);
    var body = buildBody(cfg, modelOverride, raw, accts, cats, today, bookId);
    var guard = 0;
    while (byteLen(body) > LLM_MAX_BODY && guard < 16) {
      guard += 1;
      var over = byteLen(body) - LLM_MAX_BODY;
      var drop = 0;
      var freed = 0;
      if (cats.length > 6) {
        while (drop < cats.length - 6 && freed <= over) {
          freed += byteLen(pairText([cats[cats.length - 1 - drop]], true)) + 1;
          drop += 1;
        }
        cats = cats.slice(0, cats.length - Math.max(1, drop));
      } else if (accts.length > 2) {
        while (drop < accts.length - 2 && freed <= over) {
          freed += byteLen(pairText([accts[accts.length - 1 - drop]])) + 1;
          drop += 1;
        }
        accts = accts.slice(0, accts.length - Math.max(1, drop));
      } else if (raw.length > 16) {

        raw = raw.slice(0, Math.max(16, raw.length - Math.ceil(over / 3)));
      } else {
        cats = [];
        accts = [];
        raw = raw.slice(0, 16);
      }
      body = buildBody(cfg, modelOverride, raw, accts, cats, today, bookId);
    }
    return { body: body, raw: raw };
  }

  function modelChainOf(cfg) {
    return [cfg.model];
  }

  function httpChain(cfg, buildFor, timeoutMs) {
    var models = modelChainOf(cfg);
    var i = 0;
    function attempt() {
      return httpOnce(cfg, buildFor(models[i]), timeoutMs).then(function (res) {

        if (res && res.retryable && res.code !== E.NET_TIMEOUT && i < models.length - 1) {
          i += 1;
          return attempt();
        }
        return res;
      });
    }
    return attempt();
  }

  function llmNotReadyCode(cfg) {
    if (!aiConfigured(cfg)) { return E.NOT_CONFIGURED; }

    if (Number(cfg.noticeAt) <= 0) { return E.NOT_ACKED; }
    if (cfg.enabled !== true) { return E.AI_DISABLED; }
    return '';
  }

  function llmPlan(payload, state, cx) {

    if (typeof payload === 'string' || payload === null || payload === undefined) {
      var ctx0 = safeCx(cx);
      var text0 = typeof payload === 'string' ? payload : '';
      payload = {
        raw: norm(text0),
        today: ctx0.today,
        bookId: ctx0.bookId,
        accounts: accountPairs(ctx0.liveAccounts),
        categories: categoryPairs(ctx0.liveCategories, categoryUsage(ctx0))
      };
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      payload = { raw: '' };
    }
    var cfg = aiRead();
    var gate = llmNotReadyCode(cfg);
    if (gate) {
      return Promise.resolve({ ok: false, code: gate, retryable: false, status: 0 });
    }
    var started = Date.now();
    var attempt = 0;
    function run() {
      return httpChain(cfg, function (model) {
        return fitBody(cfg, payload, model).body;
      }, aiIsPreset(cfg) ? LLM_PRESET_PLAN_TIMEOUT_MS : LLM_PLAN_TIMEOUT_MS).then(function (res) {
        if (res && res.ok) {
          var parsed = readEnvelope(res.json);
          if (!parsed.ok) {
            return { ok: false, code: parsed.code, retryable: false, status: res.status || 0 };
          }
          return { ok: true, proposal: parsed.proposal };
        }
        var rest = LLM_BUDGET_MS - (Date.now() - started);
        var wait = Math.min(Number(res && res.retryAfterMs) || LLM_BACKOFF_MS, LLM_RETRY_AFTER_CAP);
        if (res && res.retryable && attempt < LLM_RETRY && rest > wait + 500) {
          attempt += 1;
          return delayMs(wait).then(run);
        }
        return {
          ok: false,
          code: (res && res.code) || E.NET_BAD,
          retryable: !!(res && res.retryable),
          status: (res && res.status) || 0,

          reason: (res && res.reason) || '',

          detail: (res && res.detail) || ''
        };
      });
    }
    return run();
  }

  function llmTest() {
    var started = Date.now();
    var cfg = aiRead();
    if (!aiConfigured(cfg)) {
      return Promise.resolve({ ok: false, code: E.NOT_CONFIGURED });
    }

    if (Number(cfg.noticeAt) <= 0) {
      return Promise.resolve({ ok: false, code: E.NOT_ACKED });
    }

    return httpChain(cfg, function (model) {
      return JSON.stringify({
        model: model,
        temperature: 0,
        max_tokens: 16,
        enable_thinking: false,
        messages: [{ role: 'user', content: '回复一个 JSON 对象：{"ok":true}' }]
      });
    }, aiIsPreset(cfg) ? LLM_PLAN_TIMEOUT_MS : LLM_TIMEOUT_MS).then(function (res) {
      if (!res || !res.ok) {

        return { ok: false, code: (res && res.code) || E.NET_BAD, reason: res && res.reason, detail: (res && res.detail) || '' };
      }
      var choice = res.json && res.json.choices && res.json.choices[0];
      if (!choice || choice.finish_reason === 'length' || !String(contentOf(choice) || '').trim()) {
        return { ok: false, code: E.NET_BAD, reason: 'bad' };
      }
      return { ok: true, ms: Date.now() - started };
    }, function () {
      return { ok: false, code: E.NET_BAD };
    });
  }

  function llmChat(messages, opts) {
    var o = opts && typeof opts === 'object' ? opts : {};
    var cfg = aiRead();
    var gate = llmNotReadyCode(cfg);
    if (gate) { return Promise.resolve({ ok: false, code: gate, retryable: false, status: 0 }); }
    var list = Array.isArray(messages) ? messages : [];
    if (!list.length) { return Promise.resolve({ ok: false, code: E.NET_BAD, retryable: false, status: 0 }); }
    var extra = o.extraBody;
    var timeoutMs = Number(o.timeoutMs) > 0 ? Number(o.timeoutMs) : LLM_TIMEOUT_MS;

    return httpChain(cfg, function (model) {
      var body = {
        model: model,
        temperature: 0,
        max_tokens: Number(o.maxTokens) > 0 ? Math.floor(Number(o.maxTokens)) : LLM_MAX_TOKENS,
        response_format: { type: 'json_object' },
        enable_thinking: false,
        messages: list
      };
      if (extra && typeof extra === 'object' && !Array.isArray(extra)) {
        for (var k in extra) {
          if (Object.prototype.hasOwnProperty.call(extra, k)) { body[k] = extra[k]; }
        }
      }
      try {
        return JSON.stringify(body);
      } catch (error) {
        return '';
      }
    }, timeoutMs);
  }

  function centsOf(value) {
    if (value === null || typeof value === 'undefined' || value === '') {
      return { ok: false, code: E.NO_AMOUNT };
    }
    if (typeof value === 'number') {
      if (!isFinite(value) || Math.floor(value) !== value) { return { ok: false, code: E.INVALID }; }
      if (value === 0) { return { ok: false, code: E.NO_AMOUNT }; }
      if (value < 0 || value > LLM_MAX_CENTS) { return { ok: false, code: E.INVALID }; }
      return { ok: true, cents: value };
    }
    if (typeof value === 'string') {
      var s = value.trim();
      if (!s) { return { ok: false, code: E.NO_AMOUNT }; }

      if (!/^[0-9]+$/.test(s)) { return { ok: false, code: E.INVALID }; }
      var n = Number(s);
      if (!isFinite(n) || n === 0 || n > LLM_MAX_CENTS) { return { ok: false, code: E.INVALID }; }
      return { ok: true, cents: n };
    }
    return { ok: false, code: E.NO_AMOUNT };
  }

  function dateOf(value, cx) {
    if (typeof value !== 'string' || !value.trim()) {
      return { ok: true, date: cx.today, given: false };
    }
    var s = value.trim();
    if (!isValidDate(s)) { return { ok: false, code: E.DATE_INVALID }; }
    if (s < '2000-01-01' || s > addDays(cx.today, 366)) { return { ok: false, code: E.DATE_INVALID }; }
    return { ok: true, date: s, given: true };
  }

  function timeOf(value, cx) {
    if (typeof value !== 'string') { return cx.nowTime; }
    var s = value.trim();
    if (/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(s)) { return s; }
    return cx.nowTime;
  }

  function tagsOf(value) {
    var out = [];
    if (!Array.isArray(value)) { return out; }
    var i;
    for (i = 0; i < value.length && out.length < 3; i += 1) {
      if (typeof value[i] !== 'string') { continue; }
      var one = short(value[i].replace(/[#\s]+/g, '').trim(), 8);
      if (one && out.indexOf(one) < 0) { out.push(one); }
    }
    return out;
  }

  function remoteItem(pitem, planId, index, cx, segText) {
    var item = {
      id: idFor(planId, index),
      index: index,
      raw: segText || '',
      type: 'expense',
      amountCents: 0,
      accountId: '',
      toAccountId: '',
      categoryId: '',
      date: cx.today,
      time: cx.nowTime,
      note: '',
      tags: [],
      source: 'remote',
      defaulted: {},
      issues: [],
      matches: null,
      confidence: 0
    };
    var src = pitem && typeof pitem === 'object' ? pitem : {};
    var text = norm(segText || '');

    if (src.type === 'expense' || src.type === 'income' || src.type === 'transfer') {
      item.type = src.type;
    } else if (src.type !== null && typeof src.type !== 'undefined' && src.type !== '') {
      item.issues.push({ field: 'type', code: E.INVALID, message: '收支类型有冲突，选一个', options: ['expense', 'income', 'transfer'] });
    } else {
      item.issues.push({ field: 'type', code: E.INVALID, message: '收支类型没给，选一个', options: ['expense', 'income', 'transfer'] });
    }

    var cents = centsOf(src.amountCents);
    if (cents.ok) {
      item.amountCents = cents.cents;
    } else {
      item.amountCents = 0;
      item.issues.push({
        field: 'amount',
        code: cents.code,
        message: cents.code === E.NO_AMOUNT ? M.E_AS_NO_AMOUNT : '金额只能是正整数分，改一个数字'
      });
    }

    var day = dateOf(src.date, cx);
    if (day.ok) {
      item.date = day.date;
    } else {
      item.date = cx.today;
      item.issues.push({ field: 'date', code: E.DATE_INVALID, message: M.E_AS_DATE });
    }
    if (item.date > cx.today) { item.future = true; }
    item.time = timeOf(src.time, cx);

    var note = typeof src.note === 'string' ? src.note.replace(/\s+/g, ' ').trim() : '';
    var cut = short(note, MAX_NOTE);
    if (note && cut !== note) { item.noteTruncated = true; }
    item.note = cut || short(stripKnown(text || segText || ''), MAX_NOTE);
    item.tags = tagsOf(src.tags);

    var wantAccount = typeof src.accountId === 'string' ? src.accountId.trim() : '';
    if (wantAccount && findIn(cx.liveAccounts, wantAccount)) {
      item.accountId = wantAccount;
    } else {
      var acct = resolveAccount(text || segText || '', cx);
      if (acct && acct.ok) { item.accountId = acct.id; }
    }
    if (!item.accountId || !findIn(cx.liveAccounts, item.accountId)) {
      item.accountId = defaultAccountId(cx);
      item.defaulted.account = true;
    }
    if (!findIn(cx.liveAccounts, item.accountId)) {
      item.issues.push({ field: 'accountId', code: E.AMBIGUOUS_ACCOUNT, message: '还没有可用账户，先在小账本里添加一个' });
    }

    if (item.type === 'transfer') {
      item.categoryId = '';
    } else {
      var kind = item.type === 'income' ? 'income' : 'expense';
      var wantCat = typeof src.categoryId === 'string' ? src.categoryId.trim() : '';
      var cat = (wantCat && findIn(cx.liveCategories, wantCat)) ? categoryById(cx, wantCat) : null;
      if (!cat || cat.kind !== kind) {
        cat = null;
        var guessed = resolveCategory(text || segText || '', kind, cx);
        if (guessed && guessed.ok) {
          var cand = categoryById(cx, guessed.id);
          if (cand && cand.kind === kind && findIn(cx.liveCategories, cand.id)) { cat = cand; }
        }
      }
      if (cat) {
        item.categoryId = cat.id;
      } else {
        item.categoryId = fallbackCategoryId(cx, item.type);
        item.defaulted.category = true;
      }
    }

    if (item.type === 'transfer') {
      var wantTo = typeof src.toAccountId === 'string' ? src.toAccountId.trim() : '';
      if (wantTo && wantTo !== item.accountId && findIn(cx.liveAccounts, wantTo)) {
        item.toAccountId = wantTo;
      }
      if (!item.toAccountId) {
        var guessTo = guessToAccount(text || segText || '', cx, item.accountId);
        if (guessTo) { item.toAccountId = guessTo; }
      }
      if ((!item.toAccountId || item.toAccountId === item.accountId) && item.accountId) {
        var autoTo = defaultToAccountId(cx, item.accountId);
        if (autoTo) { item.toAccountId = autoTo; item.defaulted.toAccount = true; }
      }
      if (!item.toAccountId || item.toAccountId === item.accountId) {
        item.toAccountId = '';
        item.issues.push({
          field: 'toAccountId',
          code: E.TRANSFER_NEED_TO,
          message: '转账需要两个账户，先在小账本里再添加一个账户'
        });
      }
    } else {
      item.toAccountId = '';
    }

    return item;
  }

  function targetOptions(matches, cx) {
    return (matches || []).slice(0, MAX_TARGETS).map(function (tx) {
      return {
        label: dateLabel(cx, tx.date) + ' ' + (TYPE_TEXT[tx.type] || '支出') + ' ' +
          formatCents(tx.amountCents) + ' ' + categoryName(cx, tx.categoryId),
        value: tx.id
      };
    });
  }

  function askFail(code, question, options) {
    return {
      ok: false,
      code: code || E.UNKNOWN,
      ask: true,
      question: question || M[code] || M.E_AS_UNKNOWN,
      options: options || []
    };
  }

  function buildRemoteCreate(proposal, raw, cx) {
    var list = Array.isArray(proposal.items) ? proposal.items : [];
    if (!list.length) { return { ok: false, code: E.UNKNOWN }; }
    if (list.length > MAX_BATCH) { return { ok: false, code: E.BATCH_TOO_LARGE }; }
    var segs = [];
    try { segs = splitSegments(raw, cx) || []; } catch (error) { segs = []; }

    var planId = fingerprint(raw, cx, submitNonce());
    var plan = {
      id: planId,
      kind: 'create',
      bookId: cx.bookId,
      raw: norm(raw),
      createdAt: nowIso(),
      forced: false,
      items: []
    };
    var i;
    for (i = 0; i < list.length; i += 1) {
      var pitem = list[i];
      if (!pitem || typeof pitem !== 'object' || Array.isArray(pitem)) {
        return { ok: false, code: E.UNKNOWN };
      }
      var seg = '';
      if (segs.length === list.length && segs[i]) { seg = segs[i]; }
      else if (list.length === 1) { seg = raw; }
      plan.items.push(remoteItem(pitem, planId, i, cx, seg));
    }
    try { markDuplicates(plan, cx); } catch (error2) {  }
    var bad = plan.items.filter(function (it) { return it.issues.length > 0; });
    if (bad.length) {

      if (plan.items.length > 1) { return { ok: false, code: bad[0].issues[0].code }; }
      return { ok: true, plan: plan };
    }
    return { ok: true, plan: plan };
  }

  function patchOf(src, target, cx) {
    var p = src && typeof src === 'object' && !Array.isArray(src) ? src : {};
    var out = {};
    if (hasOwn(p, 'amountCents') && p.amountCents !== null && typeof p.amountCents !== 'undefined' && p.amountCents !== '') {
      var cents = centsOf(p.amountCents);
      if (!cents.ok) { return { ok: false, code: cents.code }; }
      if (cents.cents !== Number(target.amountCents)) { out.amountCents = cents.cents; }
    }
    if (hasOwn(p, 'accountId') && typeof p.accountId === 'string' && p.accountId.trim()) {
      var acctId = p.accountId.trim();
      if (findIn(cx.liveAccounts, acctId)) {
        out.accountId = acctId;
      } else {
        var acct = resolveAccount(acctId, cx);
        if (acct && acct.ok) { out.accountId = acct.id; }
      }
    }
    if (hasOwn(p, 'categoryId') && typeof p.categoryId === 'string' && p.categoryId.trim()) {
      var catId = p.categoryId.trim();
      var kind = target.type === 'income' ? 'income' : 'expense';
      if (target.type !== 'transfer') {
        var cat = findIn(cx.liveCategories, catId) ? categoryById(cx, catId) : null;
        if (!cat || cat.kind !== kind) {
          cat = null;
          var guessed = resolveCategory(catId, kind, cx);
          if (guessed && guessed.ok) {
            var cand = categoryById(cx, guessed.id);
            if (cand && cand.kind === kind) { cat = cand; }
          }
        }
        if (cat && cat.kind === kind) { out.categoryId = cat.id; }
      }
    }
    if (hasOwn(p, 'date') && typeof p.date === 'string' && p.date.trim()) {
      var day = dateOf(p.date, cx);

      if (!day.ok) { return { ok: false, code: E.DATE_INVALID }; }
      if (day.given && day.date !== target.date) { out.date = day.date; }
    }
    return { ok: true, values: out };
  }

  function buildRemoteEdit(proposal, raw, cx, state, kind) {
    var edit = proposal.edit && typeof proposal.edit === 'object' && !Array.isArray(proposal.edit) ? proposal.edit : {};
    var hint = typeof edit.targetHint === 'string' ? short(edit.targetHint.replace(/\s+/g, ' ').trim(), 60) : '';

    var probes = hint ? [hint, raw, raw + ' ' + hint] : [raw];
    var found = null;
    var lastFail = null;
    for (var pi = 0; pi < probes.length; pi += 1) {
      var trial = null;
      try {
        trial = findTargets(probes[pi], cx, state);
      } catch (error) {
        trial = null;
      }
      if (trial && trial.ok && trial.matches && trial.matches.length) {
        if (!found || (trial.exact === true && found.exact !== true)) { found = trial; }
        if (found.exact === true) { break; }
      } else if (trial && !trial.ok) {
        lastFail = trial;
      }
    }
    if (!found) {
      return askFail((lastFail && lastFail.code) || E.TARGET_MISSING, (lastFail && lastFail.message) || M.E_AS_TARGET_MISSING, []);
    }
    if (found.exact !== true) {
      return askFail(E.TARGET_MULTI, M.E_AS_TARGET_MULTI, targetOptions(found.matches, cx));
    }
    var target = found.matches[0];

    if (kind === 'delete') {
      var del = buildDeletePlan(target, cx);

      del.raw = norm(raw);
      return { ok: true, plan: del, target: target };
    }

    var patch = patchOf(edit.patch, target, cx);
    if (!patch.ok) {
      var patchMsg = patch.code === E.NO_AMOUNT ? M.E_AS_NO_AMOUNT : (patch.code === E.DATE_INVALID ? M.E_AS_DATE : M.E_AS_INVALID);
      return askFail(patch.code, patchMsg, []);
    }
    var values = patch.values;
    var replaceType = null;
    if (typeof edit.replaceType === 'string' && (edit.replaceType === 'expense' || edit.replaceType === 'income' || edit.replaceType === 'transfer') && edit.replaceType !== target.type) {
      replaceType = edit.replaceType;
    }
    var local = null;
    if (!Object.keys(values).length && !replaceType) {

      try { local = buildUpdatePlan(raw, target, cx); } catch (error2) { local = null; }
      if (!local || !local.ok) {
        return askFail(E.UNKNOWN, '没听出要改哪个字段（金额/分类/账户/日期）', []);
      }
      return { ok: true, plan: local.plan, target: target };
    }
    var planId = fingerprint('upd|' + target.id + '|' + norm(raw), cx, target.updatedAt || '');
    var nextValues = Object.assign({}, target, values, { updatedAt: nowIso() });
    if (replaceType) { nextValues.type = replaceType; }
    var plan = {
      id: planId,
      kind: 'update',
      bookId: target.bookId,
      raw: norm(raw),
      createdAt: nowIso(),
      forced: false,
      items: [],
      edit: {
        ids: [target.id],
        patch: values,
        base: snapshotOf(target),
        values: nextValues,
        replaceType: replaceType
      }
    };
    return { ok: true, plan: plan, target: target };
  }

  function looksLikeCx(value) {
    if (!value || typeof value !== 'object') { return false; }
    if (Array.isArray(value.liveAccounts) || Array.isArray(value.liveCategories)) { return true; }
    return typeof value.bookId === 'string' && typeof value.today === 'string';
  }

  function buildPlan(proposal, raw, a, b) {

    var cxIn = a;
    var stateIn = b;
    if (!looksLikeCx(cxIn) && looksLikeCx(stateIn)) {
      cxIn = stateIn;
      stateIn = a;
    }
    var cx = safeCx(cxIn);
    var state = stateIn && typeof stateIn === 'object' ? stateIn : null;
    var text = typeof raw === 'string' ? raw : '';
    if (!proposal || typeof proposal !== 'object' || Array.isArray(proposal)) {
      return { ok: false, code: E.UNKNOWN };
    }
    var intent = typeof proposal.intent === 'string' ? proposal.intent : '';
    if (intent !== 'create' && intent !== 'update' && intent !== 'delete' &&
        intent !== 'query' && intent !== 'need_clarify') {
      return { ok: false, code: E.UNKNOWN };
    }
    if (intent === 'create') { return buildRemoteCreate(proposal, text, cx); }
    if (intent === 'update' || intent === 'delete') { return buildRemoteEdit(proposal, text, cx, state, intent); }

    return { ok: false, code: E.UNKNOWN };
  }

  function isAccountClarify(proposal, ctx) {
    var src = proposal && proposal.clarify && typeof proposal.clarify === 'object' && !Array.isArray(proposal.clarify) ? proposal.clarify : null;
    if (!src) { return false; }
    var q = String(src.question || '');
    var opts = Array.isArray(src.options) ? src.options : [];
    var names = {};
    (ctx.liveAccounts || []).forEach(function (a) {
      if (a && a.name) { names[String(a.name)] = true; }
    });
    var i;
    var valid = 0;
    var idHits = 0;
    var nameHits = 0;
    for (i = 0; i < opts.length; i += 1) {
      var one = opts[i];
      if (!one || typeof one !== 'object') { continue; }
      var v = String(one.value || '');
      var l = String(one.label || v);
      if (!v && !l) { continue; }
      valid += 1;
      if (/^ac_/i.test(v)) { idHits += 1; }
      if (names[l] || names[v]) { nameHits += 1; }
    }
    if (valid >= 2 && (idHits === valid || nameHits === valid)) { return true; }
    return /哪个账户|哪个账号|哪个钱包|哪张卡/.test(q);
  }

  function remoteClarify(proposal) {
    var src = proposal.clarify && typeof proposal.clarify === 'object' && !Array.isArray(proposal.clarify) ? proposal.clarify : null;
    var question = src && typeof src.question === 'string' ? short(src.question.replace(/\s+/g, ' ').trim(), 80) : '';
    if (!question) { return null; }
    var options = [];
    if (src && Array.isArray(src.options)) {
      var i;
      for (i = 0; i < src.options.length && options.length < MAX_TARGETS; i += 1) {
        var one = src.options[i];
        if (!one || typeof one !== 'object') { continue; }
        var label = typeof one.label === 'string' ? short(one.label.trim(), 20) : '';
        var value = typeof one.value === 'string' ? short(one.value.trim(), 40) : '';
        if (!label || !value) { continue; }
        options.push({ label: label, value: value });
      }
    }
    return { kind: 'clarify', text: question, code: E.UNKNOWN, options: options };
  }

  function remoteQuery(proposal, raw, cx, state) {
    var base;
    try {
      base = parseQuery(raw, cx, state ? state.lastQuery : null);
    } catch (error) {
      return null;
    }
    if (!base || !base.ok) { return null; }
    var filter = base.filter;
    var f = proposal.filter && typeof proposal.filter === 'object' && !Array.isArray(proposal.filter) ? proposal.filter : null;
    if (f) {
      var from = typeof f.from === 'string' ? f.from.trim() : '';
      var to = typeof f.to === 'string' ? f.to.trim() : '';
      var moved = false;
      if (isValidDate(from) && from >= '2000-01-01' && from <= addDays(cx.today, 366)) {
        filter.from = from;
        moved = true;
      }
      if (isValidDate(to) && to >= '2000-01-01' && to <= addDays(cx.today, 366)) {
        filter.to = to;
        moved = true;
      }
      if (filter.from > filter.to) {
        var swap = filter.from;
        filter.from = filter.to;
        filter.to = swap;
      }
      if (moved) {
        filter.label = filter.from === filter.to ? dateLabel(cx, filter.from) : (filter.from + ' 至 ' + filter.to);
        filter.month = '';
      }
      if (f.type === 'expense' || f.type === 'income' || f.type === 'transfer') { filter.type = f.type; }
      if (typeof f.accountId === 'string' && f.accountId.trim() && findIn(cx.liveAccounts, f.accountId.trim())) {
        filter.accountId = f.accountId.trim();
      }
      if (typeof f.categoryId === 'string' && f.categoryId.trim() && findIn(cx.liveCategories, f.categoryId.trim())) {
        filter.categoryId = f.categoryId.trim();
      }
      if (typeof f.keyword === 'string' && f.keyword.trim()) {
        filter.keyword = short(f.keyword.trim(), 20);
      }
      var minCents = Number(f.minCents);
      if (isFinite(minCents) && minCents > 0) { filter.minCents = Math.floor(minCents); }
      var maxCents = Number(f.maxCents);
      if (isFinite(maxCents) && maxCents > 0) { filter.maxCents = Math.floor(maxCents); }
      if (filter.minCents && filter.maxCents && filter.minCents > filter.maxCents) {
        var swap2 = filter.minCents;
        filter.minCents = filter.maxCents;
        filter.maxCents = swap2;
      }
    }
    var totals = queryTotals(cx, filter);
    var next = cloneState(state);
    next.lastQuery = { filter: filter, text: norm(raw) };
    next.recentIds = totals.rows.slice(0, 5).map(function (row) { return row.id; });
    var answer = buildQueryAnswer(totals, cx);
    return {
      state: next,
      mode: 'online',
      reason: '',
      reply: {
        kind: 'query',
        text: answer.text,
        filter: filter,
        filterText: analyzeFilterText(filter, cx),
        totals: totals,
        rows: totals.rows,
        link: deepLink(filter)
      }
    };
  }

  function reasonOf(code, res) {

    if (res && typeof res.reason === 'string' && res.reason) { return res.reason; }
    if (code === E.NET_TIMEOUT) { return 'timeout'; }
    if (code === E.NET_RATE) { return 'rate'; }
    if (code === E.NET_BAD) { return 'bad'; }
    if (code === E.AI_DISABLED) { return 'disabled'; }
    if (code === E.NOT_ACKED) { return 'privacy'; }

    if (code === E.MIXED) { return 'mixed'; }
    if (code === E.NOT_CONFIGURED || code === E.NET_CONFIG) {
      var offline = false;
      try { offline = !!(global.navigator && global.navigator.onLine === false); } catch (error) { offline = false; }
      if (offline) { return 'offline'; }
      return 'config';
    }
    return 'bad';
  }

  function localReply(text, state, cx, reason, detail) {
    var out = null;
    try {
      out = respond(text, state, cx);
    } catch (error) {
      out = null;
    }
    if (!out || !out.reply) {
      out = {
        state: cloneState(state),
        reply: { kind: 'hint', text: M.E_AS_UNKNOWN, options: [] }
      };
    }

    return { state: out.state, reply: out.reply, mode: 'local-fallback', reason: reason || '', detail: detail || '' };
  }

  function safeCx(cx) {
    if (cx && Array.isArray(cx.liveAccounts) && Array.isArray(cx.liveCategories) && cx.today) {
      return cx;
    }
    try {
      return contextOf(cx || {});
    } catch (error) {
      return contextOf({});
    }
  }

  var CHAT_MAX_REPLY = 300;

  function chatSystemText(today) {
    return [
      '你是「小账本」App 里的记账小助手，跟用户用中文聊天。',
      '只聊记账、花销、省钱习惯、预算、App 使用相关的话题；别的话题礼貌地引回记账。',
      '你拿不到用户的任何账目数据，不要编造数字，也不要假装查过账。',
      '用户想记账或查账时，提醒他直接说一句话，例如「午饭 35」「这个月餐饮花了多少」。',
      '回答口语化、友好，一般不超过 80 字；不提供投资、借贷、博彩类建议。',
      '今天：' + String(today || '')
    ].join('\n');
  }

  function chatClean(text) {
    var s = String(text || '').trim();
    s = s.replace(/^```[a-z]*\s*/i, '').replace(/```\s*$/, '').trim();
    if (s.length > 1) {
      var head = s.charAt(0);
      var tail = s.charAt(s.length - 1);
      if ((head === '"' && tail === '"') || (head === '「' && tail === '」')) {
        s = s.slice(1, -1).trim();
      }
    }
    s = s.replace(/\s*\n+\s*/g, ' ').replace(/ {2,}/g, ' ').trim();
    if (!s) { return ''; }

    if (s.charAt(0) === '{' || s.charAt(0) === '[') {
      try { JSON.parse(s); return ''; } catch (error) {  }
    }
    return short(s, CHAT_MAX_REPLY);
  }

  function chatFallback(text, state, cx, resolve, cfg) {
    var body = {
      model: cfg.model,
      temperature: 0,
      max_tokens: 800,
      messages: [
        { role: 'system', content: chatSystemText(cx.today) },
        { role: 'user', content: short(norm(text), LLM_MAX_RAW) }
      ]
    };
    try { JSON.stringify(body); } catch (error) {
      resolve(localReply(text, state, cx, 'bad'));
      return;
    }
    httpChain(cfg, function (model) {
      body.model = model;
      return JSON.stringify(body);
    }, LLM_PLAN_TIMEOUT_MS).then(function (res) {
      if (res && res.ok && res.json && res.json.choices && res.json.choices.length) {
        var cleaned = chatClean(contentOf(res.json.choices[0]));
        if (cleaned) {
          resolve({
            state: cloneState(state),
            reply: { kind: 'chat', text: cleaned },
            mode: 'online',
            reason: ''
          });
          return;
        }
      }
      resolve(localReply(text, state, cx, reasonOf(res && res.code, res), res && res.detail));
    }, function () {

      resolve(localReply(text, state, cx, 'bad'));
    });
  }

  function fastLocalReply(text, state, cx) {
    if (detectIntent(text) !== 'create') { return null; }
    var out = null;
    try {
      out = respond(text, state, cx);
    } catch (error) {
      return null;
    }
    var reply = out && out.reply;
    if (!reply) { return null; }

    if (reply.kind === 'conflict') {
      return { state: out.state, reply: reply, mode: 'local', reason: '' };
    }
    if (reply.kind !== 'preview' || reply.canConfirm !== true) { return null; }

    var fastItems = (reply.plan && reply.plan.items) || [];
    for (var fi = 0; fi < fastItems.length; fi += 1) {
      var fitem = fastItems[fi];
      if (fitem && fitem.type !== 'transfer' && OTHER_CATEGORY_IDS[fitem.categoryId]) {
        return null;
      }
    }
    return { state: out.state, reply: reply, mode: 'local', reason: '' };
  }

  function fastLocalQueryReply(text, state, cx) {
    if (detectIntent(text) !== 'query') { return null; }
    var probe = resolveRange(text, cx);
    if (probe.key === 'thisMonth' && !/本月|这个月|这月/.test(norm(text))) { return null; }
    var out = null;
    try {
      out = respond(text, state, cx);
    } catch (error) {
      return null;
    }
    var reply = out && out.reply;
    if (!reply || reply.kind !== 'query') { return null; }
    return { state: out.state, reply: reply, mode: 'local', reason: '' };
  }

  function respondRemote(text, state, cx) {
    var ctx = safeCx(cx);
    return new Promise(function (resolve) {
      var cfg = aiRead();
      if (!aiConfigured(cfg) || cfg.enabled !== true || Number(cfg.noticeAt) <= 0) {

        var gateReason = cfg.enabled !== true ? 'disabled'
          : (!aiConfigured(cfg) ? 'config' : 'privacy');
        resolve(localReply(text, state, ctx, gateReason));
        return;
      }

      var ctrlInput = norm(text);
      var hasOpenState = !!(state && (state.pending || state.draft));
      if (hasOpenState && (isCancelText(ctrlInput) || isResumeControl(ctrlInput))) {
        var controlOut = respond(text, state, ctx);
        if (controlOut && controlOut.reply) {
          resolve({ state: controlOut.state, reply: controlOut.reply, mode: 'local', reason: '' });
          return;
        }
      }

      if (state && state.pending && (state.pending.field === 'remote-clarify' || state.pending.field === 'target')) {
        var rcOut = respond(text, state, ctx);
        if (rcOut && rcOut.reply) {
          resolve({ state: rcOut.state, reply: rcOut.reply, mode: 'local', reason: '' });
          return;
        }
      }

      if (detectIntent(text) === 'unknown') {
        chatFallback(text, state, ctx, resolve, cfg);
        return;
      }

      var fast = fastLocalReply(text, state, ctx);
      if (fast) {
        resolve(fast);
        return;
      }
      fast = fastLocalQueryReply(text, state, ctx);
      if (fast) {
        resolve(fast);
        return;
      }
      var payload = {
        raw: norm(text),
        today: ctx.today,
        bookId: ctx.bookId,
        accounts: accountPairs(ctx.liveAccounts),
        categories: categoryPairs(ctx.liveCategories, categoryUsage(ctx))
      };
      llmPlan(payload).then(function (res) {
        var out = null;
        try {
          out = handleRemoteResult(res, text, state, ctx);
        } catch (error) {
          out = null;
        }
        if (out) {
          resolve(out);
          return;
        }
        resolve(localReply(text, state, ctx, reasonOf(res && res.code, res), res && res.detail));
      }, function () {
        resolve(localReply(text, state, ctx, 'bad'));
      });
    });
  }

  function handleRemoteResult(res, text, state, ctx) {
    if (!res || res.ok !== true || !res.proposal) { return null; }
    var proposal = res.proposal;
    var intent = typeof proposal.intent === 'string' ? proposal.intent : '';
    if (intent === 'need_clarify') {

      if (isAccountClarify(proposal, ctx)) {
        var localFall = null;
        try { localFall = respond(text, state, ctx); } catch (error) { localFall = null; }
        if (localFall && localFall.reply) {
          return { state: localFall.state, reply: localFall.reply, mode: 'local', reason: '' };
        }
        return null;
      }
      var ask = remoteClarify(proposal);
      if (!ask) { return null; }

      var nextClarify = cloneState(state);
      var askOpts = ask.options || [];
      var hasTxOpt = askOpts.some(function (o) { return o && /^tx_/i.test(String(o.value)); });
      if (hasTxOpt) {
        nextClarify.pending = {
          field: 'target', code: E.TARGET_MULTI,
          intent: detectIntent(text) === 'delete' ? 'delete' : 'update',
          raw: norm(text), question: ask.text, options: askOpts
        };
      } else {
        nextClarify.pending = {
          field: 'remote-clarify', code: ask.code,
          raw: norm(text), question: ask.text, options: askOpts
        };
      }
      return { state: nextClarify, reply: ask, mode: 'online', reason: '' };
    }
    if (intent === 'query') {
      var q = remoteQuery(proposal, text, ctx, state);
      if (q) { return q; }

      var qLocal = null;
      try { qLocal = respond(text, state, ctx); } catch (error) { qLocal = null; }
      if (qLocal && qLocal.reply) {
        return { state: qLocal.state, reply: qLocal.reply, mode: 'local', reason: '' };
      }
      return null;
    }
    var built = buildPlan(proposal, text, ctx, state);
    if (!built || built.ok !== true) {
      if (built && built.ask) {

        var nextAsk = cloneState(state);
        var bOpts = built.options || [];
        var bHasTx = built.code === E.TARGET_MULTI || bOpts.some(function (o) { return o && /^tx_/i.test(String(o.value)); });
        if (bHasTx) {
          nextAsk.pending = {
            field: 'target', code: built.code,
            intent: detectIntent(text) === 'delete' ? 'delete' : 'update',
            raw: norm(text), question: built.question, options: bOpts
          };
        } else {
          nextAsk.pending = { field: 'remote-clarify', code: built.code, raw: norm(text), question: built.question, options: bOpts };
        }
        return {
          state: nextAsk,
          reply: { kind: 'clarify', text: built.question, code: built.code, options: bOpts },
          mode: 'online',
          reason: ''
        };
      }
      return null;
    }
    var plan = built.plan;
    var next = cloneState(state);
    if (plan.kind === 'create') {
      var blocked = plan.items.filter(function (it) { return it.issues.length > 0; });
      if (blocked.length) {
        var pending = buildPending(plan, blocked[0], ctx);
        next.draft = plan;
        next.pending = pending;
        draftSave(plan, { note: 'waiting-clarify' });
        return {
          state: next,
          reply: {
            kind: 'clarify',
            text: pending.question,
            code: pending.code,
            options: pending.options,
            preview: previewRows(plan, ctx),
            planId: plan.id
          },
          mode: 'online',
          reason: ''
        };
      }
      next.draft = plan;
      next.pending = null;
      draftSave(plan, { note: 'waiting-confirm' });
      return { state: next, reply: previewReply(plan, ctx, ''), mode: 'online', reason: '' };
    }
    next.draft = plan;
    next.pending = null;
    draftSave(plan, { note: 'waiting-confirm' });
    return { state: next, reply: previewEdit(plan, built.target, ctx), mode: 'online', reason: '' };
  }

  var api = {
    version: '1.0.0',
    MAX_BATCH: MAX_BATCH,
    MAX_NOTE: MAX_NOTE,
    MAX_TARGETS: MAX_TARGETS,
    MAX_ROWS: MAX_ROWS,
    DRAFT_KEY: DRAFT_KEY,
    AI_KEY: AI_KEY,
    LLM_TIMEOUT_MS: LLM_TIMEOUT_MS,
    LLM_PLAN_TIMEOUT_MS: LLM_PLAN_TIMEOUT_MS,
    LLM_SOFT_MS: LLM_SOFT_MS,
    LLM_BUDGET_MS: LLM_BUDGET_MS,
    LLM_RETRY: LLM_RETRY,
    E: E,
    M: M,
    TYPE_TEXT: TYPE_TEXT,
    norm: norm,
    short: short,
    fingerprint: fingerprint,
    idFor: idFor,
    contextOf: contextOf,
    detectIntent: detectIntent,
    splitSegments: splitSegments,
    stripKnown: stripKnown,
    resolveCategory: resolveCategory,
    resolveAccount: resolveAccount,
    resolveBook: resolveBook,
    resolveRange: resolveRange,
    dateLabel: dateLabel,
    parseCreate: parseCreate,
    previewRows: previewRows,
    preflight: preflight,
    applyPlan: applyPlan,
    txOfItem: txOfItem,
    findTargets: findTargets,
    buildUpdatePlan: buildUpdatePlan,
    buildDeletePlan: buildDeletePlan,
    parseQuery: parseQuery,
    queryTotals: queryTotals,
    describeFilter: describeFilter,
    analyzeFilterText: analyzeFilterText,
    deepLink: deepLink,
    respond: respond,
    initialState: initialPlanState,
    draft: {
      load: draftLoad,
      save: draftSave,
      clear: draftClear
    },
    briefTx: briefTx,
    previewEdit: previewEdit,
    planLabel: planLabel,
    execute: execute,

    llm: {
      getConfig: llmGetConfig,
      setConfig: llmSetConfig,
      clearKey: llmClearKey,
      ready: llmReady,
      test: llmTest,
      chat: llmChat,
      plan: llmPlan,
      buildPlan: buildPlan,
      respondRemote: respondRemote,

      preset: function () {
        return { id: AI_PRESET.id, baseURL: AI_PRESET.baseURL, model: AI_PRESET.model, keyless: true };
      },
      isPreset: function () { return aiIsPreset(aiRead()); }
    },
    respondRemote: respondRemote
  };

  core.assistant = api;
  if (XZB.core && XZB.core !== core) { XZB.core.assistant = api; }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(
  typeof window !== 'undefined'
    ? window
    : (typeof globalThis !== 'undefined' ? globalThis : this)
);
