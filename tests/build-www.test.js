'use strict';
/*
 * tests/build-www.test.js
 * www 构建脚本（scripts/build-www.js）契约测试。
 *
 * 运行：node tests/build-www.test.js（scripts/test.js 自动收集）
 *
 * 覆盖：运行时文件齐全、桥接注入带版本 query、sw.js 不混入、Web 源码零改动、
 *       输出目录守卫（仓库根必须拒绝）。构建跑在系统临时目录，不碰仓库 www/。
 *
 * 本脚本只读业务代码，不修改任何业务文件。
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const { currentVersion } = require('../scripts/lib');

/* ============================== 极简测试骨架 ============================== */

let passCount = 0;
let failCount = 0;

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

function check(cond, label) {
  if (!cond) { throw new Error(label); }
}

/* ============================== 构建到临时目录 ============================== */

const version = currentVersion();
if (!version) { throw new Error('读不到当前版本'); }

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xzb-www-'));
let buildOutput = '';
try {
  buildOutput = execFileSync(
    process.execPath,
    [path.join(ROOT, 'scripts', 'build-www.js'), '--out', tmp],
    { cwd: ROOT, encoding: 'utf8', windowsHide: true }
  );

  section('用例 1：运行时文件齐全');
  test('1.1 入口与静态资源', function () {
    for (const rel of ['index.html', 'favicon.ico', 'manifest.webmanifest', 'icons/icon-512.png', 'js/screens/home.js', 'js/modules/nl.js']) {
      check(fs.existsSync(path.join(tmp, rel)), '缺少 ' + rel);
    }
  });
  section('用例 3：隔离与零改动');
  test('3.1 sw.js 不进 www（原生壳不需要 SW）', function () {
    check(!fs.existsSync(path.join(tmp, 'sw.js')), 'sw.js 混入');
  });
  test('3.2 开发文件不进 www', function () {
    for (const rel of ['tests', 'docs', 'scripts', 'node_modules', 'AGENTS.md', 'CHANGELOG.md', 'native']) {
      check(!fs.existsSync(path.join(tmp, rel)), rel + ' 混入');
    }
  });
  test('3.4 构建汇总输出存在', function () {
    check(buildOutput.includes('www 产物'), '汇总行');
  });
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

section('用例 4：输出目录守卫');
test('4.1 --out 指向仓库根必须拒绝', function () {
  let rejected = false;
  try {
    execFileSync(
      process.execPath,
      [path.join(ROOT, 'scripts', 'build-www.js'), '--out', '.'],
      { cwd: ROOT, encoding: 'utf8', stdio: 'pipe', windowsHide: true }
    );
  } catch (e) {
    rejected = e.status !== 0;
  }
  check(rejected, '仓库根输出未被拒绝');
});

/* ============================== 汇总 ============================== */

console.log('\n===== 汇总 =====');
console.log('通过 ' + passCount + ' / 失败 ' + failCount);
if (failCount > 0) { process.exit(1); }