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
const SW_JS = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
const IOS_YML = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'ios-build.yml'), 'utf8');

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

function checkEq(actual, expected, label) {
  if (actual !== expected) {
    throw new Error(label + '：期望 ' + JSON.stringify(expected) + '，实际 ' + JSON.stringify(actual));
  }
}

/* PNG IHDR：宽在字节 16-19、高在 20-23（大端） */
function pngSize(file) {
  const buf = fs.readFileSync(file);
  check(buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47, '不是 PNG：' + file);
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}

(async function main() {
  section('1 启动图引用与文件一一对应');

  const links = [];
  const re = /<link rel="apple-touch-startup-image" href="([^"]+)"\s*media="([^"]+)">/g;
  let m;
  while ((m = re.exec(INDEX_HTML))) { links.push({ href: m[1], media: m[2] }); }

  await test('1.1 共 10 张启动图链接，文件全部存在且像素尺寸与文件名一致', function () {
    checkEq(links.length, 10, '启动图链接数');
    for (const link of links) {
      const file = path.join(ROOT, link.href);
      check(fs.existsSync(file), '缺文件：' + link.href);
      const name = path.basename(link.href).match(/splash-(\d+)x(\d+)\.png/);
      check(!!name, '文件名不含尺寸：' + link.href);
      const size = pngSize(file);
      checkEq(size.w, Number(name[1]), link.href + ' 宽');
      checkEq(size.h, Number(name[2]), link.href + ' 高');
    }
  });

  await test('1.2 iPhone 16 Pro Max / 16 Pro 媒体查询已覆盖', function () {
    const max = links.find((l) => l.href.indexOf('1320x2868') >= 0);
    const pro = links.find((l) => l.href.indexOf('1206x2622') >= 0);
    check(!!max, '缺 1320x2868 链接');
    check(!!pro, '缺 1206x2622 链接');
    check(max.media.indexOf('device-width: 440px') >= 0 && max.media.indexOf('device-height: 956px') >= 0 && max.media.indexOf('-webkit-device-pixel-ratio: 3') >= 0, '16 Pro Max 媒体查询不对');
    check(pro.media.indexOf('device-width: 402px') >= 0 && pro.media.indexOf('device-height: 874px') >= 0 && pro.media.indexOf('-webkit-device-pixel-ratio: 3') >= 0, '16 Pro 媒体查询不对');
  });

  section('2 启动遮罩：品牌内容 + 呼吸动画');

  await test('2.1 遮罩含字标与黄胶囊（与 splash 同款）', function () {
    const start = INDEX_HTML.indexOf('<div id="boot"');
    const block = INDEX_HTML.slice(start, INDEX_HTML.indexOf('</noscript>', start));
    check(block.indexOf('app-boot__inner') >= 0, '缺 inner 容器');
    check(block.indexOf('>小账本</div>') >= 0, '缺字标');
    check(block.indexOf('app-boot__pill') >= 0 && block.indexOf('>纯本地记账</div>') >= 0, '缺品牌胶囊');
  });

  await test('2.2 胶囊有呼吸动画且走设计令牌', function () {
    const start = INDEX_HTML.indexOf('.app-boot__pill {');
    check(start >= 0, '缺 .app-boot__pill 样式');
    const block = INDEX_HTML.slice(start, INDEX_HTML.indexOf('}', start));
    check(/animation:\s*app-boot-breathe/.test(block), '胶囊没挂呼吸动画');
    check(/background:\s*var\(--c-tint\)/.test(block), '胶囊底色未走 --c-tint');
    check(INDEX_HTML.indexOf('@keyframes app-boot-breathe') >= 0, '缺 keyframes');
  });

  await test('2.3 prefers-reduced-motion 下动画关闭', function () {
    const start = INDEX_HTML.indexOf('@media (prefers-reduced-motion: reduce)');
    const block = INDEX_HTML.slice(start, INDEX_HTML.indexOf('/* ---------- 启动记账提醒', start));
    check(/\.app-boot__pill\s*{\s*animation:\s*none;/.test(block), 'reduced-motion 未关闭胶囊动画');
  });

  section('3 SW 预缓存与 iOS 壳');

  await test('3.1 sw.js 预缓存含两张新启动图', function () {
    check(SW_JS.indexOf("'./splash/splash-1320x2868.png'") >= 0, '预缓存缺 1320x2868');
    check(SW_JS.indexOf("'./splash/splash-1206x2622.png'") >= 0, '预缓存缺 1206x2622');
  });

  await test('3.2 ios-build.yml 把品牌启动图装进 Splash.imageset（按 Contents.json 文件名覆盖）', function () {
    check(IOS_YML.indexOf('Splash.imageset') >= 0, '工作流未处理 Splash.imageset');
    check(IOS_YML.indexOf('Contents.json') >= 0, '未按 Contents.json 找文件名');
    check(IOS_YML.indexOf('splash/splash-1290x2796.png') >= 0, '未使用品牌启动图');
    const iconStep = IOS_YML.indexOf('- name: App icon');
    const splashStep = IOS_YML.indexOf('- name: Launch screen');
    const buildStep = IOS_YML.indexOf('- name: Build unsigned');
    check(iconStep >= 0 && splashStep > iconStep && buildStep > splashStep, '启动图步骤须在图标之后、构建之前');
  });

  console.log('\n===== 结果 =====');
  console.log('通过 ' + passCount + ' / 失败 ' + failCount);
  if (failCount > 0) { process.exit(1); }
})();