import { describe, expect, test } from 'vitest';
import { isPointerStall, POINTER_STALL_ANNOTATION, withStallReporter } from './pointer-stall.ts';

/** 一条跑完的结果：没收到任何指针事件的那种失败。 */
function stalled(receivedCount: number): {
  status: string;
  annotations: { type: string; description?: string }[];
} {
  return {
    status: 'failed',
    annotations: [
      {
        type: POINTER_STALL_ANNOTATION,
        description: JSON.stringify({ type: 'pointermove', receivedCount }),
      },
    ],
  };
}

describe('哪种失败准重跑', () => {
  test('页面一个指针事件都没收到：算', () => {
    expect(isPointerStall(stalled(0))).toBe(true);
  });

  test('超时了，但页面收到过指针事件：不算，是用例自己的问题', () => {
    expect(isPointerStall(stalled(7))).toBe(false);
  });

  test('没有这条标注的失败一概不算', () => {
    expect(isPointerStall({ status: 'failed', annotations: [] })).toBe(false);
    expect(
      isPointerStall({
        status: 'failed',
        annotations: [{ type: 'slow', description: 'whatever' }],
      }),
    ).toBe(false);
  });

  test('过了、跳过的不算', () => {
    expect(isPointerStall({ ...stalled(0), status: 'passed' })).toBe(false);
    expect(isPointerStall({ ...stalled(0), status: 'skipped' })).toBe(false);
  });

  test('超时（timedOut）、崩了（interrupted）这类失败状态照样算', () => {
    expect(isPointerStall({ ...stalled(0), status: 'timedOut' })).toBe(true);
    expect(isPointerStall({ ...stalled(0), status: 'interrupted' })).toBe(true);
  });

  test('标注没带说明、说明不是这个形状：不算，宁可不重跑', () => {
    expect(
      isPointerStall({ status: 'failed', annotations: [{ type: POINTER_STALL_ANNOTATION }] }),
    ).toBe(false);
    expect(
      isPointerStall({
        status: 'failed',
        annotations: [{ type: POINTER_STALL_ANNOTATION, description: JSON.stringify({ a: 1 }) }],
      }),
    ).toBe(false);
  });

  test('一条用例上有好几条标注时，认得出那一条', () => {
    expect(
      isPointerStall({
        status: 'failed',
        annotations: [{ type: 'slow', description: '' }, ...stalled(0).annotations],
      }),
    ).toBe(true);
  });
});

describe('命令行给了 --reporter 时也要带上停摆报告器', () => {
  const STALL = './scripts/e2e-stall-reporter.ts';

  test('没给就用配置里的，不动参数', () => {
    expect(withStallReporter(['tests/e2e'])).toEqual(['tests/e2e']);
  });

  test('--reporter=line：接在后面', () => {
    expect(withStallReporter(['--reporter=line'])).toEqual([`--reporter=line,${STALL}`]);
  });

  test('--reporter line：接在它的值后面', () => {
    expect(withStallReporter(['--reporter', 'line', 'tests/e2e'])).toEqual([
      '--reporter',
      `line,${STALL}`,
      'tests/e2e',
    ]);
  });
});
