import { jsonValueSchema, z } from '@openatelier/sdk';

// 搜索跳过来、别处打开到某一行时，「通用」「外观」「快捷键」三处的提示都写成 { row }，视图把那一行滚出来、亮一下

/** 要露出来的那一行和第几次：同一行再来一次，界面靠次数知道要再亮一下。 */
export interface RevealedRow {
  readonly row: string | null;
  readonly count: number;
}

/** 还没有要露出来的行。 */
export const NOTHING_REVEALED: RevealedRow = { row: null, count: 0 };

const hintsSchema = z.object({ row: z.string() });

/** 有要露出来的行的卡（「通用」「外观」一处的快捷键）给 {@link revealCommandOf} 的说明。 */
export const REVEAL_ROW_DESCRIPTION = '打开到它时调：露出提示里写的那一行';

/**
 * 标准命令 `reveal` 的声明：`params` 是这张卡的 params schema，`describe` 说这张卡收到 reveal 做什么。外壳交来的 `target`
 * 就是这张卡规范化过的 params，严格按它收；`hints` 是发起方的建议、不是契约，收任何 JSON 值，认哪几项由这张卡的实现定，
 * 认不出的当没给。
 */
export function revealCommandOf<Shape extends z.core.$ZodShape>(
  params: z.ZodObject<Shape>,
  describe: string,
) {
  return {
    input: z.object({ target: params.strict(), hints: jsonValueSchema }).strict(),
    output: z.void(),
    describe,
    visibility: 'internal',
    risk: 'read',
  } as const;
}

/** 照提示换要露出来的行：只认 `{ row }`，没有提示、不认识的提示都不动。 */
export function revealRow(current: RevealedRow, hints: unknown): RevealedRow {
  const parsed = hintsSchema.safeParse(hints);
  return parsed.success ? { row: parsed.data.row, count: current.count + 1 } : current;
}

/** 这一行要露出来第几次；不是它时是 0。交给 `SettingsRow` 的 `revealCount`。 */
export function revealCountOf(revealed: RevealedRow, row: string): number {
  return revealed.row === row ? revealed.count : 0;
}
