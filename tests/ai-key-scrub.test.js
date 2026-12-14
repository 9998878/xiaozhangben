'use strict';
/*
 * tests/ai-key-scrub.test.js
 * 2.47.5 止损回归：内置在线模型密钥不再随仓库发布；启动链按指纹清掉老设备上已播种的那把密钥。
 *
 * 背景：2.41.0 起千问 MaaS 端点 + qwen4-max + 明文密钥随公开仓库内置，密钥已进 git 历史，
 * 视为已泄露并应吊销。2.47.5 起：
 *   1) 源码里不再有明文密钥、不再内置端点、不再播种任何默认服务——空配置即「未配置 · 纯本地」；
 *   2) 启动链内联的 scrubLeakedAiKey() 按「长度 + FNV-1a 两轮指纹」认出老设备 localStorage 里
 *      当初自动播种的那把密钥，清掉密钥、关闭联网、撤回隐私告知；用户自己填的密钥一律不动；
 *   3) 三条出站口（测试探针 / 记账解析 / 通用对话）关思考（enable_thinking:false）的口径不变。
 *
 * 运行：node tests/ai-key-scrub.test.js（scripts/test.js 自动收集）
 * 加载方式与旧 ai-default-service.test.js 一致：node vm 沙箱执行 core-assistant.js，注入
 * localStorage stub 与 fetch 桩，不依赖真实网络；内联清理函数按源码切片进沙箱真跑。
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');

/* ============================== 极简测试骨架（支持异步） ============================== */

let passCount = 0;
let failCount = 0;
let currentSection = '';

function section(title) { currentSection = title; }

const CASES = [];
function regCase(name, fn) { CASES.push([currentSection, name, fn]); }

function check(cond, label) { if (!cond) { throw new Error(label); } }
function checkEq(actual, expected, label) {
  if (actual !== expected) {
    throw new Error(label + '：期望 ' + JSON.stringify(expected) + '，实际 ' + JSON.stringify(actual));
  }
}

/* ============================== 沙箱与桩 ============================== */

function makeLS() {
  const m = Object.create(null);
  const calls = { get: 0, set: 0, remove: 0 };
  return {
    _m: m,
    _calls: calls,
    getItem(k) { calls.get += 1; return Object.prototype.hasOwnProperty.call(m, k) ? m[k] : null; },
    setItem(k, v) { calls.set += 1; m[k] = String(v); },
    removeItem(k) { calls.remove += 1; delete m[k]; }
  };
}

const ls = makeLS();

