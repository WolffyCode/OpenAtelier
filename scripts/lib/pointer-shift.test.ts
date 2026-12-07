import { describe, expect, test } from 'vitest';
import { POINTER_SHIFTED_ANNOTATION, shiftLineOf } from './pointer-shift.ts';

const WHERE = 'tests/e2e/canvas-shell/card-states.spec.ts:141 固定的卡能拖动';

function shifted(description: unknown): { type: string; description: string } {
  return { type: POINTER_SHIFTED_ANNOTATION, description: JSON.stringify(description) };
}

describe('重发了被交错的那一步：写成一行打到输出里（需求 0097）', () => {
  test('写明哪一条、发的和收到的坐标、窗口横向位置前后、第几次', () => {
    const line = shiftLineOf(
      shifted({
        type: 'pointermove',
        sent: { x: 366, y: 180 },
        received: { x: 429, y: 179, windowOffsetX: -10_063 },
        windowOffsetXBefore: -10_000,
        resend: 1,
      }),
      WHERE,
    );
    expect(line).toBe(
      `指针坐标被交错，已原样重发（第 1 次）：${WHERE}；发 pointermove(366, 180)，收到 (429, 179)；` +
        '窗口横向位置 -10000 → -10063',
    );
  });

  test('别的标注、认不出的内容不写', () => {
    expect(shiftLineOf({ type: 'openatelier:pointer-stall', description: '{}' }, WHERE)).toBe(
      undefined,
    );
    expect(shiftLineOf(shifted({ resend: 'x' }), WHERE)).toBe(undefined);
    expect(shiftLineOf({ type: POINTER_SHIFTED_ANNOTATION }, WHERE)).toBe(undefined);
  });
});
