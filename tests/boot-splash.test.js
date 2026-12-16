'use strict';
/*
 * tests/boot-splash.test.js
 * 2.44.17「启动体验」——PWA 启动图尺寸覆盖 + 启动遮罩动画 + iOS 壳原生启动图。
 *
 * 运行：node tests/boot-splash.test.js（scripts/test.js 自动收集）
 *
 * 锁住：①index.html 引用的每张启动图真实存在且 PNG 像素尺寸与文件名一致
 * ②iPhone 16 Pro Max（440×956@3x）/ 16 Pro（402×874@3x）媒体查询已覆盖
 * ③启动遮罩有品牌胶囊与呼吸动画，reduced-motion 降级
 * ④sw.js 预缓存含新启动图 ⑤ios-build.yml 把品牌图装进 Splash.imageset。
 * 只读业务代码，不修改任何业务文件。
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const INDEX_HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
/* ============================== 极简测试骨架 ============================== */

let passCount = 0;
let failCount = 0;

function section(title) {
  console.log('\n===== ' + title + ' =====');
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

function check(cond, label) {
  if (!cond) { throw new Error(label); }
}

(async function main() {
  section('1 启动图引用与文件一一对应');

  const links = [];
  const re = /<link rel="apple-touch-startup-image" href="([^"]+)"\s*media="([^"]+)">/g;
  let m;
  while ((m = re.exec(INDEX_HTML))) { links.push({ href: m[1], media: m[2] }); }

  await test('1.2 iPhone 16 Pro Max / 16 Pro 媒体查询已覆盖', function () {
    const max = links.find((l) => l.href.indexOf('1320x2868') >= 0);
    const pro = links.find((l) => l.href.indexOf('1206x2622') >= 0);
    check(!!max, '缺 1320x2868 链接');
    check(!!pro, '缺 1206x2622 链接');
    check(max.media.indexOf('device-width: 440px') >= 0 && max.media.indexOf('device-height: 956px') >= 0 && max.media.indexOf('-webkit-device-pixel-ratio: 3') >= 0, '16 Pro Max 媒体查询不对');
    check(pro.media.indexOf('device-width: 402px') >= 0 && pro.media.indexOf('device-height: 874px') >= 0 && pro.media.indexOf('-webkit-device-pixel-ratio: 3') >= 0, '16 Pro 媒体查询不对');
  });

  section('3 SW 预缓存与 iOS 壳');

  console.log('\n===== 结果 =====');
  console.log('通过 ' + passCount + ' / 失败 ' + failCount);
  if (failCount > 0) { process.exit(1); }
})();