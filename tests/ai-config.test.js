'use strict';
/*
 * tests/ai-config.test.js
 * 自检脚本：在线模型（AI 增强）配置链路修复（2.26.9，同一分支内的独立修复提交）。
 *
 * 用户主诉：设置页把密钥/接口地址/模型名都填了，却提示「地址、模型、密钥要填齐」。
 * 根因（本脚本逐条固化）：
 *   1) core-assistant 的出站前置门 llmNotReadyCode/llmTest 要求 noticeAt>0（隐私告知
 *      时间戳，A28：未告知不发请求），而 noticeAt 只能在小助手聊天页 / AI 解读页的
 *      弹卡里写入，设置页没有任何入口——填齐三项后「测试连接」必然被拦。
 *   2) 该失败返回 E_AS_NOT_CONFIGURED，设置页把它映射成「地址、模型、密钥要填齐」，
 *      与真实缺口（未同意隐私告知）无关，误导用户。
 *   3) 设置主页 llmRowValue 读取 getConfig 从未返回过的 cfg.status 字段，
 *      四态右值永远到不了「已开启」。
 *
 * 修复（js/screens/settings.js，不碰 core-assistant 的门与既有弹卡）：
 *   - AI 子页新增「同意隐私告知」开关（写/清 noticeAt，与 assistant.js acceptNotice
 *     及 insights.js 的口径一致）；
 *   - 「测试连接」在 noticeAt=0 时提前说明真实缺口，不再误报「要填齐」；
 *   - llmRowValue 改用 getConfig 实际提供的 ready 字段判定四态。
 *
 * 迭代3（2.26.9）：「已配置但未告知」分码 E_AS_NOT_ACKED（只增不改），
 * reasonOf → privacy → assistant 文案「已配置在线模型：先同意隐私告知再联网」，
 * 不再说「未启用在线模型」；ai-insights/settings 映射同步。用例 6 固化。
 *
 * 运行：node tests/ai-config.test.js
 *
 * 加载方式：core-assistant.js 头部无加载时依赖（全懒取），node vm 沙箱直接执行，
 * 注入 localStorage stub（真实读写路径）与 fetch/AbortController stub（出站层）。
 * 本脚本只读业务代码，不修改任何业务文件。
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');

/* ============================== 极简测试骨架（支持异步） ============================== */

let passCount = 0;
let failCount = 0;

let currentSection = '';

function section(title) {
  currentSection = title;
}

async function test(name, fn) {
  try {
    await fn();
    passCount += 1;
    console.log('  [PASS] ' + name);
  } catch (e) {
    failCount += 1;
    console.log('  [FAIL] ' + name);
    console.log('         -> ' + (e && e.message ? e.message : String(e)));
  }
}

/* 用例先登记（带所属分组）、main 里顺序 await 执行：避免异步用例与汇总输出乱序 */
const CASES = [];
function regCase(name, fn) { CASES.push([currentSection, name, fn]); }

function check(cond, label) {
  if (!cond) { throw new Error(label); }
}

function checkEq(actual, expected, label) {
  if (actual !== expected) {
    throw new Error(label + '：期望 ' + JSON.stringify(expected) + '，实际 ' + JSON.stringify(actual));
  }
}

/* ============================== 沙箱与桩 ============================== */

/* 内存 localStorage：aiRead/aiWrite 的真实读写路径 */
function makeLS() {
  const m = Object.create(null);
  return {
    _m: m,
    getItem(k) { return Object.prototype.hasOwnProperty.call(m, k) ? m[k] : null; },
    setItem(k, v) { m[k] = String(v); },
    removeItem(k) { delete m[k]; }
  };
}

const ls = makeLS();

const sandbox = {
  console,
  /* 出站层桩：拒绝连接——test() 走到网络层时返回 NET_* 系错误码（而非 NOT_CONFIGURED），
     用「错误码家族变化」证明 noticeAt 门已通过；不依赖真实网络。 */
  fetch() { return Promise.reject(new Error('sandbox: no network')); },
  AbortController,
  setTimeout,
  clearTimeout,
  Date,
  JSON,
  Promise,
  Math,
  Number,
  String,
  Object,
  Array,
  isFinite,
  localStorage: ls
};
sandbox.global = sandbox;
vm.createContext(sandbox);
vm.runInContext(
  fs.readFileSync(path.join(ROOT, 'js/modules/core-assistant.js'), 'utf8'),
  sandbox,
  { filename: 'js/modules/core-assistant.js' }
);