const sandbox = {
  console,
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
const CORE_JS = fs.readFileSync(path.join(ROOT, 'js/modules/core-assistant.js'), 'utf8');
const INDEX_HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const AI_KEY_VALUE = 'xzb.ai.v1';

function chatEnvelope(content) {
  return JSON.stringify({ choices: [{ message: { role: 'assistant', content: content }, finish_reason: 'stop' }] });
}

async function withNet(stub, fn) {
  const prevFetch = sandbox.fetch;
  const prevNav = sandbox.navigator;
  sandbox.fetch = stub;
  sandbox.navigator = { onLine: true };
  try { return await fn(); }
  finally {
    sandbox.fetch = prevFetch;
    if (prevNav === undefined) { delete sandbox.navigator; } else { sandbox.navigator = prevNav; }
  }
}

/* 用户自填一份配置（2.47.5 之后这是唯一让联网生效的路） */
const TEST_KEY = 'sk-test-0123456789abcdef';
function configure() {
  ls.removeItem(AI_KEY_VALUE);
  const r = llm.setConfig({
    baseURL: 'https://api.example.com/v1',
    model: 'test-model',
    key: TEST_KEY,
    enabled: true,
    noticeAt: Date.now()
  });
  checkEq(r && r.ok, true, 'setConfig ok');
  checkEq(llm.ready(), true, '配置齐全后 ready');
}

/* ============================== 指纹（与 index.html 内联实现同算法） ============================== */

function fnv1a(s, seed) {
  let h = seed >>> 0;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}
function hex8(n) { return ('0000000' + n.toString(16)).slice(-8); }
function fingerprintOf(s) { return hex8(fnv1a(s, 0x811c9dc5)) + hex8(fnv1a(s, 0x9747b28c)); }

/* 抽出 index.html 里的内联清理函数源码；testKey 给定时把真实指纹/长度换成测试密钥的，
   逻辑本身一字不改——这样既能真跑实现，又不必在测试里写出那把已泄露的密钥。 */
const SCRUB_START = INDEX_HTML.indexOf('function scrubLeakedAiKey()');
const SCRUB_END = INDEX_HTML.indexOf('function boot()', SCRUB_START);
const SCRUB_SRC = SCRUB_START >= 0 && SCRUB_END > SCRUB_START ? INDEX_HTML.slice(SCRUB_START, SCRUB_END) : '';

function runScrub(store, testKey) {
  let src = SCRUB_SRC;
  if (testKey) {
    const before = src;
    src = src
      .replace(/c\.key\.length !== \d+/, 'c.key.length !== ' + testKey.length)
      .replace(/fp !== '[0-9a-f]{16}'/, "fp !== '" + fingerprintOf(testKey) + "'");
    check(src !== before, '指纹/长度常量应被换成测试值');
    check(src.indexOf('c.key.length !== ' + testKey.length) >= 0, '长度替换生效');
    check(src.indexOf("fp !== '" + fingerprintOf(testKey) + "'") >= 0, '指纹替换生效');
  }
  const sb = { localStorage: store, Math: Math, JSON: JSON, Date: Date };
  sb.global = sb;
  vm.createContext(sb);
  vm.runInContext(src + '\nscrubLeakedAiKey();', sb, { filename: 'inline-scrub' });
}

/* ============================== 用例 1：仓库里不再有内置密钥与默认服务 ============================== */

section('用例 1：源码不再内置密钥/端点，空配置即纯本地');

regCase('1.1 core-assistant.js 不含明文密钥、不含内置端点、不再导出播种函数', function () {
  check(CORE_JS.indexOf('sk-ws-') < 0, 'core-assistant.js 不得再出现明文密钥');
  check(CORE_JS.indexOf('maas.qianwenaiapi.com') < 0, 'core-assistant.js 不得再内置端点');
  check(CORE_JS.indexOf('var AI_DEFAULT_SERVICE') < 0, '内置默认服务常量应已删除');
  checkEq(typeof llm.seedDefaultService, 'undefined', 'seedDefaultService 应已删除');
});

regCase('1.2 index.html 不含明文密钥、不含内置端点、不再有播种函数', function () {
  check(INDEX_HTML.indexOf('sk-ws-') < 0, 'index.html 不得再出现明文密钥');
  check(INDEX_HTML.indexOf('maas.qianwenaiapi.com') < 0, 'index.html 不得再内置端点');
  check(INDEX_HTML.indexOf('seedDefaultAiService') < 0, '播种函数应已删除');
  check(INDEX_HTML.indexOf('oldOvh') < 0 && INDEX_HTML.indexOf('oldPoll') < 0, '旧预设升级逻辑应已删除');
});

regCase('1.3 空配置 = 安全默认：模块加载不写盘，getConfig 全空且 not ready', function () {
  ls.removeItem(AI_KEY_VALUE);
  ls._calls.set = 0;
  const cfg = llm.getConfig().cfg;
  checkEq(cfg.enabled, false, '默认关闭');
  checkEq(cfg.hasKey, false, '无密钥');
  checkEq(cfg.baseURL, '', '无地址');
  checkEq(cfg.model, '', '无模型');
  checkEq(cfg.ready, false, 'not ready');
  checkEq(llm.ready(), false, 'llmReady false');
  checkEq(ls._calls.set, 0, '模块不得自动写配置');
  checkEq(ls.getItem(AI_KEY_VALUE), null, 'localStorage 里不应有 xzb.ai.v1');
});

/* ============================== 用例 2：思考型模型适配（口径不变） ============================== */

section('用例 2：测试探针/记账解析/通用对话都关思考（enable_thinking:false）');

regCase('2.1 测试探针请求体带 enable_thinking:false，200+非空内容判连通', async function () {
  configure();
  let body = null;
  const res = await withNet(function (url, options) {
    body = JSON.parse(options.body);
    return Promise.resolve({ status: 200, text: function () { return Promise.resolve(chatEnvelope('{"ok":true}')); } });
  }, function () { return llm.test(); });
  checkEq(res && res.ok, true, '应判连通');
  checkEq(body.enable_thinking, false, '探针必须关思考（否则 16 token 被 reasoning 吃光）');
  checkEq(body.max_tokens, 16, '探针预算不变');
});

regCase('2.2 记账解析请求体带 enable_thinking:false', async function () {
  configure();
  let body = null;
  const res = await withNet(function (url, options) {
    body = JSON.parse(options.body);
    return Promise.resolve({ status: 200, text: function () {
      return Promise.resolve(chatEnvelope(JSON.stringify({ intent: 'need_clarify', clarify: { question: '金额？', options: [] } })));
    } });
  }, function () {
    return llm.plan({ raw: '记一笔午饭', today: '2026-11-24', bookId: 'bk_main', accounts: [], categories: [] });
  });
  checkEq(res && res.ok, true, 'plan 应成功');
  checkEq(body.enable_thinking, false, '记账解析必须关思考');
});

regCase('2.3 通用对话请求体带 enable_thinking:false', async function () {
  configure();
  let body = null;
  const res = await withNet(function (url, options) {
    body = JSON.parse(options.body);
    return Promise.resolve({ status: 200, text: function () { return Promise.resolve(chatEnvelope('{"ok":true}')); } });
  }, function () { return llm.chat([{ role: 'user', content: 'hi' }], {}); });
  checkEq(res && res.ok, true, 'chat 应成功');
  checkEq(body.enable_thinking, false, '通用对话必须关思考');
});

regCase('2.4 端点不认 enable_thinking：400 后剥掉重发一次成功', async function () {
  configure();
  const bodies = [];
  const res = await withNet(function (url, options) {
    bodies.push(String(options.body));
    if (bodies.length === 1) { return Promise.resolve({ status: 400 }); }
    return Promise.resolve({ status: 200, text: function () { return Promise.resolve(chatEnvelope('{"ok":true}')); } });
  }, function () { return llm.chat([{ role: 'user', content: 'hi' }], { timeoutMs: 500 }); });
  checkEq(res && res.ok, true, '剥字段重试后应成功');
  checkEq(bodies.length, 2, '恰好重发一次');
  check(bodies[0].indexOf('enable_thinking') >= 0, '首次带 enable_thinking');
  check(bodies[1].indexOf('enable_thinking') < 0, '重发必须剥掉 enable_thinking');
});

regCase('2.5 用户密钥只走 Authorization 头，不进请求体/配置视图', async function () {
  configure();
  const raw = JSON.parse(ls.getItem(AI_KEY_VALUE));
  checkEq(raw.key, TEST_KEY, '落盘的是用户自己的密钥');
  let seen = null;
  await withNet(function (url, options) {
    seen = options;
    return Promise.resolve({ status: 200, text: function () { return Promise.resolve(chatEnvelope('{"ok":true}')); } });
  }, function () { return llm.test(); });
  checkEq(seen.headers.Authorization, 'Bearer ' + raw.key, '密钥照发 Bearer');
  check(seen.body.indexOf(raw.key) < 0, '请求体不得含明文密钥');
  check(JSON.stringify(llm.getConfig()).indexOf(raw.key) < 0, '配置视图不得含明文密钥');
});

regCase('2.6 三条出站口都带 enable_thinking:false（源码锚点）', function () {
  const hits = CORE_JS.match(/enable_thinking: false/g) || [];
  check(hits.length >= 3, 'buildBody/llmTest/llmChat 应各带一处，实际 ' + hits.length);
});

/* ============================== 用例 3：启动链内联清理 ============================== */

section('用例 3：启动链按指纹清掉老设备上已播种的内置密钥');

regCase('3.1 内联清理函数在位并由启动链调用', function () {
  check(SCRUB_SRC.length > 0, 'index.html 应有内联 scrubLeakedAiKey');
  check(INDEX_HTML.indexOf('scrubLeakedAiKey();') >= 0, 'continueBoot 应调用清理');
  check(INDEX_HTML.indexOf("ls.getItem('xzb.ai.v1')") >= 0, '内联直读 localStorage');
});

regCase('3.2 指纹常量形状：长度 + 16 位十六进制，不含密钥片段', function () {
  check(/c\.key\.length !== \d{2,4}/.test(SCRUB_SRC), '应先比长度');
  const m = /fp !== '([0-9a-f]{16})'/.exec(SCRUB_SRC);
  check(m, '应有 16 位十六进制指纹');
  check(SCRUB_SRC.indexOf('sk-') < 0, '清理函数里不得出现密钥片段');
});

function seededConfig(key) {
  return JSON.stringify({
    v: 1, enabled: true,
    baseURL: 'https://maas.example.com/compatible-mode/v1',
    model: 'some-model',
    key: key, redact: 'names', noticeAt: 1765700000000
  });
}

regCase('3.3 命中指纹：密钥清空、联网关闭、告知撤回，地址/模型保留', function () {
  const fake = 'sk-leaked-' + 'A1b2C3d4'.repeat(10);
  const store = makeLS();
  store.setItem(AI_KEY_VALUE, seededConfig(fake));
  store._calls.set = 0;
  runScrub(store, fake);
  const c = JSON.parse(store.getItem(AI_KEY_VALUE));
  checkEq(c.key, '', '密钥必须清空');
  checkEq(c.enabled, false, '联网必须关闭');
  checkEq(Number(c.noticeAt), 0, '隐私告知必须撤回');
  checkEq(c.baseURL, 'https://maas.example.com/compatible-mode/v1', '地址保留（用户可换自己的密钥）');
  checkEq(c.model, 'some-model', '模型保留');
  checkEq(store._calls.set, 1, '只写一次');
});

regCase('3.4 同长度不同密钥：用户自己的密钥一个字节都不动', function () {
  const fake = 'sk-leaked-' + 'A1b2C3d4'.repeat(10);
  const mine = 'sk-mine---' + 'Z9y8X7w6'.repeat(10);
  checkEq(mine.length, fake.length, '前置：两条密钥等长');
  const store = makeLS();
  const before = seededConfig(mine);
  store.setItem(AI_KEY_VALUE, before);
  store._calls.set = 0;
  runScrub(store, fake);
  checkEq(store.getItem(AI_KEY_VALUE), before, '不得改写');
  checkEq(store._calls.set, 0, '不得写盘');
});

regCase('3.5 不同长度、缺密钥、无配置、坏 JSON：一律不写盘不抛', function () {
  const fake = 'sk-leaked-' + 'A1b2C3d4'.repeat(10);
  const cases = [
    ['不同长度', seededConfig('sk-short')],
    ['缺密钥', JSON.stringify({ v: 1, enabled: true, baseURL: 'https://x.example.com/v1', model: 'm', redact: 'names', noticeAt: 1 })],
    ['无配置', null],
    ['坏 JSON', '{bad json'],
    ['数组', '[]']
  ];
  for (const [label, raw] of cases) {
    const store = makeLS();
    if (raw !== null) { store.setItem(AI_KEY_VALUE, raw); }
    store._calls.set = 0;
    runScrub(store, fake);
    checkEq(store._calls.set, 0, label + '：不得写盘');
    if (raw !== null) { checkEq(store.getItem(AI_KEY_VALUE), raw, label + '：原值不动'); }
  }
});

regCase('3.6 未打补丁的真实源码对任意密钥零误伤（长度/指纹双重不命中）', function () {
  for (const key of ['sk-user-123', 'sk-' + 'x'.repeat(113), 'sk-' + 'y'.repeat(200)]) {
    const store = makeLS();
    const before = seededConfig(key);
    store.setItem(AI_KEY_VALUE, before);
    store._calls.set = 0;
    runScrub(store, null);
    checkEq(store.getItem(AI_KEY_VALUE), before, '密钥 ' + key.length + ' 字不得被动');
    checkEq(store._calls.set, 0, '不得写盘');
  }
});

/* ============================== 汇总 ============================== */

async function main() {
  for (const [sec, name, fn] of CASES) {
    if (currentSection !== sec) {
      currentSection = sec;
      console.log('\n' + sec);
    }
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
  console.log('\n通过 ' + passCount + ' / 失败 ' + failCount);
  if (failCount > 0) { process.exitCode = 1; }
}

main();
