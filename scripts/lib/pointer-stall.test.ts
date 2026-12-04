import { describe, expect, test } from 'vitest';
import { isPointerStall, POINTER_STALL_ANNOTATION, withStallReporter } from './pointer-stall.ts';

/** 一条跑完的结果：带着指针停摆的标注。 */
function stalled(counts: { readonly sinceSend: number; readonly total?: number }): {
  status: string;
  annotations: { type: string; description?: string }[];
} {
  return {
    status: 'failed',
    annotations: [
      {
        type: POINTER_STALL_ANNOTATION,
        description: JSON.stringify({
          type: 'pointermove',
          receivedSinceSend: counts.sinceSend,
          receivedTotal: counts.total ?? counts.sinceSend,
        }),
      },
    ],
  };
}

describe('哪种失败准重跑', () => {
  test('这次发出之后一个指针事件都没进来：算', () => {
    expect(isPointerStall(stalled({ sinceSend: 0 }))).toBe(true);
  });

  // 实测（2026-12-04，alpha d7a8ddd 的合并后检查）：一次拖动前半段的事件都进来了，
  // 后面那一下整段没进来。按「这个页面一共收到过几个」判就会漏掉它
  test('之前收到过一堆，但这次发出之后一个都没进来：照样算', () => {
    expect(isPointerStall(stalled({ sinceSend: 0, total: 7 }))).toBe(true);
  });

  test('等待期间收到过事件（位置不对、被别的元素截走）：不算，是真问题', () => {
    expect(isPointerStall(stalled({ sinceSend: 3, total: 10 }))).toBe(false);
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
    expect(isPointerStall({ ...stalled({ sinceSend: 0 }), status: 'passed' })).toBe(false);
    expect(isPointerStall({ ...stalled({ sinceSend: 0 }), status: 'skipped' })).toBe(false);
  });

  test('超时（timedOut）、崩了（interrupted）这类失败状态照样算', () => {
    expect(isPointerStall({ ...stalled({ sinceSend: 0 }), status: 'timedOut' })).toBe(true);
    expect(isPointerStall({ ...stalled({ sinceSend: 0 }), status: 'interrupted' })).toBe(true);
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
        annotations: [{ type: 'slow', description: '' }, ...stalled({ sinceSend: 0 }).annotations],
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