const llm = sandbox.XZB.Core.assistant.llm;
const AI_KEY_VALUE = 'xzb.ai.v1';

/* 预置「用户已填齐三项并打开开关」的状态（设置页 apply() + toggle 的真实 patch 口径） */
function seedCompleteConfig() {
  ls.removeItem(AI_KEY_VALUE);
  const r1 = llm.setConfig({ baseURL: 'https://api.example.com/v1', model: 'gpt-4o-mini', key: 'sk-test-1234567890' });
  const r2 = llm.setConfig({ enabled: true });
  if (!(r1 && r1.ok === true) || !(r2 && r2.ok === true)) {
    throw new Error('预置配置写入失败');
  }
}

/* ============================== 用例 1：主诉复现（修复前行为固化） ============================== */

section('用例 1：主诉复现——三项填齐仍被拦（noticeAt=0 门）');

regCase('1.1 三项填齐 + 开关打开：hasKey/baseURL/model 全真，但 noticeAt=0', function () {
  seedCompleteConfig();
  const cfg = llm.getConfig().cfg;
  checkEq(cfg.hasKey, true, 'hasKey');
  checkEq(!!cfg.baseURL, true, 'baseURL');
  checkEq(!!cfg.model, true, 'model');
  checkEq(Number(cfg.noticeAt) > 0, false, 'noticeAt 应仍为 0（设置页旧版无入口）');
});

regCase('1.2 ready()=false：设置主页四态判定落「未就绪」', function () {
  checkEq(llm.ready(), false, 'ready()');
});

/* 迭代3 起「已配置但未告知」分码 E_AS_NOT_ACKED，不再与「没配置」混用误导。 */
regCase('1.3 test() 在已配置+未告知时返回 E_AS_NOT_ACKED（分码后如实点名缺口）', async function () {
  const res = await llm.test();
  checkEq(res && res.code, 'E_AS_NOT_ACKED', 'test().code');
  checkEq(res && res.ok, false, 'test().ok');
});

/* ============================== 用例 2：修复验证——设置页告知开关语义 ============================== */

section('用例 2：noticeAt 写入/撤回（新增开关的后端语义）');

regCase('2.1 setConfig({noticeAt}) 同意后 ready()=true，test() 不再返回 NOT_CONFIGURED', async function () {
  seedCompleteConfig();
  const ack = llm.setConfig({ noticeAt: Date.now() });
  checkEq(ack && ack.ok, true, 'setConfig noticeAt');
  checkEq(llm.ready(), true, 'ready()');
  const res = await llm.test();
  check(res && res.code !== 'E_AS_NOT_CONFIGURED', 'test() 不应再报 NOT_CONFIGURED，实际 ' + JSON.stringify(res));
  checkEq(res && res.ok, false, '沙箱无网络，ok 应为 false（NET_* 系）');
});

regCase('2.2 setConfig({noticeAt:0}) 撤回后 ready()=false，test() 重新被拦', async function () {
  llm.setConfig({ noticeAt: 0 });
  checkEq(llm.ready(), false, 'ready()');
  const res = await llm.test();
  checkEq(res && res.code, 'E_AS_NOT_ACKED', 'test().code');
});

regCase('2.3 noticeAt 只认正数：负数/NaN/字符串数字之外的值回落 0', function () {
  llm.setConfig({ noticeAt: -5 });
  checkEq(Number(llm.getConfig().cfg.noticeAt) > 0, false, '负数');
  llm.setConfig({ noticeAt: 'abc' });
  checkEq(Number(llm.getConfig().cfg.noticeAt) > 0, false, '非数字');
  const at = Date.now();
  llm.setConfig({ noticeAt: String(at) });
  checkEq(Number(llm.getConfig().cfg.noticeAt) > 0, true, '数字字符串应被 Number() 接受');
});

/* ============================== 用例 3：配置边界（与主诉相邻的坑） ============================== */

section('用例 3：配置读写边界（掩码不覆盖、URL 规整、持久形状）');

regCase('3.1 掩码回传不覆盖真密钥（T06）：•••• 开头的输入视为「不改」', function () {
  seedCompleteConfig();
  const r = llm.setConfig({ key: '••••7890' });
  checkEq(r && r.ok, true, 'setConfig');
  const raw = JSON.parse(ls.getItem(AI_KEY_VALUE));
  checkEq(raw.key, 'sk-test-1234567890', '密钥原文不应被掩码覆盖');
});

