import { describe, expect, test } from 'vitest';
import { z } from 'zod';
import { revealCommandOf } from './open.ts';

const params = z.object({ id: z.string() });
const reveal = revealCommandOf(params, '打开到它时调：露出那一项');

describe('标准命令 reveal 的声明（需求 0124）', () => {
  test('提示收任何 JSON 值，目标就是这张卡的 params', () => {
    const hintsList = [null, { row: 'license' }, { line: 3 }, '随便什么', 42, [1, 2]];
    const accepted = hintsList.map(
      (hints) => reveal.input.safeParse({ target: { id: 'a' }, hints }).success,
    );
    expect(accepted).toEqual(hintsList.map(() => true));
  });

  test('目标多了字段、少了字段、写错了都拒；外层多了字段、少了提示也拒', () => {
    const rejected = [
      { target: { id: 'a', extra: true }, hints: null },
      { target: {}, hints: null },
      { target: { id: 1 }, hints: null },
      { target: null, hints: null },
      { target: { id: 'a' }, hints: null, extra: true },
      { target: { id: 'a' } },
    ];
    expect(rejected.map((input) => reveal.input.safeParse(input).success)).toEqual(
      rejected.map(() => false),
    );
  });

  test('target 的静态类型就是这张卡的 params：写错了编译不过', () => {
    // @ts-expect-error target 是 { id: string }
    const wrong: z.input<typeof reveal.input> = { target: { id: 1 }, hints: null };
    expect(reveal.input.safeParse(wrong).success).toBe(false);
  });

  test('只动「怎么看」、只有外壳调：read、internal；说明照给的写；不回东西', () => {
    expect(reveal).toMatchObject({
      describe: '打开到它时调：露出那一项',
      visibility: 'internal',
      risk: 'read',
    });
    expect(reveal.output.safeParse(undefined).success).toBe(true);
    expect(reveal.output.safeParse({}).success).toBe(false);
  });
});
