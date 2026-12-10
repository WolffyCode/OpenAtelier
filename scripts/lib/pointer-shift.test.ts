import { describe, expect, test } from 'vitest';
import {
  POINTER_SHIFTED_ANNOTATION,
  shiftLineOf,
  stepOutcomeOf,
  WINDOW_MOVED_REDO_LIMIT,
} from './pointer-shift.ts';

const WHERE = 'tests/e2e/canvas-shell/tabs.spec.ts:274 把页签拖出标题栏';
// 无头 WebKit 的窗口放在屏幕左上外面 1 万点（需求 0097 量过）
const STILL = { x: -10_000, y: -10_000 };
const SLID = { x: -11_279, y: -10_000 };

function shifted(description: unknown): { type: string; description: string } {
  return { type: POINTER_SHIFTED_ANNOTATION, description: JSON.stringify(description) };
}

describe('一步移动没对上：页面看到窗口被挪了才重做（需求 0230）', () => {
  test('对上了就往下走，不管窗口动没动', () => {
    expect(
      stepOutcomeOf({
        isMove: true,
        arrival: 'matched',
        windowBefore: STILL,
        windowAfter: SLID,
        redos: 0,
      }),
    ).toBe('done');
  });

  test('横坐标偏了、窗口在这一步前后被挪了：重做这一步；只纵向挪了也算', () => {
    expect(
      stepOutcomeOf({
        isMove: true,
        arrival: 'shifted',
        windowBefore: STILL,
        windowAfter: SLID,
        redos: 0,
      }),
    ).toBe('redo');
    expect(
      stepOutcomeOf({
        isMove: true,
        arrival: 'shifted',
        windowBefore: STILL,
        windowAfter: { x: STILL.x, y: STILL.y + 1 },
        redos: 0,
      }),
    ).toBe('redo');
  });

  test('横坐标偏了、窗口没动：照常判失败，不重做', () => {
    expect(
      stepOutcomeOf({
        isMove: true,
        arrival: 'shifted',
        windowBefore: STILL,
        windowAfter: STILL,
        redos: 0,
      }),
    ).toBe('fail');
  });

  test('一个都没收到：窗口被挪了也重做；窗口没动就判失败，交给整条重跑的规则', () => {
    expect(
      stepOutcomeOf({
        isMove: true,
        arrival: 'pending',
        windowBefore: STILL,
        windowAfter: SLID,
        redos: 0,
      }),
    ).toBe('redo');
    expect(
      stepOutcomeOf({
        isMove: true,
        arrival: 'pending',
        windowBefore: STILL,
        windowAfter: STILL,
        redos: 0,
      }),
    ).toBe('fail');
  });

  test('按下、松手、滚轮窗口被挪了也不重做：重发会多按一下、多滚一下', () => {
    expect(
      stepOutcomeOf({
        isMove: false,
        arrival: 'pending',
        windowBefore: STILL,
        windowAfter: SLID,
        redos: 0,
      }),
    ).toBe('fail');
  });

  test(`重做满 ${String(WINDOW_MOVED_REDO_LIMIT)} 次窗口还在挪：判失败`, () => {
    expect(
      stepOutcomeOf({
        isMove: true,
        arrival: 'shifted',
        windowBefore: STILL,
        windowAfter: SLID,
        redos: WINDOW_MOVED_REDO_LIMIT - 1,
      }),
    ).toBe('redo');
    expect(
      stepOutcomeOf({
        isMove: true,
        arrival: 'shifted',
        windowBefore: STILL,
        windowAfter: SLID,
        redos: WINDOW_MOVED_REDO_LIMIT,
      }),
    ).toBe('fail');
  });
});

describe('重做了一步：写成一行打到输出里（需求 0097、0230）', () => {
  test('写明哪一条、发的和收到的坐标、窗口位置前后、第几次', () => {
    const line = shiftLineOf(
      shifted({
        type: 'pointermove',
        sent: { x: 258, y: 124 },
        received: { x: -1021, y: 124 },
        windowBefore: STILL,
        windowAfter: SLID,
        redo: 1,
      }),
      WHERE,
    );
    expect(line).toBe(
      `窗口被系统挪了，已重做这一步（第 1 次）：${WHERE}；发 pointermove(258, 124)，收到 (-1021, 124)；` +
        '窗口位置 (-10000, -10000) → (-11279, -10000)',
    );
  });

  test('这一步一个都没收到时写「没收到」', () => {
    const line = shiftLineOf(
      shifted({
        type: 'pointermove',
        sent: { x: 258, y: 124 },
        received: null,
        windowBefore: STILL,
        windowAfter: SLID,
        redo: 2,
      }),
      WHERE,
    );
    expect(line).toContain('发 pointermove(258, 124)，没收到；');
  });

  test('别的标注、认不出的内容不写', () => {
    expect(shiftLineOf({ type: 'openatelier:pointer-stall', description: '{}' }, WHERE)).toBe(
      undefined,
    );
    expect(shiftLineOf(shifted({ redo: 'x' }), WHERE)).toBe(undefined);
    expect(shiftLineOf({ type: POINTER_SHIFTED_ANNOTATION }, WHERE)).toBe(undefined);
  });
});