regCase('3.2 URL 规整：尾斜杠剥离；非法 scheme / 过短地址拒绝且不落盘', function () {
  seedCompleteConfig();
  const okUrl = llm.setConfig({ baseURL: 'https://api.example.com/v1/' });
  checkEq(okUrl && okUrl.ok, true, '合法 URL 应通过');
  const saved = llm.getConfig().cfg.baseURL;
  checkEq(saved.charAt(saved.length - 1) !== '/', true, '尾斜杠应被剥离：' + saved);
  const bad1 = llm.setConfig({ baseURL: 'ftp://api.example.com/v1' });
  checkEq(bad1 && bad1.ok, false, '非 http(s) 应拒绝');
  const bad2 = llm.setConfig({ baseURL: 'https:///x' });
  checkEq(bad2 && bad2.ok, false, '三斜杠应拒绝');
  const bad3 = llm.setConfig({ baseURL: 'https://a' });
  checkEq(bad3 && bad3.ok, false, '过短地址应拒绝');
});

regCase('3.3 localStorage 持久形状：v/enabled/baseURL/model/key/redact/noticeAt 七字段', function () {
  seedCompleteConfig();
  llm.setConfig({ noticeAt: Date.now() });
  const raw = JSON.parse(ls.getItem(AI_KEY_VALUE));
  checkEq(raw.v, 1, 'v');
  checkEq(raw.enabled, true, 'enabled');
  checkEq(typeof raw.baseURL, 'string', 'baseURL');
  checkEq(typeof raw.model, 'string', 'model');
  checkEq(typeof raw.key, 'string', 'key');
  check(['names', 'none'].indexOf(raw.redact) >= 0, 'redact 枚举: ' + raw.redact);
  check(Number(raw.noticeAt) > 0, 'noticeAt>0');
});

regCase('3.4 空配置读回：缺键/损坏 JSON 一律回落安全默认值且不抛', function () {
  ls.removeItem(AI_KEY_VALUE);
  const cfg = llm.getConfig().cfg;
  checkEq(cfg.hasKey, false, 'hasKey');
  checkEq(cfg.enabled, false, 'enabled');
  ls.setItem(AI_KEY_VALUE, '{broken json');
  const cfg2 = llm.getConfig().cfg;
  checkEq(cfg2.hasKey, false, '损坏 JSON 回落默认');
  checkEq(Number(cfg2.noticeAt) > 0, false, 'noticeAt 回落 0');
});

/* ============================== 用例 6：迭代3 分码（E_AS_NOT_ACKED） ============================== */

section('用例 6：E_AS_NOT_ACKED 分码与消费方映射（2.26.9 迭代3）');

regCase('6.1 分码矩阵：未配置/已配置未告知/关开关 各归各码，chat 门同语义', async function () {
  ls.removeItem(AI_KEY_VALUE);
  let res = await llm.test();
  checkEq(res && res.code, 'E_AS_NOT_CONFIGURED', '未配置 → NOT_CONFIGURED');
  seedCompleteConfig();
  res = await llm.test();
  checkEq(res && res.code, 'E_AS_NOT_ACKED', '已配置+未告知 → NOT_ACKED');
  const chatGate = await llm.chat([{ role: 'user', content: 'hi' }]);
  checkEq(chatGate && chatGate.code, 'E_AS_NOT_ACKED', 'chat 门同码且不出网');
  llm.setConfig({ noticeAt: Date.now() });
  llm.setConfig({ enabled: false });
  const chatGate2 = await llm.chat([{ role: 'user', content: 'hi' }]);
  checkEq(chatGate2 && chatGate2.code, 'E_AS_AI_DISABLED', '配置齐+已告知+关开关 → AI_DISABLED');
});

/* ============================== 用例 7：解析超时预算（2.26.11） ============================== */

section('用例 7：记账解析超时预算——6s 门误杀云端慢响应（2.26.11）');

regCase('7.1 常量分层：测试连接仍 6s，记账解析 20s', function () {
  const AS = sandbox.XZB.Core.assistant;
  checkEq(AS.LLM_TIMEOUT_MS, 6000, 'LLM_TIMEOUT_MS（测试连接等短探测）');
  check(Number(AS.LLM_PLAN_TIMEOUT_MS) >= 15000,
    'LLM_PLAN_TIMEOUT_MS 应 >= 15000，实际 ' + AS.LLM_PLAN_TIMEOUT_MS);
});

