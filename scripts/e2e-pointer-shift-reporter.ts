import type { Reporter, TestCase, TestResult } from '@playwright/test/reporter';
import { relative } from 'node:path';
import { shiftLineOf } from './lib/pointer-shift.ts';

// 同步鼠标因为窗口被系统挪了而重做了一步，用例照样过，标注只在报告里（需求 0230）。这里每条写成一行打到输出里，
// 合并后检查的日志里看得到；怎么写在 lib/pointer-shift.ts

class PointerShiftReporter implements Reporter {
  onTestEnd(test: TestCase, result: TestResult): void {
    const project = test.parent.project()?.name ?? '';
    const where = `[${project}] ${relative(process.cwd(), test.location.file)}:${String(test.location.line)} ${test.title}`;
    for (const annotation of result.annotations) {
      const line = shiftLineOf(annotation, where);
      if (line !== undefined) {
        console.log(line);
      }
    }
  }
}

// playwright 的报告器要默认导出
// eslint-disable-next-line import/no-default-export -- 这是 playwright 规定的接口
export default PointerShiftReporter;
