/**
 * 跑浏览器端到端测试：先整套跑一遍，只有「页面整段没收到鼠标输入」挂掉的用例才单独重跑一次
 * （规则见 lib/pointer-stall.ts，背景见 docs/testing.md「测试纪律」）。别的失败一律不重跑。
 * 整个过程（含重跑）拿着机器级的锁，别的 worktree 正在跑重测试时排队。
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { loadavg, tmpdir } from 'node:os';
import { join } from 'node:path';
import type { StallReport, StalledTest } from './e2e-stall-reporter.ts';
import { STALL_REPORT_ENV } from './e2e-stall-reporter.ts';
import { describeQueue, holdMachineLock, lockPathFor } from './lib/machine-lock.ts';
import { withStallReporter } from './lib/pointer-stall.ts';

const PASSED = 0;
const FAILED = 1;
const LOAD_DECIMALS = 1;
// argv 的前两项是 node 和这个脚本的路径
const ARGUMENTS_START = 2;
// 只重跑一次：这是那一条用例的第二次，也是最后一次
const LAST_ATTEMPT = 2;

// 走 pnpm exec：这个脚本是 node 直接起的，playwright 不在 PATH 里
function runPlaywright(args: readonly string[], reportPath: string): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn('pnpm', ['exec', 'playwright', 'test', ...withStallReporter(args)], {
      stdio: 'inherit',
      env: { ...process.env, [STALL_REPORT_ENV]: reportPath },
    });
    child.on('error', (error) => {
      console.error('起不来 playwright：', error);
      resolve(FAILED);
    });
    child.on('close', (exitCode) => resolve(exitCode ?? FAILED));
  });
}

function isReport(value: unknown): value is StallReport {
  return (
    typeof value === 'object' &&
    value !== null &&
    'failedCount' in value &&
    typeof value.failedCount === 'number' &&
    'stalled' in value &&
    Array.isArray(value.stalled)
  );
}

function reportOf(reportPath: string): StallReport | undefined {
  try {
    const parsed: unknown = JSON.parse(readFileSync(reportPath, 'utf8'));
    return isReport(parsed) ? parsed : undefined;
  } catch {
    // 整套跑崩了、没写出清单：没有可重跑的
    return undefined;
  }
}

function currentLoad(): string {
  return (loadavg()[0] ?? 0).toFixed(LOAD_DECIMALS);
}

/** 重跑一条；返回它这次过没过。 */
async function retryOne(stalled: StalledTest, reportPath: string): Promise<boolean> {
  console.log(
    `\n重跑（第 ${String(LAST_ATTEMPT)} 次，也是最后一次）：${stalled.title}【${stalled.project}】，当时负载 ${currentLoad()}\n` +
      '  原因：页面一直没收到鼠标输入，而且整段一个指针事件都没进来',
  );
  const exitCode = await runPlaywright(
    [stalled.location, '--project', stalled.project],
    reportPath,
  );
  console.log(
    exitCode === PASSED
      ? `重跑通过：${stalled.title}【${stalled.project}】`
      : `重跑还是挂：${stalled.title}【${stalled.project}】`,
  );
  return exitCode === PASSED;
}

async function runAll(args: readonly string[], reportDir: string): Promise<number> {
  const firstPass = await runPlaywright(args, join(reportDir, 'stalled.json'));
  if (firstPass === PASSED) {
    return PASSED;
  }
  const report = reportOf(join(reportDir, 'stalled.json'));
  const stalled = report?.stalled ?? [];
  if (report === undefined || stalled.length === 0) {
    return firstPass;
  }
  // 还有别的用例挂着：重跑只救指针停摆这一种，整体照样算挂，但该重跑的还是跑一遍，报告才完整
  const hasOtherFailures = report.failedCount > stalled.length;
  const retried: boolean[] = [];
  for (const [index, test] of stalled.entries()) {
    retried.push(await retryOne(test, join(reportDir, `retry-${String(index)}.json`)));
  }
  const recovered = retried.filter(Boolean).length;
  const otherCount = report.failedCount - stalled.length;
  console.log(
    `\n这一轮重跑了 ${String(stalled.length)} 条指针停摆的用例，过了 ${String(recovered)} 条。` +
      (hasOtherFailures ? `另有 ${String(otherCount)} 条是别的原因挂的，不重跑，整体算挂。` : ''),
  );
  return hasOtherFailures || recovered < stalled.length ? FAILED : PASSED;
}

const reportDir = mkdtempSync(join(tmpdir(), 'openatelier-e2e-'));
const playwrightArgs = process.argv.slice(ARGUMENTS_START);
// 只跑一部分（带了用例文件或目录）的拿轻锁，不挡门槛（需求 0099）
const release = await holdMachineLock({
  label: ['pnpm test:e2e', ...playwrightArgs].join(' '),
  lockPath: lockPathFor(playwrightArgs, process.cwd()),
  onWait: (queue) => console.log(describeQueue(queue)),
});
try {
  process.exitCode = await runAll(playwrightArgs, reportDir);
} finally {
  release();
  rmSync(reportDir, { recursive: true, force: true });
}