regCase('7.3 行为：响应在 6.2s 才回来（超过旧 6s 门）时 llmPlan 仍成功（2.28.2 起等比缩时 100×，先后关系不变）', async function () {
  seedCompleteConfig();
  llm.setConfig({ noticeAt: Date.now() });
  const originalFetch = sandbox.fetch;
  const originalSetTimeout = sandbox.setTimeout;
  const SCALE = 100; /* 真实 6.2s → 62ms；httpOnce 的 20s 超时门 → 200ms，谁先谁后不变 */
  sandbox.setTimeout = function (fn, ms) { return originalSetTimeout(fn, (Number(ms) || 0) / SCALE); };
  const payload = {
    choices: [{
      finish_reason: 'stop',
      message: { content: '{"intent":"need_clarify","clarify":{"question":"记多少？","options":[]}}' }
    }]
  };
  sandbox.fetch = function () {
    return new Promise(function (resolve) {
      sandbox.setTimeout(function () {
        resolve({ status: 200, text: function () { return Promise.resolve(JSON.stringify(payload)); } });
      }, 6200);
    });
  };
  try {
    const res = await llm.plan({ raw: '午饭', today: '2026-11-06', bookId: 'b1', accounts: [], categories: [] });
    checkEq(res && res.ok, true, 'plan().ok（旧 6s 门会在此超时并被回落本地）');
  } finally {
    sandbox.fetch = originalFetch;
    sandbox.setTimeout = originalSetTimeout;
  }
});

/* ============================== 用例 9：https 页面里的 http:// 接口地址（2.26.13） ============================== */

section('用例 9：混合内容预检——https 页面不许填 http://（2.26.13）');

/* 切换页面协议：aiMixedBlock 读 global.location.protocol，沙箱 global 就是 sandbox 本身。
   用例跑完恢复原状，避免污染其它用例（默认沙箱没有 location，等价于「协议未知」）。 */
async function withPageProtocol(protocol, fn) {
  const had = Object.prototype.hasOwnProperty.call(sandbox, 'location');
  const prev = sandbox.location;
  sandbox.location = { protocol: protocol };
  try {
    return await fn();
  } finally {
    if (had) { sandbox.location = prev; } else { delete sandbox.location; }
  }
}

regCase('9.1 https 页面保存 http:// 地址：回 E_AS_NET_MIXED 且原配置不被覆盖', async function () {
  await withPageProtocol('https:', function () {
    seedCompleteConfig();
    const before = llm.getConfig().cfg.baseURL;
    const r = llm.setConfig({ baseURL: 'http://api.example.com/v1' });
    checkEq(r && r.ok, false, 'setConfig().ok');
    checkEq(r && r.code, 'E_AS_NET_MIXED', 'setConfig().code');
    checkEq(r && r.field, 'baseURL', 'setConfig().field');
    checkEq(llm.getConfig().cfg.baseURL, before, '被拒的地址不应写进存储');
  });
});

regCase('9.2 回环地址豁免：https 页面填 http://127.0.0.1 / http://localhost 仍可保存', async function () {
  await withPageProtocol('https:', function () {
    seedCompleteConfig();
    const r1 = llm.setConfig({ baseURL: 'http://127.0.0.1:11434/v1' });
    checkEq(r1 && r1.ok, true, '127.0.0.1 应放行（本地模型反代）');
    checkEq(llm.getConfig().cfg.baseURL, 'http://127.0.0.1:11434/v1', '127.0.0.1 地址应落盘');
    const r2 = llm.setConfig({ baseURL: 'http://localhost:8080/v1' });
    checkEq(r2 && r2.ok, true, 'localhost 应放行');
  });
});

