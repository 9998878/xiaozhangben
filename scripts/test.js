#!/usr/bin/env node
'use strict';

/* 跑 tests/*.test.js，逐个打印结果并汇总。用法：node scripts/test.js [--json] */

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const testsDir = path.join(ROOT, 'tests');
const json = process.argv.includes('--json');

const files = fs
  .readdirSync(testsDir)
  .filter((f) => f.endsWith('.test.js'))
  .sort();

if (!files.length) {
  console.error('tests/ 下没有 *.test.js');
  process.exit(1);
}

const results = files.map((file) => {
  const started = Date.now();
  const run = spawnSync(process.execPath, [path.join(testsDir, file)], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    windowsHide: true,
  });
  const output = `${run.stdout || ''}${run.stderr || ''}`;
  /* 汇总协议：只认「通过 N / 失败 M（/ 观察项 K）」行。没有该行的文件仍按
     进程退出码判红绿，但 pass=null 不计入合计——合计是「已报告断言数」，
     不是全断言计数（2.44.3 P3-2 口径明示，避免误读）。
     2.44.8 验收 P3-1：全部测试文件已统一该协议；退出 0 但未报告/零断言
     的文件在末尾给警告，不再静默混绿。 */
  const m = output.match(/通过\s*(\d+)\s*\/\s*失败\s*(\d+)(?:\s*\/\s*观察项\s*(\d+))?/);
  return {
    file,
    ok: run.status === 0,
    pass: m ? Number(m[1]) : null,
    fail: m ? Number(m[2]) : null,
    note: m && m[3] ? Number(m[3]) : 0,
    ms: Date.now() - started,
    output,
  };
});

const total = results.reduce(
  (acc, r) => ({
    pass: acc.pass + (r.pass || 0),
    fail: acc.fail + (r.fail || 0),
    note: acc.note + r.note,
  }),
  { pass: 0, fail: 0, note: 0 }
);
const failed = results.filter((r) => !r.ok);

if (json) {
  const payload = {
    total,
    results: results.map(({ output, ...rest }) => rest),
  };
  console.log(JSON.stringify(payload, null, 2));
  process.exit(failed.length ? 1 : 0);
}

for (const r of results) {
  const meta =
    r.pass == null
      ? ''
      : ` ${r.pass} 通过${r.fail ? ` / ${r.fail} 失败` : ''}${r.note ? ` / ${r.note} 观察` : ''}`;
  console.log(`${r.ok ? '✓' : '✗'} ${r.file}${meta} (${r.ms}ms)`);
  if (!r.ok) {
    const tail = r.output.trim().split('\n').slice(-25);
    console.log(tail.map((l) => `  ${l}`).join('\n'));
  }
}

const unreported = results.filter((r) => r.pass == null);
for (const r of unreported) {
  console.log(`⚠ ${r.file} 未按「通过 N / 失败 M」协议报告断言数（按退出码判绿，请补汇总行）`);
}
/* 退出 0 但零断言同样给警告；scripts-status 在 status.js 嵌套口径下
   防递归跳过报 0/0 属设计内（XZB_STATUS_RUN=1），不警告。 */
const zeroReported = results.filter(
  (r) =>
    r.ok &&
    r.pass != null &&
    r.pass + r.fail + r.note === 0 &&
    !(process.env.XZB_STATUS_RUN === '1' && r.file === 'scripts-status.test.js')
);
for (const r of zeroReported) {
  console.log(`⚠ ${r.file} 退出 0 但零断言（请确认用例真的执行了）`);
}
console.log(
  `\n合计（已报告断言数）：${total.pass} 通过，${total.fail} 失败${total.note ? `，${total.note} 观察` : ''}，${files.length} 个文件` +
    (unreported.length ? `（其中 ${unreported.length} 个未报告断言数，按退出码判绿）` : '')
);
process.exit(failed.length ? 1 : 0);