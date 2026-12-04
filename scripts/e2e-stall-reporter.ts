import { writeFileSync } from 'node:fs';
import type { Reporter, TestCase, TestResult } from '@playwright/test/reporter';
import { isPointerStall } from './lib/pointer-stall.ts';

// 跑完把「页面整段没收到鼠标输入」而挂的用例写成一份清单，scripts/e2e.ts 据此重跑它们。
// 判定在 lib/pointer-stall.ts，这里只负责记下来。

/** 清单里的一条：能精确重跑这一条用例。 */
export interface StalledTest {
  /** 相对仓库根的路径加行号，直接能当 playwright 的参数用。 */
  readonly location: string;
  readonly title: string;
  readonly project: string;
}

/** 一轮跑完的清单：挂了几条，其中哪些是指针停摆。 */
export interface StallReport {
  /** 挂掉的用例总数：比 `stalled` 多，说明还有别的失败，重跑救不回来。 */
  readonly failedCount: number;
  readonly stalled: readonly StalledTest[];
}

/** 写到哪：由 scripts/e2e.ts 用这个环境变量告诉它。 */
export const STALL_REPORT_ENV = 'OPENATELIER_STALL_REPORT';

class StallReporter implements Reporter {
  private failedCount = 0;
  private readonly stalled: StalledTest[] = [];

  onTestEnd(test: TestCase, result: TestResult): void {
    if (result.status === 'passed' || result.status === 'skipped') {
      return;
    }
    this.failedCount += 1;
    if (!isPointerStall(result)) {
      return;
    }
    const project = test.parent.project()?.name ?? '';
    // titlePath 的头一项就是项目名，报告里另外单独写了，这里不重复
    const title = test.titlePath().filter(Boolean).slice(1).join(' › ');
    this.stalled.push({
      location: `${test.location.file}:${String(test.location.line)}`,
      title,
      project,
    });
  }

  onEnd(): void {
    const path = process.env[STALL_REPORT_ENV];
    if (path === undefined) {
      return;
    }
    const report: StallReport = { failedCount: this.failedCount, stalled: this.stalled };
    writeFileSync(path, JSON.stringify(report), 'utf8');
  }
}

// playwright 的报告器要默认导出
// eslint-disable-next-line import/no-default-export -- 这是 playwright 规定的接口
export default StallReporter;