regCase('9.3 旧配置里的 http:// 地址：test()/plan() 直接回 E_AS_NET_MIXED 且不出网', async function () {
  await withPageProtocol('https:', async function () {
    seedCompleteConfig();
    llm.setConfig({ noticeAt: Date.now() });
    /* 绕过 setConfig 的门直接写盘：模拟旧版本遗留或别处同步来的配置 */
    const raw = JSON.parse(ls.getItem(AI_KEY_VALUE));
    raw.baseURL = 'http://api.example.com/v1';
    ls.setItem(AI_KEY_VALUE, JSON.stringify(raw));
    checkEq(llm.getConfig().cfg.baseURL, 'http://api.example.com/v1', '前置：http 地址已在配置里');
    let calls = 0;
    const originalFetch = sandbox.fetch;
    sandbox.fetch = function () { calls += 1; return Promise.reject(new Error('mixed: should not fetch')); };
    try {
      const res = await llm.test();
      checkEq(res && res.ok, false, 'test().ok');
      checkEq(res && res.code, 'E_AS_NET_MIXED', 'test().code');
      const plan = await llm.plan({ raw: '午饭 35', today: '2026-11-06', bookId: 'b1', accounts: [], categories: [] });
      checkEq(plan && plan.code, 'E_AS_NET_MIXED', 'plan().code');
      checkEq(calls, 0, '混合内容必须在出网前拦下，实际 fetch 被调 ' + calls + ' 次');
    } finally {
      sandbox.fetch = originalFetch;
    }
  });
});

regCase('9.4 本地 http 页面（dev server）照旧可填 http://：只在 https 页面拦', async function () {
  await withPageProtocol('http:', function () {
    seedCompleteConfig();
    const r = llm.setConfig({ baseURL: 'http://api.example.com/v1' });
    checkEq(r && r.ok, true, 'http 页面应放行');
    checkEq(llm.getConfig().cfg.baseURL, 'http://api.example.com/v1', '应正常落盘');
  });
});

/* ============================== 用例 10：清除数据删密钥 + 测试连接报错（2.27.1） ============================== */

section('用例 10：清除本机数据删 AI 密钥 + 测试连接报错不覆盖（2.27.1）');

regCase('10.1 llm.clearKey()：整键删除 xzb.ai.v1，幂等，不波及其他键', function () {
  seedCompleteConfig();
  check(ls.getItem(AI_KEY_VALUE) !== null, '预置后 xzb.ai.v1 应存在');
  ls.setItem('xzb.other.v1', 'keep');
  const r = llm.clearKey();
  checkEq(r && r.ok, true, 'clearKey 应返回 ok:true');
  checkEq(ls.getItem(AI_KEY_VALUE), null, 'xzb.ai.v1 应被整键删除');
  checkEq(llm.getConfig().cfg.hasKey, false, '清除后 hasKey 应为 false');
  checkEq(ls.getItem('xzb.other.v1'), 'keep', '其他 localStorage 键不受影响');
  const r2 = llm.clearKey();
  checkEq(r2 && r2.ok, true, '重复清除应幂等');
  ls.removeItem('xzb.other.v1');
});

/* ============================== 用例 13：httpOnce 异常矩阵与密钥不出域（2.28.1） ============================== */

section('用例 13：httpOnce 异常矩阵与密钥不出域（经 llm.chat + fetch 桩）');

const KEY_SENTINEL = 'sk-test-1234567890';

function ackCompleteConfig() {
  seedCompleteConfig();
  const r = llm.setConfig({ noticeAt: Date.now() });
  if (!(r && r.ok === true)) { throw new Error('预置告知写入失败'); }
}

/* 换 fetch 桩与 onLine 状态（用后还原）；onLine 只认 true/false，其余不动 navigator */
async function withNet(stub, navigatorOnLine, fn) {
  const prevFetch = sandbox.fetch;
  const prevNav = sandbox.navigator;
  sandbox.fetch = stub;
  if (navigatorOnLine === true || navigatorOnLine === false) {
    sandbox.navigator = { onLine: navigatorOnLine };
  }
  try { return await fn(); }
  finally {
    sandbox.fetch = prevFetch;
    if (prevNav === undefined) { delete sandbox.navigator; } else { sandbox.navigator = prevNav; }
  }
}

const CHAT_MSGS = [{ role: 'user', content: 'hi' }];

regCase('13.1 密钥不出域：key 只在 Authorization 头，URL/body/配置视图均无明文', async function () {
  ackCompleteConfig();
  let seen = null;
  const res = await withNet(function (url, options) {
    seen = { url: url, options: options };
    return Promise.resolve({ status: 200, text: function () { return Promise.resolve('{"ok":true}'); } });
  }, true, function () {
    return llm.chat(CHAT_MSGS, { timeoutMs: 500 });
  });
  checkEq(res && res.ok, true, '请求应成功返回');
  checkEq(seen.url, 'https://api.example.com/v1/chat/completions', 'URL = baseURL + /chat/completions');
  checkEq(seen.options.headers.Authorization, 'Bearer ' + KEY_SENTINEL, 'key 只出现在 Authorization 头');
  check(seen.options.body.indexOf(KEY_SENTINEL) < 0, '请求体不得含明文 key');
  const view = JSON.stringify(llm.getConfig());
  check(view.indexOf(KEY_SENTINEL) < 0, 'getConfig() 视图不得含明文 key（只有掩码）');
  check(view.indexOf('••••') >= 0, '视图应含掩码');
});

regCase('13.2 400 → E_AS_NET_CONFIG（不可重试）', async function () {
  ackCompleteConfig();
  const res = await withNet(function () { return Promise.resolve({ status: 400 }); }, true,
    function () { return llm.chat(CHAT_MSGS, {}); });
  checkEq(res.code, 'E_AS_NET_CONFIG', '400 归配置');
  checkEq(res.retryable, false, '400 不可重试');
});

regCase('13.3 429 → E_AS_NET_RATE，reason=rate，可重试', async function () {
  ackCompleteConfig();
  const res = await withNet(function () { return Promise.resolve({ status: 429 }); }, true,
    function () { return llm.chat(CHAT_MSGS, {}); });
  checkEq(res.code, 'E_AS_NET_RATE', '429 归限流');
  checkEq(res.reason, 'rate', 'reason=rate');
  checkEq(res.retryable, true, '限流可重试');
});

regCase('13.4 5xx → E_AS_NET_RATE 但 reason=server（服务端故障 ≠ 限流，2.28.1）', async function () {
  ackCompleteConfig();
  const res = await withNet(function () { return Promise.resolve({ status: 503 }); }, true,
    function () { return llm.chat(CHAT_MSGS, {}); });
  checkEq(res.code, 'E_AS_NET_RATE', '码与限流同桶（同为可重试网络错误）');
  checkEq(res.reason, 'server', 'reason 必须是 server');
  checkEq(res.retryable, true, '可重试');
});

regCase('13.5 200 + 非 JSON body → E_AS_NET_BAD', async function () {
  ackCompleteConfig();
  const res = await withNet(function () {
    return Promise.resolve({ status: 200, text: function () { return Promise.resolve('这不是 JSON'); } });
  }, true, function () { return llm.chat(CHAT_MSGS, {}); });
  checkEq(res.code, 'E_AS_NET_BAD', '非法 body 归 NET_BAD');
});

regCase('13.6 fetch 抛错（DNS/拒连/CORS）且 onLine=true → E_AS_NET_CONFIG + reason=net', async function () {
  ackCompleteConfig();
  const res = await withNet(function () { return Promise.reject(new TypeError('Failed to fetch')); }, true,
    function () { return llm.chat(CHAT_MSGS, {}); });
  checkEq(res.code, 'E_AS_NET_CONFIG', '码仍归配置兜底桶');
  checkEq(res.reason, 'net', 'reason 必须是 net（与「没配置」区分开）');
});

regCase('13.7 断网（onLine=false）→ E_AS_NET_OFFLINE + reason=offline（死键激活，2.28.1）', async function () {
  ackCompleteConfig();
  const res = await withNet(function () { return Promise.reject(new TypeError('Failed to fetch')); }, false,
    function () { return llm.chat(CHAT_MSGS, {}); });
  checkEq(res.code, 'E_AS_NET_OFFLINE', '断网应归独立码');
  checkEq(res.reason, 'offline', 'reason=offline');
});

regCase('13.8 真超时（timeoutMs=1 + 永不 resolve）→ E_AS_NET_TIMEOUT', async function () {
  ackCompleteConfig();
  const res = await withNet(function () { return new Promise(function () {}); }, true,
    function () { return llm.chat(CHAT_MSGS, { timeoutMs: 1 }); });
  checkEq(res.code, 'E_AS_NET_TIMEOUT', '超时归 NET_TIMEOUT');
  checkEq(res.reason, 'timeout', 'reason=timeout');
});

/* ============================== 用例 14：传输层健壮性（2.28.2） ============================== */

section('用例 14：400 剥可选字段重试、端点防双拼、401/403 点名密钥（2.28.2）');

regCase('14.1 端点不认 response_format：400 后自动剥掉重发一次，第二次成功', async function () {
  ackCompleteConfig();
  const bodies = [];
  const res = await withNet(function (url, options) {
    bodies.push(String(options.body));
    if (bodies.length === 1) { return Promise.resolve({ status: 400 }); }
    return Promise.resolve({ status: 200, text: function () { return Promise.resolve('{"ok":true}'); } });
  }, true, function () { return llm.chat(CHAT_MSGS, { timeoutMs: 500 }); });
  checkEq(res && res.ok, true, '剥字段重试后应成功');
  checkEq(bodies.length, 2, '恰好重发一次');
  check(bodies[0].indexOf('response_format') >= 0, '首次请求仍带 response_format');
  check(bodies[1].indexOf('response_format') < 0, '重发必须剥掉 response_format');
  checkEq(JSON.parse(bodies[1]).model, 'gpt-4o-mini', '其余字段原样保留');
});

regCase('14.2 端点连剥字段后仍 400：恰好 2 次 fetch，终态 E_AS_NET_CONFIG（不循环）', async function () {
  ackCompleteConfig();
  let calls = 0;
  const res = await withNet(function () {
    calls += 1;
    return Promise.resolve({ status: 400 });
  }, true, function () { return llm.chat(CHAT_MSGS, { timeoutMs: 500 }); });
  checkEq(calls, 2, '最多重发一次');
  checkEq(res.code, 'E_AS_NET_CONFIG', '终态归配置');
});

regCase('14.3 401 → E_AS_NET_CONFIG + reason=auth（点名密钥，2.28.2）', async function () {
  ackCompleteConfig();
  const res = await withNet(function () { return Promise.resolve({ status: 401 }); }, true,
    function () { return llm.chat(CHAT_MSGS, { timeoutMs: 500 }); });
  checkEq(res.code, 'E_AS_NET_CONFIG', '码仍归配置桶');
  checkEq(res.reason, 'auth', 'reason 必须是 auth');
});

regCase('14.4 endpointOf 防双拼：baseURL 已含 /chat/completions 时不再追加', async function () {
  ackCompleteConfig();
  llm.setConfig({ baseURL: 'https://api.example.com/v1/chat/completions' });
  let seenUrl = '';
  const res = await withNet(function (url) {
    seenUrl = url;
    return Promise.resolve({ status: 200, text: function () { return Promise.resolve('{"ok":true}'); } });
  }, true, function () { return llm.chat(CHAT_MSGS, { timeoutMs: 500 }); });
  checkEq(res && res.ok, true, '请求应成功');
  checkEq(seenUrl, 'https://api.example.com/v1/chat/completions', '不得双拼成 /chat/completions/chat/completions');
});

regCase('14.5 回环豁免补齐：https 页面填 http://[::ffff:127.0.0.1]:8080 / http://localhost. 仍可保存', async function () {
  await withPageProtocol('https:', function () {
    seedCompleteConfig();
    const r1 = llm.setConfig({ baseURL: 'http://[::ffff:127.0.0.1]:8080/v1' });
    checkEq(r1 && r1.ok, true, 'IPv6 映射回环应放行：' + JSON.stringify(r1));
    const r2 = llm.setConfig({ baseURL: 'http://localhost.:8080/v1' });
    checkEq(r2 && r2.ok, true, 'localhost.（FQDN 尾点）应放行：' + JSON.stringify(r2));
  });
});

regCase('14.6 合法短域名不再被拒：http://a.io（11 字符）可保存', async function () {
  await withPageProtocol('http:', function () {
    seedCompleteConfig();
    const r = llm.setConfig({ baseURL: 'http://a.io' });
    checkEq(r && r.ok, true, '11 字符合法短域名应放行：' + JSON.stringify(r));
  });
});

/* ============================== 汇总 ============================== */

(async function main() {
  let lastSection = '';
  for (let i = 0; i < CASES.length; i += 1) {
    if (CASES[i][0] !== lastSection) {
      lastSection = CASES[i][0];
      console.log('\n===== ' + lastSection + ' =====');
    }
    await test(CASES[i][1], CASES[i][2]);
  }
  console.log('\n=========================================');
  console.log('通过 ' + passCount + ' / 失败 ' + failCount);
  console.log(failCount === 0 ? '总结论：全绿 PASS' : '总结论：存在 FAIL，见上方 [FAIL] 明细');
  console.log('=========================================');
  process.exitCode = failCount === 0 ? 0 : 1;
})();
